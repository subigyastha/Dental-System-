import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { AppointmentStatus, Priority, Prisma } from "@prisma/client";

import { getNepalAdDateKeyFromIso, getNepalDayOfWeekFromIso } from "../../lib/nepal-time";
import { AuthService } from "../auth/auth.service";
import {
  assertBookingActor,
  assertClinicOperator,
  assertClinicOperatorForLocation,
  canSeeLocationDetails,
  effectiveRoleUnionForLocation,
} from "../auth/authz";
import { bookingDescription, bookingFlags } from "../scheduling/booking-audit";
import {
  displayAppointmentStatus,
  normalizeStaffBookingTime,
  roundUpToStep,
} from "../scheduling/booking-time";
import { PrismaService } from "../prisma/prisma.service";
import { SchedulingService } from "../scheduling/scheduling.service";
import { AdjustAppointmentTimeDto } from "./dto/adjust-appointment-time.dto";
import { CreateAppointmentDto } from "./dto/create-appointment.dto";
import { RescheduleAppointmentDto } from "./dto/reschedule-appointment.dto";
import { ListDaySummariesDto } from "./dto/list-day-summaries.dto";
import { ListAppointmentsDto } from "./dto/list-appointments.dto";
import { ListWeekSummariesDto } from "./dto/list-week-summaries.dto";
import { UpdateAppointmentDto } from "./dto/update-appointment.dto";
import { UpdateAppointmentStatusDto } from "./dto/update-appointment-status.dto";

const blockingStatuses: AppointmentStatus[] = [
  "Scheduled",
  "Confirmed",
  "CheckedIn",
  "InProgress",
];

const recoveryStates = new Set<AppointmentStatus>([
  "NoShow",
  "FollowUpRequired",
  "Rescheduled",
]);

// Staff see Booked → Confirmed → Completed (doc 64 §7). Old CheckedIn and
// InProgress rows read as Confirmed and behave like it.
const editableStatuses = new Set<AppointmentStatus>([
  "Scheduled",
  "Confirmed",
  "CheckedIn",
  "InProgress",
]);

const allowedStatusTransitions: Readonly<Record<AppointmentStatus, readonly AppointmentStatus[]>> = {
  Scheduled: ["Confirmed", "Completed", "Cancelled", "NoShow"],
  Confirmed: ["Completed", "Cancelled", "NoShow"],
  CheckedIn: ["Completed", "Cancelled", "NoShow"],
  InProgress: ["Completed", "Cancelled", "NoShow"],
  Completed: [],
  Cancelled: [],
  NoShow: [],
  // Rescheduling is intentionally not exposed by the generic status endpoint:
  // it must create and link a validated successor in one transaction.
  Rescheduled: [],
  // A follow-up is a linked task, not an appointment lifecycle state.
  FollowUpRequired: [],
};

