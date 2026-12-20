import { createHash, randomUUID } from "node:crypto";

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { getNepalAdDateKeyFromIso } from "../../lib/nepal-time";
import {
  AuthService,
  type AuthSession,
  type AuthSessionReference,
} from "../auth/auth.service";
import { assertBookingActor, canSeeLocationDetails } from "../auth/authz";
import { bookingFlags } from "../scheduling/booking-audit";
import { normalizeStaffBookingTime } from "../scheduling/booking-time";
import type { StaffBookingCheck } from "../scheduling/staff-booking-check";
import { PrismaService } from "../prisma/prisma.service";
import { SchedulingService } from "../scheduling/scheduling.service";
import { assertBookingProcedure } from "./dto/booking-procedure.dto";
import {
  pastAppointmentOutcomes,
  type LogPastAppointmentDto,
  type PastAppointmentOutcome,
} from "./dto/log-past-appointment.dto";
import {
  PAST_BOOKING_LIMIT_DAYS,
  pastBookingEarliestStart,
} from "./past-booking";

const MAX_SERIALIZATION_ATTEMPTS = 3;

export type PastAppointmentResponse = {
  logId: string;
  appointment: {
    id: string;
    status: PastAppointmentOutcome;
    startsAtIso: string;
    endsAtIso: string;
    durationMinutes: number;
    bufferMinutes: number;
    reason: string | null;
    loggedAfterTheFact: true;
    loggedAtIso: string;
    loggedByUserId: string;
  };
  client: { id: string; name: string; clientCode: string | null };
  /** What the log overlapped when saved; null for a cancelled outcome. */
  check: Omit<StaffBookingCheck, "suggestions" | "dayBlocks"> | null;
  replayed: boolean;
};

/**
 * Records an appointment whose time already passed. It never uses a hold.
 * Overlaps (completed visits included) are saved and reported, not refused.
 */
