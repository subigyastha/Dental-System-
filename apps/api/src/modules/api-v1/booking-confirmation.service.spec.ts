import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from "@nestjs/common";

import { BookingConfirmationService } from "./booking-confirmation.service";

const startsAtIso = "2030-01-01T03:15:00.000Z";
const dto = {
  draftId: "00000000-0000-4000-8000-000000000001",
  locationId: "location-a",
  providerId: "provider-a",
  serviceId: "service-a",
  startsAtIso,
  priority: "Normal" as const,
  notes: "Review",
  client: { mode: "existing" as const, clientId: "client-a" },
};
const actor = {
  id: "user-a",
  organizationId: "organization-a",
  role: "Receptionist",
  effectiveRoles: ["Receptionist"],
  name: "Reception",
  email: "reception@example.test",
};

function fixture(options?: {
  replay?: { requestHash: string; response: Record<string, unknown> } | null;
  hold?: Record<string, unknown>;
  session?: typeof actor & { providerId?: string };
  check?: Record<string, unknown>;
  holdConsumed?: number;
}) {
  const events: string[] = [];
  const appointmentWrites: Record<string, unknown>[] = [];
  const auditWrites: Array<{ description?: string; newValue?: Record<string, unknown> }> = [];
  const checkCalls: Array<Record<string, unknown>> = [];
  const now = new Date("2029-12-01T00:00:00.000Z");
  const tx = {
    $executeRaw: async () => {
      events.push("idempotency-lock");
      return 1;
    },
    $queryRaw: async (query: { strings?: string[] }) => {
      const sql = query.strings?.join("") ?? "";
      if (sql.includes('FROM "Provider"')) {
        events.push("provider-lock");
        return [{ id: "provider-a" }];
      }
      if (sql.includes('FROM "BookingSlotHold"')) {
        events.push("hold-lock");
        return options?.hold ? [options.hold] : [];
      }
      return [{ now }];
    },
    bookingConfirmation: {
      findUnique: async () => null,
      create: async () => {
        events.push("receipt-create");
        return {};
      },
    },
    location: {
      findFirst: async () => ({ id: "location-a" }),
    },
    bookingSlotHold: {
      findMany: async () => [],
      updateMany: async () => {
        events.push("hold-consume");
        return { count: options?.holdConsumed ?? 1 };
      },
    },
    customer: {
      findFirst: async () => ({
        id: "client-a",
        fullName: "Asha Rai",
        patientCode: "CL-000001",
        phone: "9800000000",
        phones: [{ normalizedValue: "9779800000000" }],
      }),
      findMany: async () => [],
      create: async () => ({
        id: "client-new",
        fullName: "Nima Sherpa",
        patientCode: "CL-000002",
      }),
    },
    clientCodeSequence: {
      upsert: async () => ({ nextValue: 3 }),
    },
    clientPhone: { create: async () => ({ id: "phone-new" }) },
    clientIdentityReview: {
      create: async () => ({ id: "review-new" }),
    },
    appointment: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        events.push("appointment-create");
        appointmentWrites.push(data);
        return { id: "appointment-a" };
      },
    },
    workflowEvent: { create: async () => ({}) },
    auditLog: {
      create: async ({ data }: { data: { description?: string; newValue?: Record<string, unknown> } }) => {
        auditWrites.push(data);
        return {};
      },
    },
  };
  const prisma = {
    bookingConfirmation: {
      findUnique: async () => options?.replay ?? null,
    },
    $transaction: async (
      operation: (transaction: typeof tx) => Promise<unknown>,
    ) => operation(tx),
  };
  const scheduling = {
    getServiceTiming: async () => {
      events.push("service-preset");
      return { durationMinutes: 30, serviceBufferMinutes: 10 };
    },
    checkStaffBooking: async (params: { startsAt: Date; endsAt: Date }) => {
      events.push("schedule-recheck");
      checkCalls.push(params as unknown as Record<string, unknown>);
      return {
        result: "free",
        interval: {
          startsAtIso: params.startsAt.toISOString(),
          endsAtIso: params.endsAt.toISOString(),
          durationMinutes: (params.endsAt.getTime() - params.startsAt.getTime()) / 60_000,
          bufferMinutes: 10,
        },
        flags: { overlap: false, cleanupOnly: false, outsideHours: false, pastTime: false, possibleDuplicate: false },
        overlaps: [],
        warnings: [],
        checkedAtIso: params.startsAt.toISOString(),
        ...options?.check,
      };
    },
    invalidateAppointmentPlanning: () => {
      events.push("cache-invalidate");
    },
  };
  return {
    events,
    appointmentWrites,
    auditWrites,
    checkCalls,
    service: new BookingConfirmationService(
      prisma as never,
      { requireSession: async () => options?.session ?? actor } as never,
      scheduling as never,
    ),
  };
}

