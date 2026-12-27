import { assertBookingProcedure } from "./dto/booking-procedure.dto";
import { createHash, randomUUID } from "node:crypto";

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { getNepalAdDateKeyFromIso } from "../../lib/nepal-time";
import {
  AuthService,
  type AuthSession,
  type AuthSessionReference,
} from "../auth/auth.service";
import {
  assertBookingActor,
  canSeeLocationDetails,
  clientIdentityCreateRoles,
  clientPhoneAppendRoles,
  hasAnyRole,
} from "../auth/authz";
import {
  normalizeClientPhone,
} from "../customers/client-phone-normalization";
import {
  buildClientCandidateSetVersion,
  clientPhoneNormalizationVersion,
} from "../customers/client-match-version";
import { PrismaService } from "../prisma/prisma.service";
import { normalizeStaffBookingTime, roundUpToStep } from "../scheduling/booking-time";
import { SchedulingService } from "../scheduling/scheduling.service";
import type { StaffBookingCheck } from "../scheduling/staff-booking-check";
import { bookingDescription, bookingFlags } from "../scheduling/booking-audit";
import type {
  BookingConfirmationClientDto,
  ConfirmBookingDto,
} from "./dto/booking-confirmation.dto";

const PHONE_NORMALIZATION_VERSION = clientPhoneNormalizationVersion;
const MAX_SERIALIZATION_ATTEMPTS = 3;

type ConfirmationResponse = {
  confirmationId: string;
  appointment: {
    id: string;
    status: "Scheduled";
    startsAtIso: string;
    endsAtIso: string;
    durationMinutes: number;
    bufferMinutes: number;
    priority: "Low" | "Normal" | "High" | "Urgent";
  };
  client: {
    id: string;
    name: string;
    clientCode: string | null;
    created: boolean;
    phoneAppended: boolean;
    identityReviewCreated: boolean;
  };
  hold: { id: string; status: "consumed" } | null;
  /** What the booking overlapped when it saved (doc 64 §6.2). */
  check: Omit<StaffBookingCheck, "suggestions" | "dayBlocks">;
  replayed: boolean;
};