@Injectable()
export class PastAppointmentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SchedulingService)
    private readonly scheduling: SchedulingService,
  ) {}

  async log(
    dto: LogPastAppointmentDto,
    idempotencyKey: string,
    authorization?: AuthSessionReference,
  ): Promise<PastAppointmentResponse> {
    const actor = await this.auth.requireSession(authorization);
    assertBookingActor(actor, dto.locationId, dto.providerId);
    this.assertInput(dto);
    const requestHash = this.requestHash(dto);

    const replay = await this.findReplay(actor, idempotencyKey);
    if (replay) {
      return this.replayResponse(replay.requestHash, requestHash, replay.response);
    }

    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_SERIALIZATION_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.prisma.$transaction(
          (tx) => this.logTransaction(tx, dto, idempotencyKey, requestHash, actor),
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait: 10_000,
            timeout: 20_000,
          },
        );
        if (!result.replayed) {
          this.scheduling.invalidateAppointmentPlanning({
            organizationId: actor.organizationId,
            providerIds: [dto.providerId],
            dateKeys: [getNepalAdDateKeyFromIso(dto.startsAtIso)],
            locationId: dto.locationId,
          });
        }
        return result;
      } catch (error) {
        lastError = error;
        if (this.isReceiptUniqueConflict(error)) {
          const winner = await this.findReplay(actor, idempotencyKey);
          if (winner) {
            return this.replayResponse(winner.requestHash, requestHash, winner.response);
          }
        }
        if (!this.isSerializationFailure(error) || attempt === MAX_SERIALIZATION_ATTEMPTS) {
          throw error;
        }
      }
    }
    throw lastError;
  }

  private async logTransaction(
    tx: Prisma.TransactionClient,
    dto: LogPastAppointmentDto,
    idempotencyKey: string,
    requestHash: string,
    actor: AuthSession,
  ): Promise<PastAppointmentResponse> {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended(
          ${`${actor.organizationId}:${actor.id}:${idempotencyKey}`},
          0
        )
      )
    `);
    const existing = await tx.bookingConfirmation.findUnique({
      where: {
        organizationId_actorUserId_idempotencyKey: {
          organizationId: actor.organizationId,
          actorUserId: actor.id,
          idempotencyKey,
        },
      },
      select: { requestHash: true, response: true },
    });
    if (existing) {
      return this.replayResponse(existing.requestHash, requestHash, existing.response);
    }

    await this.lockProvider(tx, actor.organizationId, dto.providerId);
    const now = await this.databaseNow(tx);
    const time = normalizeStaffBookingTime(dto);
    const startsAt = time.startsAt;
    if (startsAt > now) {
      throw this.conflict(
        "PAST_TIME_REQUIRED",
        "This time has not passed yet. Use normal booking for future times.",
      );
    }
    if (startsAt < pastBookingEarliestStart(now)) {
      throw this.conflict(
        "PAST_LIMIT_EXCEEDED",
        `Past appointments can be logged up to ${PAST_BOOKING_LIMIT_DAYS} days back.`,
      );
    }

    const location = await tx.location.findFirst({
      where: { id: dto.locationId, organizationId: actor.organizationId, isActive: true },
      select: { id: true },
    });
    if (!location) {
      throw new ForbiddenException({
        code: "BOOKING_NOT_ALLOWED",
        message: "The selected clinic location is unavailable.",
      });
    }
    const client = await tx.customer.findFirst({
      where: {
        id: dto.clientId,
        organizationId: actor.organizationId,
        archivedAt: null,
        mergedIntoCustomerId: null,
      },
      select: { id: true, fullName: true, patientCode: true },
    });
    if (!client) {
      throw this.conflict("CLIENT_UNAVAILABLE", "The selected Client is unavailable.");
    }
    if (dto.serviceId) {
      // A service retired since the visit may still be recorded; it must be this clinic's.
      const service = await tx.service.findFirst({
        where: { id: dto.serviceId, organizationId: actor.organizationId },
        select: { id: true },
      });
      if (!service) {
        throw this.conflict("SERVICE_UNAVAILABLE", "The selected procedure is unavailable.");
      }
    }

    const durationMinutes = time.durationMinutes;
    const bufferMinutes = 0;
    const endsAt = time.endsAt;
    // Inform, don't block (doc 64 §5.9): overlaps are saved and reported.
    // Completed visits count for past times (owner Q5). A cancelled visit
    // never occupied the doctor, so it is not checked.
    const check = dto.outcome === "Cancelled"
      ? null
      : await this.scheduling.checkStaffBooking(
          {
            organizationId: actor.organizationId,
            locationId: dto.locationId,
            providerId: dto.providerId,
            startsAt,
            endsAt,
            dateKey: time.dateKey,
            clientId: client.id,
            serviceId: dto.serviceId,
            countCompleted: true,
            excludeHoldsOfUserId: actor.id,
            now,
            canSeeLocation: (locationId) => canSeeLocationDetails(actor, locationId),
          },
          tx,
        );

    const reason = dto.reason?.trim() || null;
    const notes = dto.notes?.trim() || null;
    const appointment = await tx.appointment.create({
      data: {
        organizationId: actor.organizationId,
        locationId: dto.locationId,
        customerId: client.id,
        providerId: dto.providerId,
        startsAt,
        endsAt,
        durationMinutes,
        bufferMinutes,
        priority: "Normal",
        status: dto.outcome,
        // Same recovery rule as a live no-show: it goes on the call list.
        communicationState: dto.outcome === "NoShow" ? "Needs call" : "Unconfirmed",
        cancellationReason: dto.outcome === "Cancelled" ? reason : null,
        notes,
        customProcedureName: dto.customProcedureName?.trim(),
        services: dto.serviceId ? { create: [{ serviceId: dto.serviceId }] } : undefined,
      },
      select: { id: true },
    });
    await tx.workflowEvent.create({
      data: {
        organizationId: actor.organizationId,
        appointmentId: appointment.id,
        fromStatus: null,
        toStatus: dto.outcome,
        actorUserId: actor.id,
        note: reason ? `Logged after the fact: ${reason}` : "Logged after the fact",
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: actor.organizationId,
        actorId: actor.id,
        entityType: "appointment",
        entityId: appointment.id,
        action: "logged_after_the_fact",
        newValue: {
          source: "past_appointment_log",
          loggedAfterTheFact: true,
          loggedByUserId: actor.id,
          loggedAtIso: now.toISOString(),
          status: dto.outcome,
          reason,
          locationId: dto.locationId,
          providerId: dto.providerId,
          serviceId: dto.serviceId ?? null,
          customProcedureName: dto.customProcedureName?.trim() ?? null,
          customerId: client.id,
          startsAtIso: startsAt.toISOString(),
          endsAtIso: endsAt.toISOString(),
          durationMinutes,
          bookingFlags: check ? bookingFlags(check) : null,
        },
        description: check?.flags.overlap
          ? "Appointment logged after the fact; booked with overlap"
          : "Appointment logged after the fact",
      },
    });

    const logId = randomUUID();
    const response: PastAppointmentResponse = {
      logId,
      appointment: {
        id: appointment.id,
        status: dto.outcome,
        startsAtIso: startsAt.toISOString(),
        endsAtIso: endsAt.toISOString(),
        durationMinutes,
        bufferMinutes,
        reason,
        loggedAfterTheFact: true,
        loggedAtIso: now.toISOString(),
        loggedByUserId: actor.id,
      },
      client: { id: client.id, name: client.fullName, clientCode: client.patientCode },
      check: check
        ? {
            result: check.result,
            interval: check.interval,
            flags: check.flags,
            overlaps: check.overlaps,
            warnings: check.warnings,
            checkedAtIso: check.checkedAtIso,
          }
        : null,
      replayed: false,
    };
    // The booking receipt table already gives per-actor idempotency keys.
    await tx.bookingConfirmation.create({
      data: {
        id: logId,
        organizationId: actor.organizationId,
        actorUserId: actor.id,
        idempotencyKey,
        draftId: logId,
        requestHash,
        appointmentId: appointment.id,
        customerId: client.id,
        response: response as unknown as Prisma.InputJsonObject,
      },
    });
    return response;
  }

  private assertInput(dto: LogPastAppointmentDto) {
    assertBookingProcedure(dto);
    if (dto.durationMinutes === undefined && !dto.endsAtIso) {
      throw this.invalid("End time is required.");
    }
    if (!pastAppointmentOutcomes.includes(dto.outcome)) {
      throw this.invalid("Choose what happened: Completed, Cancelled or No-show.");
    }
    if (dto.outcome !== "Completed" && !dto.reason?.trim()) {
      throw this.invalid(
        `${dto.outcome === "Cancelled" ? "Cancellation" : "No-show"} reason is required.`,
      );
    }
    if (Number.isNaN(new Date(dto.startsAtIso).getTime())) {
      throw this.invalid("The start time is invalid.");
    }
  }

  private requestHash(dto: LogPastAppointmentDto) {
    return createHash("sha256")
      .update(
        JSON.stringify({
          kind: "past_appointment_log",
          clientId: dto.clientId,
          locationId: dto.locationId,
          providerId: dto.providerId,
          serviceId: dto.serviceId,
          customProcedureName: dto.customProcedureName?.trim(),
          startsAtIso: new Date(dto.startsAtIso).toISOString(),
          endsAtIso: dto.endsAtIso
            ? new Date(dto.endsAtIso).toISOString()
            : new Date(new Date(dto.startsAtIso).getTime() + (dto.durationMinutes ?? 0) * 60_000).toISOString(),
          outcome: dto.outcome,
          reason: dto.reason?.trim() || undefined,
          notes: dto.notes?.trim() || undefined,
        }),
      )
      .digest("hex");
  }

  private findReplay(actor: AuthSession, idempotencyKey: string) {
    return this.prisma.bookingConfirmation.findUnique({
      where: {
        organizationId_actorUserId_idempotencyKey: {
          organizationId: actor.organizationId,
          actorUserId: actor.id,
          idempotencyKey,
        },
      },
      select: { requestHash: true, response: true },
    });
  }

  private replayResponse(
    storedHash: string,
    requestHash: string,
    response: Prisma.JsonValue,
  ): PastAppointmentResponse {
    if (storedHash !== requestHash) {
      throw this.conflict(
        "IDEMPOTENCY_KEY_REUSED",
        "This request id was already used for different details.",
      );
    }
    return {
      ...(response as unknown as Omit<PastAppointmentResponse, "replayed">),
      replayed: true,
    };
  }

  private async lockProvider(
    tx: Prisma.TransactionClient,
    organizationId: string,
    providerId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id"
      FROM "Provider"
      WHERE "id" = ${providerId}
        AND "organizationId" = ${organizationId}
      FOR UPDATE
    `);
    if (rows.length !== 1) {
      throw this.conflict("SLOT_UNAVAILABLE", "The selected Provider is unavailable.");
    }
  }

  private async databaseNow(tx: Prisma.TransactionClient) {
    const rows = await tx.$queryRaw<Array<{ now: Date }>>(
      Prisma.sql`SELECT CURRENT_TIMESTAMP AS "now"`,
    );
    return rows[0]?.now ?? new Date();
  }

  private invalid(message: string) {
    return new BadRequestException({ code: "INVALID_PAST_APPOINTMENT", message });
  }

  private conflict(code: string, message: string) {
    return new ConflictException({ code, message });
  }

  private isSerializationFailure(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    );
  }

  private isReceiptUniqueConflict(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002" &&
      JSON.stringify(error.meta ?? {}).includes("idempotencyKey")
    );
  }
}
