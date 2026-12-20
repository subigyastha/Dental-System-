import assert from "node:assert/strict";
import test from "node:test";

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";

import { OVERLAP_STATUSES, PAST_OVERLAP_STATUSES } from "../scheduling/booking-time";
import { evaluateStaffBooking } from "../scheduling/staff-booking-check";
import type { LogPastAppointmentDto } from "./dto/log-past-appointment.dto";
import { PastAppointmentService } from "./past-appointment.service";

const now = new Date("2026-12-10T06:00:00.000Z");
const hoursAgo = (hours: number) =>
  new Date(now.getTime() - hours * 60 * 60_000).toISOString();

const actor = {
  id: "user-a",
  organizationId: "organization-a",
  role: "Receptionist",
  effectiveRoles: ["Receptionist"],
  name: "Reception",
  email: "reception@example.test",
};
const key = "past-log-key-0001";

function baseDto(overrides: Partial<LogPastAppointmentDto> = {}): LogPastAppointmentDto {
  return {
    clientId: "client-a",
    locationId: "location-a",
    providerId: "provider-a",
    serviceId: "service-a",
    durationMinutes: 30,
    startsAtIso: hoursAgo(3),
    outcome: "Completed",
    ...overrides,
  } as LogPastAppointmentDto;
}

type Row = { startsAt: Date; endsAt: Date; bufferMinutes: number };

function fixture(options?: {
  session?: Record<string, unknown>;
  appointments?: Array<Row & { status?: string }>;
  holds?: Row[];
  locationOrganization?: string;
  clientOrganization?: string;
}) {
  const events: string[] = [];
  const appointmentWrites: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  const workflow: Record<string, unknown>[] = [];
  const appointmentQueries: unknown[] = [];
  const receipts = new Map<string, { requestHash: string; response: unknown }>();
  let created = 0;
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
      return [{ now }];
    },
    bookingConfirmation: {
      findUnique: async ({ where }: { where: { organizationId_actorUserId_idempotencyKey: { idempotencyKey: string } } }) =>
        receipts.get(where.organizationId_actorUserId_idempotencyKey.idempotencyKey) ?? null,
      create: async ({ data }: { data: { idempotencyKey: string; requestHash: string; response: unknown } }) => {
        events.push("receipt-create");
        receipts.set(data.idempotencyKey, data);
        return {};
      },
    },
    location: {
      findFirst: async ({ where }: { where: { organizationId: string } }) =>
        where.organizationId === (options?.locationOrganization ?? "organization-a")
          ? { id: "location-a" }
          : null,
    },
    customer: {
      findFirst: async ({ where }: { where: { organizationId: string } }) =>
        where.organizationId === (options?.clientOrganization ?? "organization-a")
          ? { id: "client-a", fullName: "Asha Rai", patientCode: "CL-000001" }
          : null,
    },
    service: {
      findFirst: async () => ({ id: "service-a" }),
    },
    appointment: {
      findMany: async (query: unknown) => {
        events.push("overlap-check");
        appointmentQueries.push(query);
        return options?.appointments ?? [];
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        events.push("appointment-create");
        appointmentWrites.push(data);
        created += 1;
        return { id: `appointment-${created}` };
      },
    },
    bookingSlotHold: { findMany: async () => options?.holds ?? [] },
    workflowEvent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        workflow.push(data);
        return {};
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        events.push("audit");
        audits.push(data);
        return {};
      },
    },
  };
  const prisma = {
    bookingConfirmation: { findUnique: tx.bookingConfirmation.findUnique },
    $transaction: async (operation: (transaction: typeof tx) => Promise<unknown>) =>
      operation(tx),
  };
  const checkCalls: Array<Record<string, unknown>> = [];
  // Real overlap evaluation over the fixture's rows (doc 64 §5.9).
  const scheduling = {
    checkStaffBooking: async (params: {
      startsAt: Date; endsAt: Date; dateKey: string; providerId: string;
      locationId?: string; clientId?: string; countCompleted?: boolean; now?: Date;
    }) => {
      events.push("overlap-check");
      checkCalls.push(params);
      const statuses: string[] = params.countCompleted ? PAST_OVERLAP_STATUSES : OVERLAP_STATUSES;
      return evaluateStaffBooking({
        ...params,
        bufferMinutes: 0,
        now: params.now ?? now,
        context: { providerName: "Dr. A", availability: [], recurringBlocks: [], blockedTimes: [] },
        visits: (options?.appointments ?? [])
          .map((row, index) => ({
            id: `existing-${index}`,
            status: (row.status ?? "Scheduled") as never,
            locationId: "location-a",
            customerId: "client-b",
            customer: { fullName: "Other", patientCode: `M${index}` },
            ...row,
          }))
          .filter((row) => statuses.includes(row.status)) as never,
        clientVisitsElsewhere: [],
        foreignHolds: [],
        canSeeLocation: () => true,
      });
    },
    invalidateAppointmentPlanning: () => events.push("cache-invalidate"),
  };
  return {
    events,
    appointmentWrites,
    audits,
    workflow,
    appointmentQueries,
    checkCalls,
    service: new PastAppointmentService(
      prisma as never,
      { requireSession: async () => options?.session ?? actor } as never,
      scheduling as never,
    ),
  };
}