test("confirmation creates appointment and receipt in one transaction", async () => {
  const { events, service } = fixture();
  const result = await service.confirm(
    dto,
    "1234567890abcdef",
    actor,
  );

  assert.equal(result.appointment.id, "appointment-a");
  assert.equal(result.client.id, "client-a");
  assert.equal(result.replayed, false);
  assert.ok(
    events.indexOf("idempotency-lock") <
      events.indexOf("provider-lock"),
  );
  assert.ok(
    events.indexOf("schedule-recheck") <
      events.indexOf("appointment-create"),
  );
  assert.ok(
    events.indexOf("appointment-create") <
      events.indexOf("receipt-create"),
  );
  assert.ok(
    events.indexOf("receipt-create") <
      events.indexOf("cache-invalidate"),
  );
});

test("completed confirmation replay returns the stored result without a transaction", async () => {
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        draftId: dto.draftId,
        locationId: dto.locationId,
        providerId: dto.providerId,
        serviceId: dto.serviceId,
        startsAtIso: new Date(dto.startsAtIso).toISOString(),
        priority: dto.priority,
        notes: dto.notes,
        client: {
          mode: "existing",
          clientId: dto.client.clientId,
        },
      }),
    )
    .digest("hex");
  const { events, service } = fixture({
    replay: {
      requestHash,
      response: {
        confirmationId: "confirmation-a",
        appointment: { id: "appointment-a" },
        client: { id: "client-a" },
        hold: null,
        replayed: false,
      },
    },
  });

  const result = await service.confirm(
    dto,
    "1234567890abcdef",
    actor,
  );
  assert.equal(result.replayed, true);
  assert.equal(result.confirmationId, "confirmation-a");
  assert.deepEqual(events, []);
  await assert.rejects(service.confirm({ ...dto, durationMinutes: 15 }, "1234567890abcdef", actor), ConflictException);
});

test("same-key confirmation replay returns its receipt after the consumed hold expires", async () => {
  const retryDto = { ...dto, holdId: "hold-a" };
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        draftId: retryDto.draftId,
        locationId: retryDto.locationId,
        providerId: retryDto.providerId,
        serviceId: retryDto.serviceId,
        startsAtIso: new Date(retryDto.startsAtIso).toISOString(),
        priority: retryDto.priority,
        notes: retryDto.notes,
        client: {
          mode: "existing",
          clientId: retryDto.client.clientId,
          phone: undefined,
        },
      }),
    )
    .digest("hex");
  const { events, service } = fixture({
    replay: {
      requestHash,
      response: {
        confirmationId: "confirmation-after-timeout",
        appointment: { id: "appointment-after-timeout" },
        client: { id: "client-a" },
        hold: { id: "hold-a", status: "consumed" },
        replayed: false,
      },
    },
    // The original hold has expired since the confirmation committed. Replay
    // must return the receipt before attempting to validate this current row.
    hold: {
      id: "hold-a",
      draftId: retryDto.draftId,
      organizationId: actor.organizationId,
      createdByUserId: actor.id,
      locationId: retryDto.locationId,
      providerId: retryDto.providerId,
      serviceId: retryDto.serviceId,
      startsAt: new Date(retryDto.startsAtIso),
      endsAt: new Date(Date.parse(retryDto.startsAtIso) + 30 * 60_000),
      bufferMinutes: 10,
      expiresAt: new Date("2029-11-30T23:59:59.000Z"),
      releasedAt: null,
      consumedAt: new Date("2029-11-30T23:58:00.000Z"),
    },
  });

  const result = await service.confirm(
    retryDto,
    "1234567890abcdef",
    actor,
  );

  assert.equal(result.replayed, true);
  assert.equal(result.confirmationId, "confirmation-after-timeout");
  assert.equal(result.appointment.id, "appointment-after-timeout");
  assert.equal(result.hold?.status, "consumed");
  assert.deepEqual(events, []);
});

test("reusing a confirmation key for changed content is rejected", async () => {
  const { service } = fixture({
    replay: {
      requestHash: "different",
      response: {},
    },
  });
  await assert.rejects(
    service.confirm(dto, "1234567890abcdef", actor),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code?: string }).code ===
        "IDEMPOTENCY_KEY_REUSED",
  );
});

test("staff confirmation needs no hold; an older client's own hold is marked used", async () => {
  const { events, service } = fixture();
  const result = await service.confirm(
    { ...dto, holdId: "hold-a" },
    "1234567890abcdef",
    actor,
  );

  assert.equal(result.hold?.status, "consumed");
  assert.equal(events.includes("hold-lock"), false);
  assert.ok(events.indexOf("provider-lock") < events.indexOf("schedule-recheck"));
  assert.ok(events.indexOf("schedule-recheck") < events.indexOf("appointment-create"));
});