@Injectable()
export class AppointmentsService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(AuthService)
    private readonly auth: AuthService,
    @Inject(SchedulingService)
    private readonly scheduling: SchedulingService,
  ) {}

  async list(
    query: ListAppointmentsDto & { providerIds?: string[] },
    authorization?: string,
  ) {
    const session = await this.requireOperator(authorization, query.locationId);
    const appointments = await this.prisma.appointment.findMany({
      where: {
        organizationId: session.organizationId,
        providerId: query.providerIds?.length
          ? { in: query.providerIds }
          : query.providerId,
        customerId: query.customerId,
        locationId: query.locationId,
        // "Confirmed" also finds old CheckedIn/InProgress rows, which read as Confirmed.
        status: query.status === "Confirmed"
          ? { in: ["Confirmed", "CheckedIn", "InProgress"] }
          : query.status as AppointmentStatus | undefined,
        startsAt: {
          gte: query.fromIso ? new Date(query.fromIso) : undefined,
          lte: query.toIso ? new Date(query.toIso) : undefined,
        },
      },
      include: {
        customer: {
          select: { id: true, fullName: true, patientCode: true },
        },
        provider: {
          select: { id: true, displayName: true, color: true, specialty: true },
        },
        services: {
          include: {
            service: {
              select: {
                id: true,
                name: true,
                category: true,
                durationMinutes: true,
                bufferMinutes: true,
              },
            },
          },
        },
        resource: true,
      },
      orderBy: [{ startsAt: "asc" }],
    });

    return appointments.map((appointment) => this.mapAppointment(appointment));
  }

  async getOne(id: string, authorization?: string) {
    const session = await this.requireOperator(authorization);
    const appointment = await this.prisma.appointment.findFirst({
      where: { id, organizationId: session.organizationId },
      include: {
        customer: {
          select: { id: true, fullName: true, patientCode: true },
        },
        provider: {
          select: { id: true, displayName: true, color: true, specialty: true },
        },
        services: {
          include: {
            service: {
              select: {
                id: true,
                name: true,
                category: true,
                durationMinutes: true,
                bufferMinutes: true,
              },
            },
          },
        },
        resource: true,
      },
    });

    if (!appointment) {
      throw new NotFoundException("Appointment not found");
    }

    return this.mapAppointment(appointment);
  }

  async listDaySummaries(query: ListDaySummariesDto, authorization?: string) {
    const session = await this.requireOperator(authorization, query.locationId);
    return this.scheduling.listDaySummaries({
      organizationId: session.organizationId,
      fromDateKey: query.fromDateKey,
      toDateKey: query.toDateKey,
      providerId: query.providerId,
      locationId: query.locationId,
    });
  }

  async listWeekSummaries(query: ListWeekSummariesDto, authorization?: string) {
    const session = await this.requireOperator(authorization, query.locationId);
    return this.scheduling.listWeekSummaries({
      organizationId: session.organizationId,
      fromDateKey: query.fromDateKey,
      toDateKey: query.toDateKey,
      providerId: query.providerId,
      locationId: query.locationId,
    });
  }

  async create(dto: CreateAppointmentDto, authorization?: string) {
    const session = await this.auth.requireSession(authorization);
    assertBookingActor(session, dto.locationId, dto.providerId);
    this.assertSameOrganization(session.organizationId, dto.organizationId);
    const normalized = await this.validateAndNormalizeAppointment(dto);
    this.assertNotPast(normalized.startsAt);

    const { appointment, check } = await this.prisma.$transaction(async (tx) => {
      await this.lockProvidersForBooking(tx, dto.organizationId, [dto.providerId]);
      // Inform, don't block (doc 64): the check reports overlaps and hours
      // under the provider lock; it never refuses the booking.
      const check = await this.checkInTransaction(tx, session, dto, normalized);
      const created = await tx.appointment.create({
        data: {
          id: dto.id,
          organizationId: dto.organizationId,
          locationId: dto.locationId,
          customerId: dto.customerId,
          providerId: dto.providerId,
          resourceId: normalized.resourceId,
          startsAt: normalized.startsAt,
          endsAt: normalized.endsAt,
          durationMinutes: normalized.durationMinutes,
          bufferMinutes: check.interval.bufferMinutes,
          priority: dto.priority,
          status: "Scheduled",
          communicationState: "Unconfirmed",
          notes: dto.notes,
          customProcedureName: dto.customProcedureName?.trim() || null,
          services: {
            create: dto.serviceIds.map((serviceId) => ({ serviceId })),
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: dto.organizationId,
          actorId: session.id,
          entityType: "appointment",
          entityId: created.id,
          action: "created",
          newValue: {
            ...dto,
            endsAtIso: normalized.endsAt.toISOString(),
            resourceId: normalized.resourceId ?? null,
            durationMinutes: normalized.durationMinutes,
            bufferMinutes: check.interval.bufferMinutes,
            bookingFlags: bookingFlags(check),
          } as Prisma.InputJsonObject,
          description: bookingDescription(check, "Appointment created from Nest API"),
        },
      });

      if (dto.holdId) {
        await this.consumeOwnHold(tx, dto.holdId, session.id, dto.organizationId);
      }

      return { appointment: created, check };
    });

    this.scheduling.invalidateAppointmentPlanning({
      organizationId: dto.organizationId,
      providerIds: [dto.providerId],
      dateKeys: [normalized.dateKey],
      locationId: dto.locationId,
    });

    return { id: appointment.id, check };
  }

  async update(id: string, dto: UpdateAppointmentDto, authorization?: string) {
    const session = await this.requireOperator(authorization);
    this.assertSameOrganization(session.organizationId, dto.organizationId);

    const existing = await this.prisma.appointment.findFirst({
      where: { id, organizationId: dto.organizationId },
      include: {
        services: true,
      },
    });

    if (!existing) {
      throw new NotFoundException("Appointment not found");
    }

    if (!editableStatuses.has(existing.status)) {
      throw new BadRequestException(
        "Only scheduled or active planning appointments can be edited",
      );
    }

    const requestedStart = new Date(dto.startsAtIso);
    const serviceIdsChanged =
      existing.services.length !== dto.serviceIds.length ||
      existing.services.some((service) => !dto.serviceIds.includes(service.serviceId));
    if (
      requestedStart.getTime() !== existing.startsAt.getTime() ||
      dto.providerId !== existing.providerId ||
      dto.locationId !== (existing.locationId ?? undefined) ||
      serviceIdsChanged ||
      (existing.customProcedureName ?? undefined) !== (dto.customProcedureName?.trim() || undefined)
    ) {
      throw new BadRequestException(
        "Changing provider, time, location, or services requires the governed reschedule command",
      );
    }

    const invoiceCount = await this.prisma.invoice.count({
      where: { appointmentId: id },
    });
    if (invoiceCount > 0) {
      throw new BadRequestException(
        "Appointments with billing records cannot be rescheduled directly",
      );
    }

    const normalized = await this.validateAndNormalizeAppointment(dto, id);
    if (normalized.endsAt.getTime() !== existing.endsAt.getTime()) {
      throw new BadRequestException(
        "Changing the time uses adjust-time or the reschedule command",
      );
    }

    const { appointment: updated, check } = await this.prisma.$transaction(async (tx) => {
      await this.lockProvidersForBooking(tx, dto.organizationId, [dto.providerId]);
      const check = await this.checkInTransaction(tx, session, dto, normalized, [id]);
      await tx.appointmentService.deleteMany({ where: { appointmentId: id } });

      const appointment = await tx.appointment.update({
        where: { id },
        data: {
          locationId: dto.locationId,
          customerId: dto.customerId,
          providerId: dto.providerId,
          resourceId: normalized.resourceId,
          startsAt: normalized.startsAt,
          endsAt: normalized.endsAt,
          durationMinutes: normalized.durationMinutes,
          bufferMinutes: check.interval.bufferMinutes,
          priority: dto.priority,
          notes: dto.notes,
          customProcedureName: dto.customProcedureName?.trim() || null,
          services: {
            create: dto.serviceIds.map((serviceId) => ({ serviceId })),
          },
        },
      });

      await tx.workflowEvent.create({
        data: {
          organizationId: dto.organizationId,
          appointmentId: id,
          fromStatus: existing.status,
          toStatus: existing.status,
          actorUserId: session.id,
          note: "Appointment planning details updated",
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: dto.organizationId,
          actorId: session.id,
          entityType: "appointment",
          entityId: id,
          action: "updated",
          oldValue: {
            providerId: existing.providerId,
            customerId: existing.customerId,
            startsAtIso: existing.startsAt.toISOString(),
            durationMinutes: existing.durationMinutes,
          },
          newValue: {
            ...dto,
            resourceId: normalized.resourceId ?? null,
            durationMinutes: normalized.durationMinutes,
            bufferMinutes: check.interval.bufferMinutes,
          } as Prisma.InputJsonObject,
          description: "Appointment updated",
        },
      });

      return { appointment, check };
    });

    this.scheduling.invalidateAppointmentPlanning({
      organizationId: dto.organizationId,
      providerIds: [...new Set([existing.providerId, dto.providerId])],
      dateKeys: [
        getNepalAdDateKeyFromIso(existing.startsAt.toISOString()),
        getNepalAdDateKeyFromIso(dto.startsAtIso),
      ],
      locationId: dto.locationId ?? existing.locationId ?? undefined,
    });

    return { id: updated.id, check };
  }

  async delete(id: string, authorization?: string) {
    const session = await this.requireOperator(authorization);
    const appointment = await this.prisma.appointment.findFirst({
      where: { id, organizationId: session.organizationId },
      select: {
        organizationId: true,
        id: true,
        providerId: true,
        locationId: true,
        startsAt: true,
        status: true,
      },
    });

    if (!appointment) {
      throw new NotFoundException("Appointment not found");
    }

    if (["CheckedIn", "InProgress", "Completed"].includes(appointment.status)) {
      throw new BadRequestException(
        "In-progress or completed appointments must remain in history",
      );
    }

    const [invoiceCount, paymentCount] = await Promise.all([
      this.prisma.invoice.count({ where: { appointmentId: id } }),
      this.prisma.payment.count({ where: { appointmentId: id } }),
    ]);

    if (invoiceCount || paymentCount) {
      throw new BadRequestException(
        "Appointments with billing history cannot be deleted",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          organizationId: appointment.organizationId,
          actorId: session.id,
          entityType: "appointment",
          entityId: appointment.id,
          action: "deleted",
          description: "Appointment deleted from schedule",
        },
      });

      await tx.appointment.delete({ where: { id } });
    });

    this.scheduling.invalidateAppointmentPlanning({
      organizationId: appointment.organizationId,
      providerIds: [appointment.providerId],
      dateKeys: [getNepalAdDateKeyFromIso(appointment.startsAt.toISOString())],
      locationId: appointment.locationId ?? undefined,
    });

    return { ok: true };
  }

  async updateStatus(id: string, dto: UpdateAppointmentStatusDto, authorization?: string) {
    const session = await this.requireOperator(authorization);
    const existing = await this.prisma.appointment.findFirst({
      where: { id, organizationId: session.organizationId },
      select: {
        id: true,
        organizationId: true,
        customerId: true,
        providerId: true,
        locationId: true,
        priority: true,
        status: true,
        startsAt: true,
        endsAt: true,
        bufferMinutes: true,
        customProcedureName: true,
        services: { select: { service: { select: { name: true } } }, take: 20 },
      },
    });

    if (!existing) {
      throw new NotFoundException("Appointment not found");
    }

    this.assertLifecycleAuthority(session, existing, dto.status);
    if (dto.status === "Completed" && existing.status === "Completed") return { ok: true };

    if (dto.status === "Rescheduled") {
      throw new BadRequestException(
        "Use the governed reschedule command so the original appointment and validated successor remain linked",
      );
    }
    if (dto.status === "CheckedIn" || dto.status === "InProgress") {
      throw new BadRequestException({
        code: "STATUS_NOT_USED",
        message: "Check in and In progress are no longer used. Mark the visit Completed when it is done.",
      });
    }
    if (dto.status === "FollowUpRequired") {
      throw new BadRequestException(
        "Follow-up requirement is recorded as a linked task, not an appointment status",
      );
    }
    if (!allowedStatusTransitions[existing.status].includes(dto.status)) {
      throw new BadRequestException(
        `Cannot transition an appointment from ${existing.status} to ${dto.status}`,
      );
    }
    if (["Cancelled", "NoShow"].includes(dto.status) && !dto.note?.trim()) {
      throw new BadRequestException(`${dto.status === "Cancelled" ? "Cancellation" : "No-show"} reason is required`);
    }
    if (dto.status === "NoShow") {
      const scheduledEndWithBuffer = existing.endsAt.getTime() + existing.bufferMinutes * 60_000;
      const roles = existing.locationId
        ? effectiveRoleUnionForLocation(session, existing.locationId)
        : session.effectiveRoleScopes
          ? session.effectiveRoleScopes.filter((scope) => scope.locationId === null).map((scope) => scope.role)
          : session.effectiveRoles ?? [session.role];
      const ownerOrAdmin = roles.includes("Owner") || roles.includes("Admin");
      if (Date.now() < scheduledEndWithBuffer && !ownerOrAdmin) {
        throw new BadRequestException("A no-show can only be recorded after the scheduled end and buffer");
      }
      if (Date.now() < scheduledEndWithBuffer && ownerOrAdmin && !dto.note?.trim()) {
        throw new BadRequestException("An early no-show requires an Owner or Admin reason");
      }
    }

    await this.prisma.$transaction(async (tx) => {
      // Claim this transition before writing its events and recall. A retried or
      // concurrent completion must never create a second recall task.
      const claimed = await tx.appointment.updateMany({
        where: { id, organizationId: session.organizationId, status: existing.status },
        data: {
          status: dto.status,
          cancellationReason: dto.status === "Cancelled" ? dto.note!.trim() : undefined,
          communicationState: dto.status === "Confirmed"
            ? "Confirmed by phone"
            : recoveryStates.has(dto.status) ? "Needs call" : undefined,
        },
      });
      if (claimed.count !== 1) {
        if (dto.status === "Completed" && await tx.appointment.findFirst({ where: { id, organizationId: session.organizationId, status: "Completed" }, select: { id: true } })) return;
        throw new ConflictException("This appointment has changed. Refresh before updating it again.");
      }
      await tx.workflowEvent.create({
        data: {
          organizationId: existing.organizationId,
          appointmentId: existing.id,
          fromStatus: existing.status,
          toStatus: dto.status,
          actorUserId: session.id,
          note: dto.note,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: existing.organizationId,
          actorId: session.id,
          entityType: "appointment",
          entityId: existing.id,
          action:
            dto.status === "NoShow"
              ? "no_show"
              : dto.status === "Completed"
                ? "completed"
                : "status_changed",
          oldValue: { status: existing.status },
          newValue: { status: dto.status },
          description: dto.note,
        },
      });
      // Follow-up reminders are created only by an explicit staff action.
    });

    this.scheduling.invalidateAppointmentPlanning({
      organizationId: existing.organizationId,
      providerIds: [existing.providerId],
      dateKeys: [getNepalAdDateKeyFromIso(existing.startsAt.toISOString())],
      locationId: existing.locationId ?? undefined,
    });

    return { ok: true };
  }

  async confirm(id: string, reason?: string, authorization?: string) {
    return this.updateStatus(id, { status: "Confirmed", note: reason }, authorization);
  }

  /** Check-in and In progress are no longer part of the staff flow (doc 64 §7). */
  async checkIn(_id: string, _reason?: string, _authorization?: string): Promise<{ ok: true }> {
    throw new BadRequestException({
      code: "STATUS_NOT_USED",
      message: "Check in is no longer used. Mark the visit Completed when it is done.",
    });
  }

  async start(_id: string, _reason?: string, _authorization?: string): Promise<{ ok: true }> {
    throw new BadRequestException({
      code: "STATUS_NOT_USED",
      message: "In progress is no longer used. Mark the visit Completed when it is done.",
    });
  }

  async complete(id: string, reason?: string, authorization?: string) {
    return this.updateStatus(id, { status: "Completed", note: reason }, authorization);
  }

  async cancel(id: string, reason?: string, authorization?: string) {
    return this.updateStatus(id, { status: "Cancelled", note: reason }, authorization);
  }

  async noShow(id: string, reason?: string, authorization?: string) {
    return this.updateStatus(id, { status: "NoShow", note: reason }, authorization);
  }

  async reschedule(id: string, dto: RescheduleAppointmentDto, authorization?: string) {
    const session = await this.auth.requireSession(authorization);
    assertBookingActor(session, dto.locationId, dto.providerId);
    this.assertSameOrganization(session.organizationId, dto.organizationId);
    if (!dto.reason.trim()) throw new BadRequestException("Reschedule reason is required");

    const existing = await this.prisma.appointment.findFirst({
      where: { id, organizationId: session.organizationId },
      include: { services: { select: { serviceId: true } } },
    });
    if (!existing) throw new NotFoundException("Appointment not found");
    this.assertLifecycleAuthority(session, existing, "Rescheduled");
    if (!editableStatuses.has(existing.status)) {
      throw new BadRequestException("Only booked or confirmed appointments can be rescheduled");
    }
    const [invoiceCount, paymentCount] = await Promise.all([
      this.prisma.invoice.count({ where: { appointmentId: id } }),
      this.prisma.payment.count({ where: { appointmentId: id } }),
    ]);
    if (invoiceCount || paymentCount) {
      throw new BadRequestException(
        "Appointments with billing history need an authorized billing decision before rescheduling",
      );
    }

    // The successor may overlap its own original slot (for example a 15-minute
    // shift). All other appointments remain part of conflict validation.
    const normalized = await this.validateAndNormalizeAppointment(dto, id);
    this.assertNotPast(normalized.startsAt);
    const { successor, check } = await this.prisma.$transaction(async (tx) => {
      await this.lockProvidersForBooking(tx, dto.organizationId, [dto.providerId]);
      const check = await this.checkInTransaction(tx, session, dto, normalized, [id]);
      // Claim the original inside the same transaction as successor creation.
      // Concurrent reschedules must not create two successors for one visit.
      const claimed = await tx.appointment.updateMany({
        where: {
          id,
          organizationId: session.organizationId,
          status: { in: [...editableStatuses] },
        },
        data: { status: "Rescheduled", cancellationReason: dto.reason.trim() },
      });
      if (claimed.count !== 1) {
        throw new ConflictException("This appointment has changed. Refresh before rescheduling again.");
      }
      const created = await tx.appointment.create({
        data: {
          organizationId: dto.organizationId,
          locationId: dto.locationId,
          customerId: dto.customerId,
          providerId: dto.providerId,
          resourceId: normalized.resourceId,
          startsAt: normalized.startsAt,
          endsAt: normalized.endsAt,
          durationMinutes: normalized.durationMinutes,
          bufferMinutes: check.interval.bufferMinutes,
          priority: dto.priority,
          status: "Scheduled",
          communicationState: "Unconfirmed",
          notes: dto.notes,
          customProcedureName: dto.customProcedureName?.trim() || null,
          sourceAppointmentId: id,
          services: { create: dto.serviceIds.map((serviceId) => ({ serviceId })) },
        },
      });
      await tx.workflowEvent.createMany({
        data: [
          {
            organizationId: dto.organizationId,
            appointmentId: id,
            fromStatus: existing.status,
            toStatus: "Rescheduled",
            actorUserId: session.id,
            note: dto.reason.trim(),
          },
          {
            organizationId: dto.organizationId,
            appointmentId: created.id,
            fromStatus: null,
            toStatus: "Scheduled",
            actorUserId: session.id,
            note: `Successor of ${id}`,
          },
        ],
      });
      await tx.auditLog.create({
        data: {
          organizationId: dto.organizationId,
          actorId: session.id,
          entityType: "appointment",
          entityId: id,
          action: "rescheduled",
          oldValue: { status: existing.status, startsAtIso: existing.startsAt.toISOString() },
          newValue: {
            successorAppointmentId: created.id,
            reason: dto.reason.trim(),
            startsAtIso: normalized.startsAt.toISOString(),
            endsAtIso: normalized.endsAt.toISOString(),
            bookingFlags: bookingFlags(check),
          },
          description: bookingDescription(check, "Appointment rescheduled with a linked successor"),
        },
      });
      if (dto.holdId) {
        await this.consumeOwnHold(tx, dto.holdId, session.id, dto.organizationId);
      }
      return { successor: created, check };
    });

    this.scheduling.invalidateAppointmentPlanning({
      organizationId: dto.organizationId,
      providerIds: [...new Set([existing.providerId, dto.providerId])],
      dateKeys: [
        getNepalAdDateKeyFromIso(existing.startsAt.toISOString()),
        getNepalAdDateKeyFromIso(dto.startsAtIso),
      ],
      locationId: dto.locationId ?? existing.locationId ?? undefined,
    });
    return { originalAppointmentId: id, successorAppointmentId: successor.id, check };
  }

  /**
   * One-tap time fixes change the visit in place (owner Q3); the audit log keeps
   * the old and new times. Reschedule-with-reason stays for client moves.
   */
  async adjustTime(id: string, dto: AdjustAppointmentTimeDto, authorization?: string) {
    const session = await this.auth.requireSession(authorization);
    const existing = await this.prisma.appointment.findFirst({
      where: { id, organizationId: session.organizationId },
      select: {
        id: true,
        organizationId: true,
        locationId: true,
        customerId: true,
        providerId: true,
        startsAt: true,
        endsAt: true,
        durationMinutes: true,
        bufferMinutes: true,
        status: true,
        updatedAt: true,
        services: { select: { serviceId: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Appointment not found" });
    }
    const providerId = dto.providerId ?? existing.providerId;
    assertBookingActor(session, existing.locationId, existing.providerId);
    assertBookingActor(session, existing.locationId, providerId);
    if (!editableStatuses.has(existing.status)) {
      throw new BadRequestException("Only booked or confirmed visits can change time");
    }
    const [invoiceCount, paymentCount] = await Promise.all([
      this.prisma.invoice.count({ where: { appointmentId: id } }),
      this.prisma.payment.count({ where: { appointmentId: id } }),
    ]);
    if (invoiceCount || paymentCount) {
      throw new BadRequestException(
        "Appointments with billing history need an authorized billing decision before changing time",
      );
    }
    if (providerId !== existing.providerId) {
      const provider = await this.prisma.provider.findFirst({
        where: { id: providerId, organizationId: session.organizationId },
        select: { id: true },
      });
      if (!provider) throw new NotFoundException({ code: "NOT_FOUND", message: "Doctor not found." });
    }
    const time = normalizeStaffBookingTime(dto);
    this.assertNotPast(time.startsAt);
    if (dto.expectedUpdatedAtIso && new Date(dto.expectedUpdatedAtIso).getTime() !== existing.updatedAt.getTime()) {
      throw new ConflictException({ code: "APPOINTMENT_CHANGED", message: "This appointment has changed. Refresh and try again." });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockProvidersForBooking(tx, session.organizationId, [existing.providerId, providerId]);
      const check = await this.scheduling.checkStaffBooking(
        {
          organizationId: session.organizationId,
          locationId: existing.locationId ?? undefined,
          providerId,
          startsAt: time.startsAt,
          endsAt: time.endsAt,
          dateKey: time.dateKey,
          clientId: existing.customerId,
          serviceId: existing.services[0]?.serviceId,
          excludeAppointmentIds: [id],
          canSeeLocation: (locationId) => canSeeLocationDetails(session, locationId),
        },
        tx,
      );
      const changed = await tx.appointment.updateMany({
        where: {
          id,
          organizationId: session.organizationId,
          status: existing.status,
          updatedAt: existing.updatedAt,
        },
        data: {
          providerId,
          startsAt: time.startsAt,
          endsAt: time.endsAt,
          durationMinutes: time.durationMinutes,
          bufferMinutes: check.interval.bufferMinutes,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException({ code: "APPOINTMENT_CHANGED", message: "This appointment has changed. Refresh and try again." });
      }
      const oldValue = {
        providerId: existing.providerId,
        startsAtIso: existing.startsAt.toISOString(),
        endsAtIso: existing.endsAt.toISOString(),
        durationMinutes: existing.durationMinutes,
      };
      const newValue = {
        providerId,
        startsAtIso: time.startsAt.toISOString(),
        endsAtIso: time.endsAt.toISOString(),
        durationMinutes: time.durationMinutes,
        bookingFlags: bookingFlags(check),
      };
      const description = bookingDescription(check, "Time adjusted");
      await tx.workflowEvent.create({
        data: {
          organizationId: session.organizationId,
          appointmentId: id,
          fromStatus: existing.status,
          toStatus: existing.status,
          actorUserId: session.id,
          note: description,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: session.organizationId,
          actorId: session.id,
          entityType: "appointment",
          entityId: id,
          action: "time_adjusted",
          oldValue,
          newValue,
          description,
        },
      });
      const updated = await tx.appointment.findFirst({
        where: { id, organizationId: session.organizationId },
        select: { updatedAt: true },
      });
      return { check, updatedAt: updated?.updatedAt ?? new Date() };
    });

    this.scheduling.invalidateAppointmentPlanning({
      organizationId: session.organizationId,
      providerIds: [...new Set([existing.providerId, providerId])],
      dateKeys: [...new Set([
        getNepalAdDateKeyFromIso(existing.startsAt.toISOString()),
        time.dateKey,
      ])],
      locationId: existing.locationId ?? undefined,
    });

    return {
      appointment: {
        id,
        providerId,
        status: displayAppointmentStatus(existing.status),
        startsAtIso: time.startsAt.toISOString(),
        endsAtIso: time.endsAt.toISOString(),
        durationMinutes: time.durationMinutes,
        bufferMinutes: result.check.interval.bufferMinutes,
        updatedAtIso: result.updatedAt.toISOString(),
      },
      check: result.check,
    };
  }

  private assertLifecycleAuthority(
    session: { role: string; effectiveRoles?: string[]; providerId?: string; effectiveRoleScopes?: Array<{ role: string; locationId: string | null }> },
    appointment: { providerId: string; locationId: string | null },
    target: AppointmentStatus,
  ) {
    if (appointment.locationId) {
      assertClinicOperatorForLocation(session, appointment.locationId);
    }

    const roles = appointment.locationId
      ? effectiveRoleUnionForLocation(session, appointment.locationId)
      : session.effectiveRoleScopes
        ? session.effectiveRoleScopes.filter((scope) => scope.locationId === null).map((scope) => scope.role)
        : session.effectiveRoles ?? [session.role];
    const isOwnerOrAdmin = roles.includes("Owner") || roles.includes("Admin");
    const isSchedulingStaff = roles.some((role) =>
      ["Owner", "Admin", "Manager", "Receptionist", "Scheduler"].includes(role),
    );
    const isOwnProvider = roles.includes("Provider") && session.providerId === appointment.providerId;

    // Closing the operational appointment is part of reception's daily work;
    // this grants no authority to sign or amend a clinical Record.
    if (target === "Completed" && isSchedulingStaff) return;
    if (["InProgress", "Completed"].includes(target)) {
      if (isOwnerOrAdmin || isOwnProvider) return;
      throw new ForbiddenException("Only the assigned Provider or an Owner/Admin can begin or complete this appointment");
    }
    if (isSchedulingStaff || isOwnProvider) return;
    throw new ForbiddenException("You are not allowed to perform this appointment workflow action");
  }

  private async requireOperator(authorization?: string, locationId?: string) {
    const session = await this.auth.requireSession(authorization);
    if (locationId) assertClinicOperatorForLocation(session, locationId);
    else assertClinicOperator(session);
    return session;
  }

  private assertSameOrganization(sessionOrganizationId: string, targetOrganizationId: string) {
    if (sessionOrganizationId !== targetOrganizationId) {
      throw new BadRequestException("Cross-organization appointment access is not allowed");
    }
  }

  private async validateAndNormalizeAppointment(
    dto: CreateAppointmentDto | UpdateAppointmentDto,
    excludeAppointmentId?: string,
  ) {
    const startsAt = new Date(dto.startsAtIso);
    if (Number.isNaN(startsAt.getTime())) {
      throw new BadRequestException("Invalid appointment start time");
    }

    const customProcedureName = dto.customProcedureName?.trim();
    if (Boolean(dto.serviceIds.length) === Boolean(customProcedureName) || (customProcedureName && customProcedureName.length > 120)) {
      throw new BadRequestException("Choose catalog services or one custom procedure, not both");
    }
    const resourceId = await this.resolveResourceId(dto);

    const [customer, provider, timing] =
      await Promise.all([
        this.prisma.customer.findFirst({
          where: { id: dto.customerId, organizationId: dto.organizationId },
          select: {
            id: true,
            archivedAt: true,
            mergedIntoCustomerId: true,
          },
        }),
        this.prisma.provider.findFirst({
          where: { id: dto.providerId, organizationId: dto.organizationId },
          select: {
            id: true,
            organizationId: true,
            status: true,
            user: {
              select: {
                status: true,
              },
            },
          },
        }),
        customProcedureName
          ? Promise.resolve({ durationMinutes: 0, serviceBufferMinutes: 0 })
          : this.scheduling.getServiceTiming({
          organizationId: dto.organizationId,
          providerId: dto.providerId,
          locationId: dto.locationId,
          serviceIds: dto.serviceIds,
        }),
      ]);

    if (!customer || !provider) {
      throw new BadRequestException(
        "Invalid organization, customer, or provider",
      );
    }

    if (customer.archivedAt || customer.mergedIntoCustomerId) {
      throw new ConflictException(
        "Selected client is unavailable for appointment booking",
      );
    }

    if (provider.status === "Inactive" || provider.user?.status === "Inactive") {
      throw new ConflictException("Selected provider is inactive");
    }

    // Staff choose start and end in 5-minute steps; a catalog preset only
    // fills the length when an older client sends neither (doc 64 §1).
    const time = normalizeStaffBookingTime({
      startsAtIso: dto.startsAtIso,
      endsAtIso: dto.endsAtIso,
      durationMinutes: dto.durationMinutes ?? (!dto.endsAtIso && timing.durationMinutes
        ? roundUpToStep(timing.durationMinutes)
        : undefined),
    });

    return {
      startsAt: time.startsAt,
      endsAt: time.endsAt,
      durationMinutes: time.durationMinutes,
      dateKey: time.dateKey,
      minimumBufferMinutes: dto.bufferMinutes,
      resourceId,
    };
  }

  private async resolveResourceId(dto: CreateAppointmentDto | UpdateAppointmentDto) {
    if (dto.resourceId) {
      const resource = await this.prisma.resource.findFirst({
        where: {
          id: dto.resourceId,
          organizationId: dto.organizationId,
          locationId: dto.locationId ?? undefined,
        },
        select: { id: true },
      });

      if (!resource) {
        throw new BadRequestException("Selected chair or resource is invalid");
      }

      return resource.id;
    }

    if (!dto.chair) {
      return undefined;
    }

    const resource = await this.prisma.resource.findFirst({
      where: {
        organizationId: dto.organizationId,
        name: dto.chair,
        locationId: dto.locationId ?? undefined,
      },
      select: { id: true },
    });

    return resource?.id;
  }

  /** Locks each doctor row in a fixed order, so bookings per doctor run one at a time. */
  private async lockProvidersForBooking(
    tx: Prisma.TransactionClient,
    organizationId: string,
    providerIds: string[],
  ) {
    for (const providerId of [...new Set(providerIds)].sort()) {
      const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id"
        FROM "Provider"
        WHERE "id" = ${providerId}
          AND "organizationId" = ${organizationId}
        FOR UPDATE
      `);
      if (rows.length !== 1) {
        throw new NotFoundException({ code: "NOT_FOUND", message: "Doctor not found." });
      }
    }
  }

  private checkInTransaction(
    tx: Prisma.TransactionClient,
    session: Parameters<typeof canSeeLocationDetails>[0],
    dto: CreateAppointmentDto,
    normalized: { startsAt: Date; endsAt: Date; dateKey: string; minimumBufferMinutes?: number },
    excludeAppointmentIds?: string[],
  ) {
    return this.scheduling.checkStaffBooking(
      {
        organizationId: dto.organizationId,
        locationId: dto.locationId,
        providerId: dto.providerId,
        startsAt: normalized.startsAt,
        endsAt: normalized.endsAt,
        dateKey: normalized.dateKey,
        clientId: dto.customerId,
        serviceId: dto.serviceIds[0],
        minimumBufferMinutes: normalized.minimumBufferMinutes,
        excludeAppointmentIds,
        excludeHoldsOfUserId: typeof session === "string" ? undefined : (session as { id?: string }).id,
        canSeeLocation: (locationId) => canSeeLocationDetails(session, locationId),
      },
      tx,
    );
  }

  /** Owner rule (doc 64 Q2): a start in the past always uses the past-booking flow. */
  private assertNotPast(startsAt: Date) {
    if (startsAt.getTime() < Date.now()) {
      throw new UnprocessableEntityException({
        code: "PAST_TIME",
        message: "This time has passed. Log it as a past booking instead.",
      });
    }
  }

  /** Staff need no hold; an older client's own hold is marked used. Never refuses. */
  private async consumeOwnHold(
    tx: Prisma.TransactionClient,
    holdId: string,
    actorId: string,
    organizationId: string,
  ) {
    await tx.bookingSlotHold.updateMany({
      where: { id: holdId, organizationId, createdByUserId: actorId, releasedAt: null, consumedAt: null },
      data: { consumedAt: new Date() },
    });
  }

  private mapAppointment(appointment: {
    id: string;
    organizationId: string;
    locationId: string | null;
    customerId: string;
    providerId: string;
    resourceId: string | null;
    startsAt: Date;
    endsAt: Date;
    durationMinutes: number;
    bufferMinutes: number;
    status: AppointmentStatus;
    priority: Priority;
    communicationState: string;
    cancellationReason?: string | null;
    notes: string | null;
    customProcedureName?: string | null;
    resource: { name: string } | null;
    customer?: {
      id: string;
      fullName: string;
      patientCode: string | null;
    };
    provider?: {
      id: string;
      displayName: string;
      color: string;
      specialty: string | null;
    };
    services: Array<{
      serviceId: string;
      service?: {
        id: string;
        name: string;
        category: string;
        durationMinutes: number;
        bufferMinutes: number;
      };
    }>;
  }) {
    return {
      id: appointment.id,
      organizationId: appointment.organizationId,
      locationId: appointment.locationId ?? undefined,
      customerId: appointment.customerId,
      providerId: appointment.providerId,
      resourceId: appointment.resourceId ?? undefined,
      serviceIds: appointment.services.map((item) => item.serviceId),
      customProcedureName: appointment.customProcedureName ?? undefined,
      startsAtIso: appointment.startsAt.toISOString(),
      endsAtIso: appointment.endsAt.toISOString(),
      durationMinutes: appointment.durationMinutes,
      bufferMinutes: appointment.bufferMinutes,
      status: displayAppointmentStatus(appointment.status),
      priority: appointment.priority,
      chair: appointment.resource?.name ?? undefined,
      notes: appointment.notes ?? "",
      communicationState: appointment.communicationState,
      cancellationReason: appointment.cancellationReason ?? undefined,
      clientSummary: appointment.customer
        ? {
            id: appointment.customer.id,
            name: appointment.customer.fullName,
            patientCode: appointment.customer.patientCode ?? undefined,
          }
        : undefined,
      providerSummary: appointment.provider
        ? {
            id: appointment.provider.id,
            name: appointment.provider.displayName,
            color: appointment.provider.color,
            specialty: appointment.provider.specialty ?? undefined,
          }
        : undefined,
      serviceSummaries: appointment.services.flatMap((item) =>
        item.service ? [item.service] : [],
      ),
    };
  }
}