for (const [outcome, reason] of [
  ["Completed", undefined],
  ["Cancelled", "Client phoned to cancel"],
  ["NoShow", "Did not arrive"],
] as const) {
  test(`logs a past ${outcome} appointment with its final status and an after-the-fact audit`, async () => {
    const { service, events, appointmentWrites, audits, workflow } = fixture();
    const result = await service.log(baseDto({ outcome, reason }), key, actor as never);

    assert.equal(result.replayed, false);
    assert.equal(result.appointment.status, outcome);
    assert.equal(result.appointment.loggedAfterTheFact, true);
    assert.equal(result.appointment.loggedByUserId, "user-a");
    assert.equal(result.appointment.loggedAtIso, now.toISOString());
    assert.equal(appointmentWrites[0]?.status, outcome);
    assert.equal(appointmentWrites[0]?.cancellationReason, outcome === "Cancelled" ? reason : null);
    assert.equal(appointmentWrites[0]?.communicationState, outcome === "NoShow" ? "Needs call" : "Unconfirmed");
    assert.equal(audits[0]?.action, "logged_after_the_fact");
    assert.equal((audits[0]?.newValue as { loggedAfterTheFact: boolean }).loggedAfterTheFact, true);
    assert.equal(audits[0]?.actorId, "user-a");
    assert.equal(workflow[0]?.toStatus, outcome);
    // Lock first, then (for occupying outcomes) the overlap check, then writes.
    assert.ok(events.indexOf("provider-lock") < events.indexOf("appointment-create"));
    assert.equal(events.includes("overlap-check"), outcome !== "Cancelled");
    assert.ok(events.includes("receipt-create"));
    assert.ok(events.includes("cache-invalidate"));
  });
}

test("cancelled and no-show logs require a reason", async () => {
  for (const outcome of ["Cancelled", "NoShow"] as const) {
    const { service, events } = fixture();
    await assert.rejects(
      service.log(baseDto({ outcome, reason: "   " }), key, actor as never),
      BadRequestException,
    );
    assert.equal(events.length, 0);
  }
});

test("missing duration, two procedures and unknown outcomes are rejected", async () => {
  const { service } = fixture();
  await assert.rejects(
    service.log(baseDto({ durationMinutes: undefined as never }), key, actor as never),
    BadRequestException,
  );
  await assert.rejects(
    service.log(baseDto({ customProcedureName: "Scaling" }), key, actor as never),
    BadRequestException,
  );
  await assert.rejects(
    service.log(baseDto({ outcome: "Scheduled" as never }), key, actor as never),
    BadRequestException,
  );
});

test("a future start time is refused so normal booking stays the only path", async () => {
  const { service, appointmentWrites } = fixture();
  await assert.rejects(
    service.log(baseDto({ startsAtIso: hoursAgo(-1) }), key, actor as never),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code: string }).code === "PAST_TIME_REQUIRED",
  );
  assert.equal(appointmentWrites.length, 0);
});

test("a start beyond the past limit is refused", async () => {
  const { service, appointmentWrites } = fixture();
  await assert.rejects(
    service.log(baseDto({ startsAtIso: hoursAgo(31 * 24) }), key, actor as never),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code: string }).code === "PAST_LIMIT_EXCEEDED",
  );
  assert.equal(appointmentWrites.length, 0);
});

test("an overlapping completed visit is saved and reported, not refused (owner Q5)", async () => {
  const start = new Date(hoursAgo(3));
  const { service, appointmentWrites, checkCalls, audits } = fixture({
    appointments: [
      {
        startsAt: new Date(start.getTime() - 10 * 60_000),
        endsAt: new Date(start.getTime() + 20 * 60_000),
        bufferMinutes: 10,
        status: "Completed",
      },
    ],
  });
  const result = await service.log(baseDto(), key, actor as never);
  assert.equal(appointmentWrites.length, 1);
  assert.equal(checkCalls[0].countCompleted, true);
  assert.equal(result.check?.result, "overlap");
  assert.equal(result.check?.overlaps[0].overlapMinutes, 20);
  assert.ok(audits.some((entry) => String(entry.description).includes("booked with overlap")));
});