test("an expired or foreign hold never blocks a staff booking", async () => {
  const { events, service } = fixture({ holdConsumed: 0 });
  const result = await service.confirm(
    { ...dto, holdId: "hold-expired" },
    "1234567890abcdef",
    actor,
  );
  assert.equal(result.hold, null);
  assert.ok(events.includes("appointment-create"));
  assert.ok(events.includes("receipt-create"));
});

test("an overlapping booking is saved and its overlap is returned and audited", async () => {
  const overlap = {
    appointmentId: "appointment-m33",
    clientLabel: "M33",
    clientName: "Maya",
    startsAtIso: "2030-01-01T03:00:00.000Z",
    endsAtIso: "2030-01-01T03:30:00.000Z",
    cleanupEndsAtIso: "2030-01-01T03:40:00.000Z",
    overlapMinutes: 15,
    cleanupOnly: false,
    sameStart: false,
    sameClient: false,
    status: "Scheduled",
    otherLocation: false,
  };
  const { events, service, auditWrites } = fixture({
    check: {
      result: "overlap",
      flags: { overlap: true, cleanupOnly: false, outsideHours: false, pastTime: false, possibleDuplicate: false },
      overlaps: [overlap],
    },
  });
  const result = await service.confirm(dto, "1234567890abcdef", actor);
  assert.ok(events.includes("appointment-create"));
  assert.equal(result.check.result, "overlap");
  assert.deepEqual(result.check.overlaps, [overlap]);
  const created = auditWrites.find((entry) => entry.description?.includes("overlap"));
  assert.equal(created?.description, "Booked with overlap");
  assert.deepEqual(
    (created?.newValue?.bookingFlags as { overlapWith: string[] }).overlapWith,
    ["appointment-m33"],
  );
});

test("an outside-hours booking is saved and flagged", async () => {
  const { service, auditWrites } = fixture({
    check: {
      result: "outside_hours",
      flags: { overlap: false, cleanupOnly: false, outsideHours: true, pastTime: false, possibleDuplicate: false },
      warnings: [{ code: "OUTSIDE_HOURS", message: "After Dr. A's hours (17:00)" }],
    },
  });
  const result = await service.confirm(dto, "1234567890abcdef", actor);
  assert.equal(result.check.flags.outsideHours, true);
  assert.ok(auditWrites.some((entry) => entry.description === "Booked outside hours"));
});

test("start and end set the length in 5-minute steps", async () => {
  const { service, appointmentWrites } = fixture();
  const result = await service.confirm(
    { ...dto, endsAtIso: "2030-01-01T03:40:00.000Z" },
    "1234567890abcdef",
    actor,
  );
  assert.equal(result.appointment.durationMinutes, 25);
  assert.equal(result.appointment.endsAtIso, "2030-01-01T03:40:00.000Z");
  assert.equal(appointmentWrites[0].durationMinutes, 25);
});

test("data errors are still refused: bad end, off-grid start, mismatched length", async () => {
  for (const change of [
    { endsAtIso: "2030-01-01T03:15:00.000Z" },
    { endsAtIso: "2030-01-01T03:10:00.000Z" },
    { startsAtIso: "2030-01-01T03:17:00.000Z", endsAtIso: "2030-01-01T03:47:00.000Z" },
    { endsAtIso: "2030-01-01T03:45:00.000Z", durationMinutes: 20 },
    { endsAtIso: "2030-01-02T03:15:00.000Z", durationMinutes: undefined },
  ]) {
    const { service, events } = fixture();
    await assert.rejects(
      service.confirm({ ...dto, ...change }, "1234567890abcdef", actor),
      (error: unknown) =>
        error instanceof BadRequestException &&
        (error.getResponse() as { code?: string }).code === "INVALID_TIME",
    );
    assert.equal(events.includes("appointment-create"), false);
  }
});

test("a start in the past is refused with PAST_TIME (use the past-booking flow)", async () => {
  const { service, events } = fixture();
  await assert.rejects(
    service.confirm(
      { ...dto, startsAtIso: "2029-11-30T03:15:00.000Z" },
      "1234567890abcdef",
      actor,
    ),
    (error: unknown) =>
      error instanceof UnprocessableEntityException &&
      (error.getResponse() as { code?: string }).code === "PAST_TIME",
  );
  assert.equal(events.includes("appointment-create"), false);
});

test("a replay returns the overlap info as saved", async () => {
  const savedCheck = { result: "overlap", overlaps: [{ appointmentId: "appointment-m33" }] };
  const first = fixture();
  await first.service.confirm(dto, "1234567890abcdef", actor);
  const { service, events } = fixture({
    replay: {
      requestHash: (first.service as unknown as { requestHash(input: unknown): string }).requestHash(dto),
      response: {
        confirmationId: "confirmation-a",
        appointment: { id: "appointment-a" },
        client: { id: "client-a" },
        hold: null,
        check: savedCheck,
        replayed: false,
      },
    },
  });
  const result = await service.confirm(dto, "1234567890abcdef", actor);
  assert.equal(result.replayed, true);
  assert.deepEqual(result.check, savedCheck);
  assert.deepEqual(events, []);
});