@Injectable()
export class BookingConfirmationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SchedulingService)
    private readonly scheduling: SchedulingService,
  ) {}

  async confirm(
    dto: ConfirmBookingDto,
    idempotencyKey: string,
    authorization?: AuthSessionReference,
  ): Promise<ConfirmationResponse> {
    const actor = await this.auth.requireSession(authorization);
    assertBookingActor(actor, dto.locationId, dto.providerId);
    this.assertConfirmation(dto);
    const requestHash = this.requestHash(dto);

    const replay = await this.findReplay(
      actor.organizationId,
      actor.id,
      idempotencyKey,
    );
    if (replay) {
      return this.replayResponse(replay.requestHash, requestHash, replay.response);
    }

    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_SERIALIZATION_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.prisma.$transaction(
          (tx) =>
            this.confirmTransaction(
              tx,
              dto,
              idempotencyKey,
              requestHash,
              actor,
            ),
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait: 10_000,
            timeout: 20_000,
          },
        );
        this.scheduling.invalidateAppointmentPlanning({
          organizationId: actor.organizationId,
          providerIds: [dto.providerId],
          dateKeys: [getNepalAdDateKeyFromIso(dto.startsAtIso)],
          locationId: dto.locationId,
        });
        return result;
      } catch (error) {
        lastError = error;
        if (this.isReceiptUniqueConflict(error)) {
          const winner = await this.findReplay(
            actor.organizationId,
            actor.id,
            idempotencyKey,
          );
          if (winner) {
            return this.replayResponse(
              winner.requestHash,
              requestHash,
              winner.response,
            );
          }
        }
        if (!this.isSerializationFailure(error) || attempt === MAX_SERIALIZATION_ATTEMPTS) {
          throw error;
        }
      }
    }
    throw lastError;
  }

  private async confirmTransaction(
    tx: Prisma.TransactionClient,
    dto: ConfirmBookingDto,
    idempotencyKey: string,
    requestHash: string,
    actor: AuthSession,
  ): Promise<ConfirmationResponse> {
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
      return this.replayResponse(
        existing.requestHash,
        requestHash,
        existing.response,
      );
    }

    await this.lockProvider(tx, actor.organizationId, dto.providerId);
    const now = await this.databaseNow(tx);
    // Older clients may send a catalog procedure with neither end nor length.
    const presetMinutes =
      !dto.endsAtIso && dto.durationMinutes === undefined && dto.serviceId
        ? roundUpToStep((await this.scheduling.getServiceTiming({
            organizationId: actor.organizationId,
            providerId: dto.providerId,
            locationId: dto.locationId,
            serviceIds: [dto.serviceId],
          }, tx)).durationMinutes)
        : undefined;
    const time = normalizeStaffBookingTime({
      startsAtIso: dto.startsAtIso,
      endsAtIso: dto.endsAtIso,
      durationMinutes: dto.durationMinutes ?? presetMinutes,
    });
    const startsAt = time.startsAt;
    const endsAt = time.endsAt;
    // Owner rule (doc 64 Q2): a start in the past always uses the past-booking flow.
    if (startsAt < now) {
      throw new UnprocessableEntityException({
        code: "PAST_TIME",
        message: "This time has passed. Log it as a past booking instead.",
      });
    }
    const horizon = new Date(now);
    horizon.setUTCFullYear(horizon.getUTCFullYear() + 1);
    if (startsAt > horizon) {
      throw new BadRequestException({
        code: "INVALID_TIME",
        message: "Bookings can be made up to one year ahead.",
      });
    }

    const location = await tx.location.findFirst({
      where: {
        id: dto.locationId,
        organizationId: actor.organizationId,
        isActive: true,
      },
      select: { id: true },
    });
    if (!location) {
      throw new ForbiddenException({
        code: "BOOKING_NOT_ALLOWED",
        message: "The selected clinic location is unavailable.",
      });
    }

    const clientIdForCheck =
      dto.client.mode === "existing" ? dto.client.clientId : undefined;
    // Staff booking never needs a hold and is never refused for overlap or
    // hours (doc 62/64). The check runs under the provider lock, so it reports
    // exactly what was there when this booking saved.
    const check = await this.scheduling.checkStaffBooking(
      {
        organizationId: actor.organizationId,
        locationId: dto.locationId,
        providerId: dto.providerId,
        startsAt,
        endsAt,
        dateKey: time.dateKey,
        clientId: clientIdForCheck,
        serviceId: dto.serviceId,
        excludeHoldsOfUserId: actor.id,
        now,
        canSeeLocation: (locationId) => canSeeLocationDetails(actor, locationId),
      },
      tx,
    );
    const timing = {
      durationMinutes: time.durationMinutes,
      bufferMinutes: check.interval.bufferMinutes,
    };
    const hold = dto.holdId ? await this.consumeOwnHold(tx, dto.holdId, actor, now) : null;
    const client = await this.resolveClient(tx, dto.client, actor);
    const appointment = await tx.appointment.create({
      data: {
        organizationId: actor.organizationId,
        locationId: dto.locationId,
        customerId: client.id,
        providerId: dto.providerId,
        startsAt,
        endsAt,
        durationMinutes: timing.durationMinutes,
        bufferMinutes: timing.bufferMinutes,
        priority: dto.priority,
        status: "Scheduled",
        communicationState: "Unconfirmed",
        notes: dto.notes?.trim() || null,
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
        toStatus: "Scheduled",
        actorUserId: actor.id,
        note: bookingDescription(check, "Atomic guided booking confirmation"),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: actor.organizationId,
        actorId: actor.id,
        entityType: "appointment",
        entityId: appointment.id,
        action: "created",
        newValue: {
          source: "guided_booking_confirmation",
          locationId: dto.locationId,
          providerId: dto.providerId,
          serviceId: dto.serviceId,
          customProcedureName: dto.customProcedureName?.trim(),
          customerId: client.id,
          startsAtIso: startsAt.toISOString(),
          durationMinutes: timing.durationMinutes,
          bufferMinutes: timing.bufferMinutes,
          priority: dto.priority,
          endsAtIso: endsAt.toISOString(),
          holdId: hold?.id ?? null,
          bookingFlags: bookingFlags(check),
        },
        description: bookingDescription(check, "Appointment created atomically from guided booking"),
      },
    });

    const confirmationId = randomUUID();
    const response: ConfirmationResponse = {
      confirmationId,
      appointment: {
        id: appointment.id,
        status: "Scheduled",
        startsAtIso: startsAt.toISOString(),
        endsAtIso: endsAt.toISOString(),
        durationMinutes: timing.durationMinutes,
        bufferMinutes: timing.bufferMinutes,
        priority: dto.priority,
      },
      client: {
        id: client.id,
        name: client.name,
        clientCode: client.clientCode,
        created: client.created,
        phoneAppended: client.phoneAppended,
        identityReviewCreated: client.identityReviewCreated,
      },
      hold: hold ? { id: hold.id, status: "consumed" } : null,
      check: {
        result: check.result,
        interval: check.interval,
        flags: check.flags,
        overlaps: check.overlaps,
        warnings: check.warnings,
        checkedAtIso: check.checkedAtIso,
      },
      replayed: false,
    };
    await tx.bookingConfirmation.create({
      data: {
        id: confirmationId,
        organizationId: actor.organizationId,
        actorUserId: actor.id,
        idempotencyKey,
        draftId: dto.draftId,
        requestHash,
        appointmentId: appointment.id,
        customerId: client.id,
        holdId: hold?.id,
        response: response as unknown as Prisma.InputJsonObject,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: actor.organizationId,
        actorId: actor.id,
        entityType: "booking_confirmation",
        entityId: confirmationId,
        action: "completed",
        newValue: {
          appointmentId: appointment.id,
          customerId: client.id,
          holdId: hold?.id ?? null,
          replaySafe: true,
        },
        description: "Atomic booking confirmation completed",
      },
    });
    return response;
  }

  private async resolveClient(
    tx: Prisma.TransactionClient,
    input: BookingConfirmationClientDto,
    actor: AuthSession,
  ) {
    if (input.mode === "existing") {
      if (!input.clientId) {
        throw new BadRequestException({
          code: "INVALID_CONFIRMATION",
          message: "An existing Client selection is required.",
        });
      }
      const existing = await tx.customer.findFirst({
        where: {
          id: input.clientId,
          organizationId: actor.organizationId,
          archivedAt: null,
          mergedIntoCustomerId: null,
        },
        select: {
          id: true,
          fullName: true,
          patientCode: true,
          phone: true,
          phones: {
            where: { archivedAt: null },
            select: { normalizedValue: true },
          },
        },
      });
      if (!existing) {
        throw this.conflict(
          "CLIENT_UNAVAILABLE",
          "The selected Client is unavailable.",
        );
      }
      let phoneAppended = false;
      if (input.phone?.trim()) {
        const normalized = this.validPhone(input.phone);
        const alreadyKnown =
          normalizeClientPhone(existing.phone) === normalized ||
          existing.phones.some(
            (phone) => phone.normalizedValue === normalized,
          );
        if (!alreadyKnown) {
          this.assertClientPhoneAppender(actor);
          const phoneId = randomUUID();
          const inserted = await tx.$queryRaw<Array<{ id: string }>>(
            Prisma.sql`
              INSERT INTO "ClientPhone" (
                "id", "organizationId", "customerId", "rawValue",
                "normalizedValue", "normalizationVersion", "type",
                "isPrimary", "source", "sourceMetadata",
                "createdByUserId", "updatedAt"
              )
              VALUES (
                ${phoneId}, ${actor.organizationId}, ${existing.id},
                ${input.phone.trim()}, ${normalized},
                ${PHONE_NORMALIZATION_VERSION}, 'Mobile', false,
                'BookingSelection',
                CAST(${JSON.stringify({
                  reason: "booking_identity_selection",
                })} AS jsonb),
                ${actor.id}, CURRENT_TIMESTAMP
              )
              ON CONFLICT ("customerId", "normalizedValue")
                WHERE "archivedAt" IS NULL
              DO NOTHING
              RETURNING "id"
            `,
          );
          phoneAppended = inserted.length === 1;
          if (phoneAppended) {
            await tx.auditLog.create({
              data: {
                organizationId: actor.organizationId,
                actorId: actor.id,
                entityType: "client_phone",
                entityId: phoneId,
                action: "added",
                newValue: {
                  clientId: existing.id,
                  last4: normalized.slice(-4),
                  source: "booking_confirmation",
                },
                description:
                  "Secondary Client phone added during booking",
              },
            });
          }
        }
      }
      return {
        id: existing.id,
        name: existing.fullName,
        clientCode: existing.patientCode,
        created: false,
        phoneAppended,
        identityReviewCreated: false,
      };
    }

    this.assertClientCreator(actor);
    const name = input.name?.trim() ?? "";
    if (!name) {
      throw new BadRequestException({
        code: "INVALID_CONFIRMATION",
        message: "Client name is required.",
      });
    }
    const normalizedPhone = this.validPhone(input.phone);
    const candidateSelect = {
      id: true,
      fullName: true,
      updatedAt: true,
      normalizedPhone: true,
      phones: {
        where: { archivedAt: null },
        select: {
          id: true,
          normalizedValue: true,
          updatedAt: true,
        },
      },
    } satisfies Prisma.CustomerSelect;
    const exactCandidates = await tx.customer.findMany({
      where: {
        organizationId: actor.organizationId,
        archivedAt: null,
        mergedIntoCustomerId: null,
        OR: [
          { normalizedPhone },
          {
            phones: {
              some: { normalizedValue: normalizedPhone, archivedAt: null },
            },
          },
        ],
      },
      select: candidateSelect,
      orderBy: [{ updatedAt: "desc" }],
      take: 6,
    });
    const nameCandidates =
      exactCandidates.length < 6
        ? await tx.customer.findMany({
            where: {
              organizationId: actor.organizationId,
              archivedAt: null,
              mergedIntoCustomerId: null,
              id: {
                notIn: exactCandidates.map((candidate) => candidate.id),
              },
              fullName: { equals: name, mode: "insensitive" },
            },
            select: candidateSelect,
            orderBy: [{ updatedAt: "desc" }],
            take: 6 - exactCandidates.length,
          })
        : [];
    const candidates = [...exactCandidates, ...nameCandidates];
    const candidateVersion = buildClientCandidateSetVersion(
      normalizedPhone,
      candidates,
    );
    if (input.candidateSetVersion !== candidateVersion) {
      throw this.conflict(
        "IDENTITY_MATCH_CHANGED",
        "Possible Client matches changed. Review them again.",
      );
    }
    if (candidates.length && !input.duplicateCheckAcknowledged) {
      throw this.conflict(
        "MATCH_REVIEW_REQUIRED",
        "Potential matching Clients require explicit review.",
      );
    }

    const sequence = await tx.clientCodeSequence.upsert({
      where: { organizationId: actor.organizationId },
      create: { organizationId: actor.organizationId, nextValue: 2 },
      update: { nextValue: { increment: 1 } },
    });
    const clientCode = `CL-${String(sequence.nextValue - 1).padStart(6, "0")}`;
    const created = await tx.customer.create({
      data: {
        organizationId: actor.organizationId,
        fullName: name,
        patientCode: clientCode,
        phone: input.phone!.trim(),
        normalizedPhone,
        address: input.address?.trim() || null,
        riskLabel: "Routine",
        dentalChart: {
          create: {
            chartData: { segments: [], notes: [], version: 1 },
            version: 1,
          },
        },
      },
      select: { id: true, fullName: true, patientCode: true },
    });
    await tx.clientPhone.create({
      data: {
        organizationId: actor.organizationId,
        customerId: created.id,
        rawValue: input.phone!.trim(),
        normalizedValue: normalizedPhone,
        normalizationVersion: PHONE_NORMALIZATION_VERSION,
        type: "Mobile",
        isPrimary: true,
        source: "BookingCreate",
        createdByUserId: actor.id,
      },
    });
    const candidateIds = new Set(
      candidates.map((candidate) => candidate.id),
    );
    const validatedSkippedIds = (
      input.skippedPossibleMatchClientIds ?? []
    ).filter((id) => candidateIds.has(id));
    const reviewRequired =
      Boolean(input.priorVisitedClinic) ||
      validatedSkippedIds.length > 0 ||
      candidates.length > 0;
    if (reviewRequired) {
      await tx.clientIdentityReview.create({
        data: {
          organizationId: actor.organizationId,
          customerId: created.id,
          reason: input.priorVisitedClinic
            ? "PriorVisitClaim"
            : "SkippedPossibleMatches",
          candidateSnapshot: candidates.map((candidate) => ({
            customerId: candidate.id,
            score:
              candidate.normalizedPhone === normalizedPhone ||
              candidate.phones.some(
                (phone) => phone.normalizedValue === normalizedPhone,
              )
                ? 100
                : 35,
            confidence:
              candidate.normalizedPhone === normalizedPhone ||
              candidate.phones.some(
                (phone) => phone.normalizedValue === normalizedPhone,
              )
                ? "strong"
                : "weak",
            matchedOn:
              candidate.normalizedPhone === normalizedPhone ||
              candidate.phones.some(
                (phone) => phone.normalizedValue === normalizedPhone,
              )
                ? ["phone"]
                : ["name"],
          })),
          context: {
            source: "booking_confirmation",
            candidateSetVersion: candidateVersion,
            skippedPossibleMatchClientIds:
              validatedSkippedIds,
            priorVisitedClinic: Boolean(input.priorVisitedClinic),
          },
          createdByUserId: actor.id,
        },
      });
    }
    await tx.auditLog.create({
      data: {
        organizationId: actor.organizationId,
        actorId: actor.id,
        entityType: "client",
        entityId: created.id,
        action: "created",
        newValue: {
          clientCode,
          source: "booking_confirmation",
          phoneProvided: true,
          duplicateCheckAcknowledged: Boolean(
            input.duplicateCheckAcknowledged,
          ),
          identityReviewCreated: reviewRequired,
        },
        description: "Client created atomically during booking",
      },
    });
    return {
      id: created.id,
      name: created.fullName,
      clientCode: created.patientCode,
      created: true,
      phoneAppended: false,
      identityReviewCreated: reviewRequired,
    };
  }

  /**
   * Staff need no hold. An older client may still send its own hold; it is
   * marked used so it stops showing as "held online". Never refuses.
   */
  private async consumeOwnHold(
    tx: Prisma.TransactionClient,
    holdId: string,
    actor: AuthSession,
    now: Date,
  ) {
    const consumed = await tx.bookingSlotHold.updateMany({
      where: {
        id: holdId,
        organizationId: actor.organizationId,
        createdByUserId: actor.id,
        releasedAt: null,
        consumedAt: null,
      },
      data: { consumedAt: now },
    });
    return consumed.count === 1 ? { id: holdId } : null;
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
      throw new NotFoundException({
        code: "NOT_FOUND",
        message: "Doctor not found.",
      });
    }
  }

  private async databaseNow(tx: Prisma.TransactionClient) {
    const rows = await tx.$queryRaw<Array<{ now: Date }>>(
      Prisma.sql`SELECT CURRENT_TIMESTAMP AS "now"`,
    );
    return rows[0]?.now ?? new Date();
  }

  private async findReplay(
    organizationId: string,
    actorUserId: string,
    idempotencyKey: string,
  ) {
    return this.prisma.bookingConfirmation.findUnique({
      where: {
        organizationId_actorUserId_idempotencyKey: {
          organizationId,
          actorUserId,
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
  ) {
    if (storedHash !== requestHash) {
      throw this.conflict(
        "IDEMPOTENCY_KEY_REUSED",
        "This idempotency key was already used for another booking.",
      );
    }
    return {
      ...(response as unknown as Omit<ConfirmationResponse, "replayed">),
      replayed: true,
    };
  }

  private requestHash(dto: ConfirmBookingDto) {
    const client =
      dto.client.mode === "existing"
        ? {
            mode: "existing",
            clientId: dto.client.clientId,
            phone: dto.client.phone
              ? normalizeClientPhone(dto.client.phone)
              : undefined,
          }
        : {
            mode: "new",
            name: dto.client.name?.trim(),
            phone: normalizeClientPhone(dto.client.phone),
            address: dto.client.address?.trim() || undefined,
            priorVisitedClinic: Boolean(dto.client.priorVisitedClinic),
            duplicateCheckAcknowledged: Boolean(
              dto.client.duplicateCheckAcknowledged,
            ),
            skippedPossibleMatchClientIds: [
              ...(dto.client.skippedPossibleMatchClientIds ?? []),
            ].sort(),
            candidateSetVersion: dto.client.candidateSetVersion,
          };
    return createHash("sha256")
      .update(
        JSON.stringify({
          draftId: dto.draftId,
          locationId: dto.locationId,
          providerId: dto.providerId,
          serviceId: dto.serviceId,
          customProcedureName: dto.customProcedureName?.trim(),
          startsAtIso: new Date(dto.startsAtIso).toISOString(),
          // Start and end both count: same key with changed times is refused.
          endsAtIso: dto.endsAtIso
            ? new Date(dto.endsAtIso).toISOString()
            : dto.durationMinutes !== undefined
              ? new Date(new Date(dto.startsAtIso).getTime() + dto.durationMinutes * 60_000).toISOString()
              : undefined,
          priority: dto.priority,
          notes: dto.notes?.trim() || undefined,
          client,
        }),
      )
      .digest("hex");
  }

  private assertConfirmation(dto: ConfirmBookingDto) {
    assertBookingProcedure(dto);
    if (!dto.client) {
      throw new BadRequestException({
        code: "INVALID_CONFIRMATION",
        message: "Client details are required.",
      });
    }
    if (dto.client.mode === "new" && !dto.client.phone) {
      throw new BadRequestException({
        code: "INVALID_CONFIRMATION",
        message: "Client phone is required.",
      });
    }
    if (
      dto.client.mode === "new" &&
      !dto.client.candidateSetVersion
    ) {
      throw new BadRequestException({
        code: "INVALID_CONFIRMATION",
        message: "Client match review version is required.",
      });
    }
  }

  private validPhone(value?: string | null) {
    const normalized = normalizeClientPhone(value);
    if (normalized.length < 7 || normalized.length > 15) {
      throw new BadRequestException({
        code: "INVALID_CONFIRMATION",
        message: "Phone number must contain 7 to 15 digits.",
      });
    }
    return normalized;
  }

  private assertClientCreator(actor: AuthSession) {
    if (!hasAnyRole(actor, clientIdentityCreateRoles)) {
      throw new ForbiddenException({
        code: "CLIENT_WRITE_NOT_ALLOWED",
        message: "You are not allowed to create Client identity.",
      });
    }
  }

  private assertClientPhoneAppender(actor: AuthSession) {
    if (!hasAnyRole(actor, clientPhoneAppendRoles)) {
      throw new ForbiddenException({
        code: "CLIENT_WRITE_NOT_ALLOWED",
        message: "You are not allowed to add a Client phone.",
      });
    }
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
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== "P2002"
    ) {
      return false;
    }
    return JSON.stringify(error.meta ?? {}).includes(
      "idempotencyKey",
    );
  }
}