test("a buffer reaching into the logged visit is a cleanup-only overlap", async () => {
  const start = new Date(hoursAgo(3));
  const { service } = fixture({
    appointments: [
      {
        startsAt: new Date(start.getTime() - 35 * 60_000),
        endsAt: new Date(start.getTime() - 5 * 60_000),
        bufferMinutes: 10,
        status: "Completed",
      },
    ],
  });
  const result = await service.log(baseDto(), key, actor as never);
  // The fixture doctor has no hours that day, so "outside hours" outranks it.
  assert.equal(result.check?.flags.cleanupOnly, true);
  assert.equal(result.check?.overlaps[0].cleanupOnly, true);
});

test("a back-to-back visit without buffer overlap is not an overlap", async () => {
  const start = new Date(hoursAgo(3));
  const { service } = fixture({
    appointments: [
      {
        startsAt: new Date(start.getTime() - 30 * 60_000),
        endsAt: start,
        bufferMinutes: 0,
      },
    ],
  });
  const result = await service.log(baseDto(), key, actor as never);
  assert.equal(result.appointment.status, "Completed");
  assert.deepEqual(result.check?.overlaps, []);
});

test("cancelled and no-show visits never count as overlaps", async () => {
  const start = new Date(hoursAgo(3));
  const { service } = fixture({
    appointments: [
      { startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), bufferMinutes: 0, status: "Cancelled" },
      { startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), bufferMinutes: 0, status: "NoShow" },
    ],
  });
  const result = await service.log(baseDto(), key, actor as never);
  assert.deepEqual(result.check?.overlaps, []);
});

test("a past log can send an end time instead of a length", async () => {
  const start = new Date(hoursAgo(3));
  const { service, appointmentWrites } = fixture();
  const result = await service.log(
    baseDto({ durationMinutes: undefined, endsAtIso: new Date(start.getTime() + 25 * 60_000).toISOString() }),
    key,
    actor as never,
  );
  assert.equal(result.appointment.durationMinutes, 25);
  assert.equal(appointmentWrites[0].durationMinutes, 25);
});

test("the same request id replays the same appointment without a second write", async () => {
  const { service, appointmentWrites } = fixture();
  const first = await service.log(baseDto({ notes: "Walk-in" }), key, actor as never);
  const second = await service.log(baseDto({ notes: "Walk-in" }), key, actor as never);
  assert.equal(second.replayed, true);
  assert.equal(second.appointment.id, first.appointment.id);
  assert.equal(second.logId, first.logId);
  assert.equal(appointmentWrites.length, 1);
});

test("a reused request id with different details is a conflict", async () => {
  const { service, appointmentWrites } = fixture();
  await service.log(baseDto(), key, actor as never);
  await assert.rejects(
    service.log(baseDto({ durationMinutes: 45 }), key, actor as never),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code: string }).code === "IDEMPOTENCY_KEY_REUSED",
  );
  assert.equal(appointmentWrites.length, 1);
});

test("another clinic's location or client is refused", async () => {
  const otherLocation = fixture({ locationOrganization: "organization-b" });
  await assert.rejects(
    otherLocation.service.log(baseDto(), key, actor as never),
    ForbiddenException,
  );
  assert.equal(otherLocation.appointmentWrites.length, 0);

  const otherClient = fixture({ clientOrganization: "organization-b" });
  await assert.rejects(
    otherClient.service.log(baseDto(), key, actor as never),
    (error: unknown) =>
      error instanceof ConflictException &&
      (error.getResponse() as { code: string }).code === "CLIENT_UNAVAILABLE",
  );
  assert.equal(otherClient.appointmentWrites.length, 0);
});

test("staff scoped to another location, or a Provider logging for someone else, are refused", async () => {
  const otherLocationStaff = fixture({
    session: {
      ...actor,
      effectiveRoleScopes: [{ role: "Receptionist", locationId: "location-b" }],
    },
  });
  await assert.rejects(
    otherLocationStaff.service.log(baseDto(), key, actor as never),
    ForbiddenException,
  );
  assert.equal(otherLocationStaff.events.length, 0);

  const provider = fixture({
    session: {
      ...actor,
      role: "Provider",
      effectiveRoles: ["Provider"],
      providerId: "provider-b",
    },
  });
  await assert.rejects(
    provider.service.log(baseDto(), key, actor as never),
    ForbiddenException,
  );
  assert.equal(provider.events.length, 0);
});