test("Provider actors cannot confirm another Provider's booking", async () => {
  const providerActor = {
    ...actor,
    role: "Provider",
    effectiveRoles: ["Provider"],
    providerId: "provider-own",
  };
  const { service } = fixture({ session: providerActor });
  await assert.rejects(
    service.confirm(dto, "1234567890abcdef", providerActor),
    ForbiddenException,
  );
});

test("Receptionist can create a Client and appointment atomically", async () => {
  const { service } = fixture();
  const result = await service.confirm(
    {
      ...dto,
      client: {
        mode: "new",
        name: "Nima Sherpa",
        phone: "9800000001",
        priorVisitedClinic: true,
        duplicateCheckAcknowledged: true,
        skippedPossibleMatchClientIds: [],
        candidateSetVersion: "d425f6e64e5e6a21d8be1d5c",
      },
    },
    "1234567890abcdef",
    actor,
  );

  assert.equal(result.client.id, "client-new");
  assert.equal(result.client.created, true);
  assert.equal(result.client.identityReviewCreated, true);
  assert.equal(result.appointment.id, "appointment-a");
});

test("Provider can create a new Client while booking their own appointment", async () => {
  const providerActor = {
    ...actor,
    role: "Provider",
    effectiveRoles: ["Provider"],
    providerId: "provider-a",
  };
  const { service } = fixture({ session: providerActor });
  const result = await service.confirm(
    {
      ...dto,
      client: {
        mode: "new",
        name: "Nima Sherpa",
        phone: "9800000001",
        priorVisitedClinic: false,
        duplicateCheckAcknowledged: true,
        skippedPossibleMatchClientIds: [],
        candidateSetVersion: "d425f6e64e5e6a21d8be1d5c",
      },
    },
    "1234567890abcdef",
    providerActor,
  );
  assert.equal(result.client.id, "client-new");
  assert.equal(result.client.created, true);
  assert.equal(result.appointment.id, "appointment-a");
});

test("Provider can append a new caller phone to an existing Client while booking", async () => {
  const providerActor = {
    ...actor,
    role: "Provider",
    effectiveRoles: ["Provider"],
    providerId: "provider-a",
  };
  const { service } = fixture({ session: providerActor });
  const result = await service.confirm(
    {
      ...dto,
      client: {
        mode: "existing",
        clientId: "client-a",
        phone: "9800000099",
      },
    },
    "1234567890abcdef",
    providerActor,
  );

  assert.equal(result.client.created, false);
  assert.equal(result.client.phoneAppended, true);
  assert.equal(result.appointment.id, "appointment-a");
});

test("new Client confirmation requires a reviewed candidate-set version", async () => {
  const { service } = fixture();
  await assert.rejects(
    service.confirm(
      {
        ...dto,
        client: {
          mode: "new",
          name: "Nima Sherpa",
          phone: "9800000001",
          priorVisitedClinic: false,
          duplicateCheckAcknowledged: true,
          skippedPossibleMatchClientIds: [],
        },
      },
      "1234567890abcdef",
      actor,
    ),
    BadRequestException,
  );
});


test("confirmation persists the requested custom duration", async () => {
  const { service } = fixture();
  const result = await service.confirm({ ...dto, durationMinutes: 15 }, "custom-duration-key", actor);
  assert.equal(result.appointment.durationMinutes, 15);
});

test("a custom procedure creates a named visit without a catalog service", async () => {
  const { service, appointmentWrites } = fixture();
  await service.confirm({ ...dto, serviceId: undefined, customProcedureName: "  Case review  ", durationMinutes: 45 }, "custom-procedure-key", actor);
  assert.equal(appointmentWrites[0].customProcedureName, "Case review");
  assert.equal(appointmentWrites[0].durationMinutes, 45);
  assert.equal(appointmentWrites[0].services, undefined);
});

test("confirmation rejects ambiguous procedures and custom visits without a valid block duration before writing", async () => {
  for (const change of [
    { customProcedureName: "Review", durationMinutes: 30 },
    { serviceId: undefined },
    { serviceId: undefined, customProcedureName: "Review" },
    { serviceId: undefined, customProcedureName: "Review", durationMinutes: 22 },
  ]) {
    const { service, events } = fixture();
    await assert.rejects(service.confirm({ ...dto, ...change }, "invalid-custom-procedure", actor), BadRequestException);
    assert.equal(events.includes("appointment-create"), false);
  }
});
