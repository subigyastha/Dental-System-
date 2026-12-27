import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";

import { HttpException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@prisma/client";

import { BookingConfirmationService } from "../modules/api-v1/booking-confirmation.service";
import { ScheduleCacheService } from "../modules/scheduling/schedule-cache.service";
import { SchedulingService } from "../modules/scheduling/scheduling.service";

const databaseUrl = process.env.BOOKING_CONFIRMATION_TEST_DATABASE_URL;

test(
  "atomic booking confirmation uses real PostgreSQL locks and rollback",
  { skip: databaseUrl ? false : "Set BOOKING_CONFIRMATION_TEST_DATABASE_URL to run" },
  async () => {
    process.env.DATABASE_URL = databaseUrl;
    const prisma = new PrismaClient();
    const prefix = `b6-${randomUUID()}`;
    const organizationId = `${prefix}-organization`;
    const locationId = `${prefix}-location`;
    const actorUserId = `${prefix}-actor`;
    const providerId = `${prefix}-provider`;
    const serviceId = `${prefix}-service`;
    const customerId = `${prefix}-customer`;
    const actor = {
      id: actorUserId,
      organizationId,
      role: "Receptionist",
      effectiveRoles: ["Receptionist"],
      name: "B6 Reception",
      email: `${prefix}@example.test`,
    };
    // Real overlap check against this database (doc 64); only the buffer
    // is pinned so the assertions below stay independent of clinic settings.
    const realScheduling = new SchedulingService(prisma as never, new ScheduleCacheService());
    const scheduling = {
      getServiceTiming: realScheduling.getServiceTiming.bind(realScheduling),
      checkStaffBooking: (params: Parameters<SchedulingService["checkStaffBooking"]>[0], tx?: never) =>
        realScheduling.checkStaffBooking({ ...params, minimumBufferMinutes: 10 }, tx),
      invalidateAppointmentPlanning: () => undefined,
    };
    const auth = { requireSession: async () => actor };
    const service = new BookingConfirmationService(
      prisma as never,
      auth as never,
      scheduling as never,
    );
    const future = new Date();
    future.setUTCDate(future.getUTCDate() + 30);
    future.setUTCMinutes(0, 0, 0);

    try {
      await prisma.organization.create({
        data: { id: organizationId, name: "B6 integration clinic" },
      });
      await prisma.location.create({
        data: {
          id: locationId,
          organizationId,
          name: "B6 integration location",
        },
      });
      await prisma.user.create({
        data: {
          id: actorUserId,
          organizationId,
          name: actor.name,
          email: actor.email,
          role: "Receptionist",
        },
      });
      await prisma.provider.create({
        data: {
          id: providerId,
          organizationId,
          displayName: "B6 Provider",
          roleLabel: "Dentist",
        },
      });
      await prisma.service.create({
        data: {
          id: serviceId,
          organizationId,
          name: "B6 Service",
          category: "General",
          durationMinutes: 30,
          bufferMinutes: 10,
        },
      });
      await prisma.customer.create({
        data: {
          id: customerId,
          organizationId,
          fullName: "Existing B6 Client",
          phone: "9800000000",
          normalizedPhone: "9779800000000",
        },
      });

      const existingClient = { mode: "existing" as const, clientId: customerId };
      const dtoAt = (startsAt: Date) => ({
        draftId: randomUUID(),
        locationId,
        providerId,
        serviceId,
        startsAtIso: startsAt.toISOString(),
        priority: "Normal" as const,
        client: existingClient,
      });

      const sameKeyDto = dtoAt(future);
      const [sameKeyA, sameKeyB] = await Promise.all([
        service.confirm(sameKeyDto, `${prefix}-same-key-0001`, actor),
        service.confirm(sameKeyDto, `${prefix}-same-key-0001`, actor),
      ]);
      assert.equal(
        sameKeyA.appointment.id,
        sameKeyB.appointment.id,
        "concurrent replay must return the one committed appointment",
      );
      assert.equal(
        await prisma.bookingConfirmation.count({
          where: {
            organizationId,
            actorUserId,
            idempotencyKey: `${prefix}-same-key-0001`,
          },
        }),
        1,
      );

      const contestedStart = new Date(future.getTime() + 2 * 60 * 60_000);
      const contested = await Promise.allSettled([
        service.confirm(
          dtoAt(contestedStart),
          `${prefix}-same-slot-0001`,
          actor,
        ),
        service.confirm(
          dtoAt(contestedStart),
          `${prefix}-same-slot-0002`,
          actor,
        ),
      ]);
      // Staff bookings may overlap (doc 64): both save; the provider lock
      // serializes them, so the second one reports the first as an overlap.
      assert.equal(
        contested.filter((result) => result.status === "fulfilled").length,
        2,
      );
      const contestedResults = contested.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      assert.equal(
        contestedResults.filter((result) => result.check.flags.overlap).length,
        1,
        "exactly the later booking reports the overlap",
      );
      assert.equal(
        await prisma.appointment.count({
          where: { organizationId, startsAt: contestedStart },
        }),
        2,
      );

      const identityStart = new Date(future.getTime() + 4 * 60 * 60_000);
      const normalizedNewPhone = "9779800000011";
      const emptyCandidateVersion = createHash("sha256")
        .update(`np-v1:${normalizedNewPhone}:`)
        .digest("hex")
        .slice(0, 24);
      const newClientDto = (startsAt: Date) => ({
        ...dtoAt(startsAt),
        client: {
          mode: "new" as const,
          name: "Concurrent B6 Client",
          phone: "9800000011",
          priorVisitedClinic: false,
          duplicateCheckAcknowledged: true,
          skippedPossibleMatchClientIds: [],
          candidateSetVersion: emptyCandidateVersion,
        },
      });
      const identityResults = await Promise.allSettled([
        service.confirm(
          newClientDto(identityStart),
          `${prefix}-identity-0001`,
          actor,
        ),
        service.confirm(
          newClientDto(new Date(identityStart.getTime() + 60 * 60_000)),
          `${prefix}-identity-0002`,
          actor,
        ),
      ]);
      assert.equal(
        identityResults.filter((result) => result.status === "fulfilled").length,
        1,
      );
      const rejectedIdentity = identityResults.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );
      assert.equal(
        domainReason(rejectedIdentity?.reason),
        "IDENTITY_MATCH_CHANGED",
      );
      assert.equal(
        await prisma.customer.count({
          where: { organizationId, normalizedPhone: normalizedNewPhone },
        }),
        1,
      );

      const expiredStart = new Date(future.getTime() + 7 * 60 * 60_000);
      const expiredDraftId = randomUUID();
      const expiredCreatedAt = new Date(Date.now() - 2 * 60_000);
      const expiredHold = await prisma.bookingSlotHold.create({
        data: {
          draftId: expiredDraftId,
          idempotencyKey: `${prefix}-expired-hold`,
          requestHash: "integration-expired-hold",
          organizationId,
          locationId,
          providerId,
          serviceId,
          startsAt: expiredStart,
          endsAt: new Date(expiredStart.getTime() + 30 * 60_000),
          bufferMinutes: 10,
          expiresAt: new Date(Date.now() - 60_000),
          createdByUserId: actorUserId,
          createdAt: expiredCreatedAt,
        },
      });
      // Staff never need a hold (doc 64 §3): their own expired one is tidied up, never refused.
      const withExpiredHold = await service.confirm(
        {
          ...dtoAt(expiredStart),
          draftId: expiredDraftId,
          holdId: expiredHold.id,
        },
        `${prefix}-expired-confirm`,
        actor,
      );
      assert.deepEqual(withExpiredHold.hold, { id: expiredHold.id, status: "consumed" });
      assert.equal(
        await prisma.appointment.count({
          where: { organizationId, startsAt: expiredStart },
        }),
        1,
      );
      assert.ok((await prisma.bookingSlotHold.findUniqueOrThrow({ where: { id: expiredHold.id } })).consumedAt);

      // A custom visit reserves exactly its requested duration plus the buffer.
      // Exercise the database exclusion constraint, receipt, and hold consumption.
      const customStart = new Date(future.getTime() + 11 * 60 * 60_000);
      const customDto = { ...dtoAt(customStart), serviceId: undefined, customProcedureName: "Case review", durationMinutes: 45 };
      const customHold = await prisma.bookingSlotHold.create({
        data: {
          draftId: customDto.draftId,
          idempotencyKey: `${prefix}-custom-hold`,
          requestHash: "integration-custom-hold",
          organizationId,
          locationId,
          providerId,
          serviceId: null,
          customProcedureName: customDto.customProcedureName,
          startsAt: customStart,
          endsAt: new Date(customStart.getTime() + 45 * 60_000),
          bufferMinutes: 10,
          expiresAt: new Date(Date.now() + 180_000),
          createdByUserId: actorUserId,
        },
      });
      const heldCustomDto = { ...customDto, holdId: customHold.id };
      const customKey = `${prefix}-custom-confirm`;
      const custom = await service.confirm(heldCustomDto, customKey, actor);
      const storedCustom = await prisma.appointment.findUniqueOrThrow({
        where: { id: custom.appointment.id },
      });
      assert.equal(storedCustom.durationMinutes, 45);
      assert.equal(storedCustom.customProcedureName, "Case review");
      assert.equal(await prisma.appointmentService.count({ where: { appointmentId: storedCustom.id } }), 0);
      assert.equal(storedCustom.bufferMinutes, 10);
      assert.equal(storedCustom.endsAt.getTime(), customStart.getTime() + 45 * 60_000);
      const consumedCustomHold = await prisma.bookingSlotHold.findUniqueOrThrow({
        where: { id: customHold.id },
      });
      assert.ok(consumedCustomHold.consumedAt);
      const customReplay = await service.confirm(heldCustomDto, customKey, actor);
      assert.equal(customReplay.replayed, true);
      assert.equal(customReplay.appointment.id, custom.appointment.id);
      await assert.rejects(
        service.confirm({ ...heldCustomDto, durationMinutes: 60 }, customKey, actor),
        (error) => domainReason(error) === "IDEMPOTENCY_KEY_REUSED",
      );
      const cleanupOverlap = await service.confirm(
        { ...dtoAt(new Date(customStart.getTime() + 50 * 60_000)), durationMinutes: 15 },
        `${prefix}-custom-overlap`,
        actor,
      );
      assert.equal(cleanupOverlap.check.flags.cleanupOnly, true);
      const adjacent = await service.confirm(
        { ...dtoAt(new Date(customStart.getTime() + 55 * 60_000)), durationMinutes: 15 },
        `${prefix}-custom-adjacent`,
        actor,
      );
      assert.equal(adjacent.appointment.durationMinutes, 15);

      const rollbackPhone = "9779800000022";
      const rollbackVersion = createHash("sha256")
        .update(`np-v1:${rollbackPhone}:`)
        .digest("hex")
        .slice(0, 24);
      const failingPrisma = receiptFailingPrisma(prisma);
      const failingService = new BookingConfirmationService(
        failingPrisma as never,
        auth as never,
        scheduling as never,
      );
      const rollbackStart = new Date(future.getTime() + 9 * 60 * 60_000);
      await assert.rejects(
        failingService.confirm(
          {
            ...dtoAt(rollbackStart),
            client: {
              mode: "new",
              name: "Rolled Back B6 Client",
              phone: "9800000022",
              priorVisitedClinic: false,
              duplicateCheckAcknowledged: true,
              skippedPossibleMatchClientIds: [],
              candidateSetVersion: rollbackVersion,
            },
          },
          `${prefix}-rollback-0001`,
          actor,
        ),
        /forced receipt failure/,
      );
      assert.equal(
        await prisma.customer.count({
          where: { organizationId, normalizedPhone: rollbackPhone },
        }),
        0,
      );
      assert.equal(
        await prisma.appointment.count({
          where: { organizationId, startsAt: rollbackStart },
        }),
        0,
      );
    } finally {
      await prisma.bookingConfirmation.deleteMany({ where: { organizationId } });
      await prisma.bookingSlotHold.deleteMany({ where: { organizationId } });
      await prisma.appointment.deleteMany({ where: { organizationId } });
      await prisma.customer.deleteMany({ where: { organizationId } });
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.$disconnect();
    }
  },
);

function domainReason(error: unknown) {
  if (!(error instanceof HttpException)) return undefined;
  const response = error.getResponse();
  if (!response || typeof response !== "object" || !("code" in response)) {
    return undefined;
  }
  return typeof response.code === "string" ? response.code : undefined;
}

function receiptFailingPrisma(prisma: PrismaClient) {
  return {
    bookingConfirmation: prisma.bookingConfirmation,
    $transaction: (
      operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options: {
        isolationLevel: Prisma.TransactionIsolationLevel;
        maxWait?: number;
        timeout?: number;
      },
    ) =>
      prisma.$transaction(
        (tx) => {
          const wrapped = new Proxy(tx, {
            get(target, property, receiver) {
              if (property !== "bookingConfirmation") {
                return Reflect.get(target, property, receiver);
              }
              return new Proxy(target.bookingConfirmation, {
                get(delegate, delegateProperty, delegateReceiver) {
                  if (delegateProperty === "create") {
                    return async () => {
                      throw new Error("forced receipt failure");
                    };
                  }
                  return Reflect.get(
                    delegate,
                    delegateProperty,
                    delegateReceiver,
                  );
                },
              });
            },
          });
          return operation(wrapped as Prisma.TransactionClient);
        },
        options,
      ),
  };
}
