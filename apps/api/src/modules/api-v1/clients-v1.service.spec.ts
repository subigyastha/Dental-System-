import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException } from "@nestjs/common";

import { buildClientCandidateSetVersion } from "../customers/client-match-version";
import { normalizeClientPhone } from "../customers/client-phone-normalization";
import { ClientsV1Service, visitTimelineDetail, visitTimelineTitle } from "./clients-v1.service";

const actor = {
  id: "staff-a",
  organizationId: "clinic-a",
  name: "Clinic A Receptionist",
  email: "staff-a@example.test",
  role: "Receptionist",
  effectiveRoles: ["Receptionist"],
};

const clientRow = {
  id: "client-a",
  organizationId: "clinic-a",
  fullName: "Asha Rai",
  patientCode: "CL-000001",
  phone: "+977 9800000000",
  email: "asha@example.test",
  gender: null,
  dateOfBirth: null,
  address: null,
  emergencyContactName: null,
  emergencyContactPhone: null,
  allergies: null,
  medicalNotes: null,
  riskLabel: "Routine",
  lastVisitAt: null,
  archivedAt: null,
  mergedIntoCustomerId: null,
  createdAt: new Date("2030-01-01T00:00:00.000Z"),
  updatedAt: new Date("2030-01-01T00:00:00.000Z"),
};

function emptyCandidateVersion(phone: string) {
  return buildClientCandidateSetVersion(normalizeClientPhone(phone), []);
}

test("v1 Client directory scopes and excludes archived or merged Client records", async () => {
  const observed: unknown[] = [];
  const service = new ClientsV1Service(
    {
      customer: {
        findMany: async (query: unknown) => {
          observed.push(query);
          return [clientRow];
        },
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.list({ limit: 25, query: "Asha" }, actor);
  assert.equal(result.items[0]?.clientCode, "CL-000001");
  const query = observed[0] as { where: Record<string, unknown>; take: number };
  assert.equal(query.where.organizationId, "clinic-a");
  assert.equal(query.where.archivedAt, null);
  assert.equal(query.where.mergedIntoCustomerId, null);
  assert.equal(query.take, 26);
});

test("v1 Client directory normalizes an HTTP query-string limit", async () => {
  let observedTake: unknown;
  const service = new ClientsV1Service(
    {
      customer: {
        findMany: async ({ take }: { take: unknown }) => {
          observedTake = take;
          return [];
        },
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.list({ limit: "25" as never }, actor);

  assert.equal(observedTake, 26);
  assert.equal(result.page.limit, 25);
});

test("due Client directory includes scheduled tasks only, never unscheduled completed visits", async () => {
  let observed: unknown;
  const service = new ClientsV1Service({ customer: { findMany: async (args: { where: unknown }) => { observed = args.where; return []; } } } as never, { requireSession: async () => actor } as never);
  await service.list({ limit: 25, followUp: "due", query: "Asha" });
  const where = observed as { AND: Array<{ followUpTasks: { some: { organizationId: string } } }> };
  assert.equal(where.AND.length, 1); assert.equal(where.AND[0].followUpTasks.some.organizationId, actor.organizationId);
  assert.doesNotMatch(JSON.stringify(where.AND), /appointments|Recall/);
});

test("Client profile exposes every outstanding task and explicit historical review without read writes", async () => {
  const queries: Array<Record<string, unknown>> = [];
  let communicationQuery: Record<string, unknown> | undefined;
  const completedVisit = { id: "visit-a", startsAt: new Date("2026-08-31T04:00:00Z"), locationId: "location-a", providerId: "provider-a" };
  const openTasks = Array.from({ length: 16 }, (_, index) => ({
    id: "task-" + index, dueAt: new Date("2026-10-01T00:00:00Z"), status: "Open", type: "TreatmentContinuation",
    summary: "Case follow-up", nextAction: "Call the client", ownerId: "provider-a", appointment: completedVisit,
  }));
  const service = new ClientsV1Service({
    customer: { findFirst: async () => ({ ...clientRow, primaryMerges: [], mergedIntoCustomer: null }) },
    appointment: {
      findMany: async () => [{ ...completedVisit, status: "Completed", customProcedureName: "Implant review", cancellationReason: null, provider: { displayName: "Dr A" } }],
      findFirst: async () => completedVisit,
    },
    followUpTask: {
      findMany: async (query: Record<string, unknown>) => { queries.push(query); return (query.where as Record<string, unknown>).status ? openTasks : [{ ...openTasks[0], id: "done-a", status: "Done" }]; },
      findFirst: async () => null,
    },
    invoice: { findMany: async () => [] }, communicationLog: { findMany: async (query: Record<string, unknown>) => { communicationQuery = query; return []; } },
  } as never, { requireSession: async () => ({ ...actor, effectiveRoleScopes: [{ role: "Receptionist", locationId: "location-a" }] }) } as never);
  const result = await service.getOne(clientRow.id);
  assert.equal(result.followUps.filter((item) => item.status !== "Done").length, 16);
  assert.equal(result.followUps.length, 17);
  assert.ok(result.followUps.every((item) => item.canManage));
  assert.equal(result.recallReview.needsReview, false);
  assert.equal(result.recallReview.canCreate, false);
  assert.deepEqual(result.procedureReviewVisits, [{ id: completedVisit.id, startsAtIso: completedVisit.startsAt.toISOString(), label: "Implant review" }]);
  assert.match(result.timeline.find((item) => item.kind === "appointment")!.title, /Implant review/);
  assert.deepEqual((queries[0].where as Record<string, unknown>).appointment, { is: { locationId: { in: ["location-a"] } } });
  assert.equal(queries[1].take, undefined, "older outstanding tasks cannot disappear behind the history limit");
  assert.deepEqual(communicationQuery!.where, { customerId: clientRow.id, organizationId: actor.organizationId, appointment: { is: { locationId: { in: ["location-a"] } } } });
});

test("visit history shows the visit record's procedure, note and follow-up", () => {
  const base = { status: "Completed", customProcedureName: "Booked cleaning", cancellationReason: null, provider: { displayName: "Dr A" } };
  assert.equal(visitTimelineTitle({ ...base, session: null }), "Completed appointment · Booked cleaning");
  const recorded = { ...base, session: { visitSummary: "Scaling", clinicalNotes: "Mild gum bleeding", followUpDate: new Date("2027-06-10T06:15:00Z") } };
  assert.equal(visitTimelineTitle(recorded), "Completed appointment · Scaling");
  assert.equal(visitTimelineDetail(recorded), "Dr A · Mild gum bleeding · Follow-up 2027-06-10");
  assert.equal(visitTimelineDetail({ ...base, status: "Cancelled", cancellationReason: "Sick", session: null }), "Dr A · Sick");
  assert.equal(visitTimelineTitle({ ...base, status: "CheckedIn", session: null }), "Confirmed appointment · Booked cleaning");
  assert.equal(visitTimelineTitle({ ...base, status: "InProgress", session: null }), "Confirmed appointment · Booked cleaning");
  assert.equal(visitTimelineTitle({ ...base, status: "Scheduled", session: null }), "Booked appointment · Booked cleaning");
});

test("due directory returns bounded task previews and counts with the same tenant and location scope", async () => {
  let observed: Record<string, unknown> | undefined;
  const dueTask = { id: "review-a", dueAt: new Date("2026-10-01T18:15:00Z"), type: "TreatmentContinuation", summary: "Extraction review", nextAction: "Arrange review" };
  const service = new ClientsV1Service({ customer: { findMany: async (args: Record<string, unknown>) => {
    observed = args;
    return [{ ...clientRow, followUpTasks: [dueTask], _count: { followUpTasks: 4 } }];
  } } } as never, { requireSession: async () => ({ ...actor, effectiveRoleScopes: [{ role: "Receptionist", locationId: "location-a" }] }) } as never);
  const result = await service.list({ limit: 25, followUp: "due" });
  assert.equal(result.items[0].dueFollowUpCount, 4);
  assert.equal(result.items[0].dueFollowUps?.[0].dueAtIso, dueTask.dueAt.toISOString());
  assert.equal(result.items[0].needsRecallReview, false);
  const select = observed!.select as { followUpTasks: { where: Record<string, unknown>; take: number }; _count: { select: { followUpTasks: { where: unknown } } } };
  assert.equal(select.followUpTasks.take, 3);
  assert.deepEqual(select.followUpTasks.where, select._count.select.followUpTasks.where);
  assert.equal(select.followUpTasks.where.organizationId, actor.organizationId);
  assert.deepEqual(select.followUpTasks.where.appointment, { is: { locationId: { in: ["location-a"] } } });
  assert.deepEqual(select.followUpTasks.where.status, { in: ["Open", "InProgress", "Waiting", "Blocked"] });
});

test("v1 Client directory can return a deterministic recent-booking list", async () => {
  let observedOrder: unknown;
  const service = new ClientsV1Service(
    {
      customer: {
        findMany: async ({ orderBy }: { orderBy: unknown }) => {
          observedOrder = orderBy;
          return [];
        },
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  await service.list({ limit: 6, order: "recent" }, actor);

  assert.deepEqual(observedOrder, [
    { lastVisitAt: { sort: "desc", nulls: "last" } },
    { updatedAt: "desc" },
    { id: "desc" },
  ]);
});

test("shared directory sorting and totals apply to the entire scoped filtered result before pagination", async () => {
  const observed: Array<Record<string, unknown>> = [];
  let countedWhere: unknown;
  const session = { ...actor, effectiveRoleScopes: [{ role: "Receptionist", locationId: "location-a" }] };
  const service = new ClientsV1Service({ customer: {
    findMany: async (args: Record<string, unknown>) => { observed.push(args); return []; },
    count: async ({ where }: { where: unknown }) => { countedWhere = where; return 45; },
  } } as never, { requireSession: async () => session } as never);
  const sorts = [["name", { fullName: "desc" }], ["code", { patientCode: { sort: "desc", nulls: "last" } }], ["phone", { phone: "desc" }], ["visit", { lastVisitAt: { sort: "desc", nulls: "last" } }], ["risk", { riskLabel: "desc" }]] as const;
  for (const [sort, order] of sorts) {
    const result = await service.list({ limit: 25, sort, direction: "desc", risk: "Needs attention", followUp: "due", query: "Asha", includeTotal: "true" });
    const args = observed.at(-1)!;
    assert.deepEqual(args.orderBy, [order, { id: "desc" }]); assert.equal(args.take, 26);
    assert.deepEqual(args.where, countedWhere); assert.equal(result.total, 45);
    const where = args.where as Record<string, unknown>;
    assert.equal(where.organizationId, actor.organizationId); assert.equal(where.riskLabel, "Needs attention");
    assert.equal(where.archivedAt, null); assert.equal(where.mergedIntoCustomerId, null); assert.ok(where.OR);
    assert.match(JSON.stringify(where.AND), /location-a/); assert.match(JSON.stringify(where.AND), /clinic-a/);
  }
});

test("directory cursor must still belong to the current tenant and filters", async () => {
  let fetched = false;
  const service = new ClientsV1Service({ customer: {
    findFirst: async ({ where }: { where: unknown }) => { const serialized = JSON.stringify(where); assert.match(serialized, /clinic-a/); assert.match(serialized, /High priority/); assert.match(serialized, /foreign-cursor/); return null; },
    findMany: async () => { fetched = true; return []; },
  } } as never, { requireSession: async () => actor } as never);
  await assert.rejects(service.list({ limit: 25, risk: "High priority", cursor: "foreign-cursor", sort: "phone" }), ConflictException);
  assert.equal(fetched, false);
});

test("directory pagination remains bounded and visit dates do not substitute record updates", async () => {
  const rows = Array.from({ length: 26 }, (_, index) => ({ ...clientRow, id: "client-" + index }));
  const service = new ClientsV1Service({ customer: {
    findFirst: async () => ({ id: "anchor" }),
    findMany: async ({ cursor, skip, orderBy }: { cursor: unknown; skip: unknown; orderBy: unknown }) => {
      assert.deepEqual(cursor, { id: "anchor" }); assert.equal(skip, 1); assert.deepEqual(orderBy, [{ fullName: "asc" }, { id: "asc" }]); return rows;
    },
  } } as never, { requireSession: async () => actor } as never);
  const result = await service.list({ limit: 25, cursor: "anchor", sort: "name" });
  assert.equal(result.items.length, 25); assert.equal(result.page.hasMore, true); assert.equal(result.page.nextCursor, "client-24");
  assert.equal(result.items[0].lastRecordedVisitIso, null); assert.equal(result.total, undefined);
});

test("v1 Client creation allocates unique server-side codes and permits shared phones", async () => {
  let nextValue = 1;
  const created: Array<Record<string, unknown>> = [];
  const receipts: Array<Record<string, unknown>> = [];
  const tx = {
    $executeRaw: async () => 1,
    clientCodeSequence: {
      upsert: async () => ({ nextValue: ++nextValue }),
    },
    customer: {
      findMany: async () => [],
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { ...clientRow, id: "client-" + created.length, patientCode: data.patientCode };
      },
    },
    clientPhone: { create: async () => ({}) },
    clientIdentityReview: { create: async () => ({ id: "review-a", status: "Pending" }) },
    clientCreationReceipt: {
      findUnique: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        receipts.push(data);
        return {};
      },
    },
    auditLog: { create: async () => ({}) },
  };
  const service = new ClientsV1Service(
    {
      clientCreationReceipt: { findUnique: async () => null },
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    } as never,
    { requireSession: async () => actor } as never,
  );

  const [first, second] = await Promise.all([
    service.create(
      {
        name: "Asha Rai",
        phone: "+977 9800000000",
        risk: "Routine",
        candidateSetVersion: emptyCandidateVersion("+977 9800000000"),
      },
      "client-create-key-0001",
      actor,
    ),
    service.create(
      {
        name: "Bina Rai",
        phone: "+977 9800000000",
        risk: "Routine",
        candidateSetVersion: emptyCandidateVersion("+977 9800000000"),
      },
      "client-create-key-0002",
      actor,
    ),
  ]);

  assert.notEqual(first.clientCode, second.clientCode);
  assert.deepEqual(created.map((item) => item.normalizedPhone), ["9779800000000", "9779800000000"]);
  assert.ok(created.every((item) => typeof item.patientCode === "string"));
  assert.equal(JSON.stringify(receipts).includes("allergies"), false);
  assert.equal(JSON.stringify(receipts).includes("medicalNotes"), false);
  assert.equal(JSON.stringify(receipts).includes("9800000000"), false);
});

test("v1 Client creation replays a completed idempotent request without opening a transaction", async () => {
  let transactionCalled = false;
  const storedResponse = {
    id: clientRow.id,
    clientCode: clientRow.patientCode,
  };
  const dto = {
    name: "Asha Rai",
    phone: "+977 9800000000",
    risk: "Routine" as const,
    candidateSetVersion: emptyCandidateVersion("+977 9800000000"),
  };
  const initialService = new ClientsV1Service(
    {
      clientCreationReceipt: { findUnique: async () => null },
      $transaction: async (callback: (transaction: never) => Promise<unknown>) => {
        transactionCalled = true;
        return callback({} as never);
      },
    } as never,
    { requireSession: async () => actor } as never,
  );
  const requestHash = (
    initialService as unknown as {
      clientCreateRequestHash(value: typeof dto): string;
    }
  ).clientCreateRequestHash(dto);
  const service = new ClientsV1Service(
    {
      clientCreationReceipt: {
        findUnique: async () => ({
          requestHash,
          response: storedResponse,
          customer: {
            id: clientRow.id,
            patientCode: clientRow.patientCode,
            fullName: clientRow.fullName,
            phone: clientRow.phone,
          },
        }),
      },
      $transaction: async () => {
        transactionCalled = true;
        throw new Error("transaction should not run for a replay");
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.create(dto, "client-create-key-replay", actor);

  assert.equal(transactionCalled, false);
  assert.equal(result.replayed, true);
  assert.equal(result.clientCode, "CL-000001");
  assert.equal(result.name, "Asha Rai");
  assert.equal(result.phone, "+977 9800000000");
  assert.equal(result.identityReview, null);
});

test("v1 Client creation rejects stale match evidence before allocating a code", async () => {
  let allocated = false;
  const tx = {
    $executeRaw: async () => 1,
    clientCreationReceipt: { findUnique: async () => null },
    customer: { findMany: async () => [] },
    clientCodeSequence: {
      upsert: async () => {
        allocated = true;
        return { nextValue: 2 };
      },
    },
  };
  const service = new ClientsV1Service(
    {
      clientCreationReceipt: { findUnique: async () => null },
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    } as never,
    { requireSession: async () => actor } as never,
  );

  await assert.rejects(
    service.create(
      {
        name: "Asha Rai",
        phone: "+977 9800000000",
        risk: "Routine",
        candidateSetVersion: "stale-candidate-version-1",
      },
      "client-create-key-stale",
      actor,
    ),
    /Possible Client matches changed/,
  );
  assert.equal(allocated, false);
});

test("Provider-only actors can create a governed Client record", async () => {
  const provider = { ...actor, role: "Provider", effectiveRoles: ["Provider"] };
  const tx = {
    $executeRaw: async () => 1,
    clientCodeSequence: { upsert: async () => ({ nextValue: 2 }) },
    customer: {
      findMany: async () => [],
      create: async () => ({
        ...clientRow,
        id: "client-provider",
        patientCode: "CL-000001",
      }),
    },
    clientPhone: { create: async () => ({}) },
    clientIdentityReview: { create: async () => ({ id: "review-a", status: "Pending" }) },
    clientCreationReceipt: {
      findUnique: async () => null,
      create: async () => ({}),
    },
    auditLog: { create: async () => ({}) },
  };
  const service = new ClientsV1Service(
    {
      clientCreationReceipt: { findUnique: async () => null },
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx),
    } as never,
    { requireSession: async () => provider } as never,
  );

  const result = await service.create(
      {
        name: "Asha Rai",
        phone: "9800000000",
        risk: "Routine",
        candidateSetVersion: emptyCandidateVersion("9800000000"),
      },
      "client-create-key-provider",
      provider,
  );
  assert.equal(result.id, "client-provider");
  assert.equal(result.clientCode, "CL-000001");
});

test("v1 Client creation rejects a future date of birth before reading receipts", async () => {
  let receiptRead = false;
  const service = new ClientsV1Service(
    {
      clientCreationReceipt: {
        findUnique: async () => {
          receiptRead = true;
          return null;
        },
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  await assert.rejects(
    service.create(
      {
        name: "Asha Rai",
        phone: "9800000000",
        dateOfBirthIso: "2999-01-01",
        risk: "Routine",
        candidateSetVersion: emptyCandidateVersion("9800000000"),
      },
      "client-create-key-future-dob",
      actor,
    ),
    /not in the future/,
  );
  assert.equal(receiptRead, false);
});

test("v1 Client creation rejects an emergency phone without canonical digits", async () => {
  const service = new ClientsV1Service(
    {} as never,
    { requireSession: async () => actor } as never,
  );

  await assert.rejects(
    service.create(
      {
        name: "Asha Rai",
        phone: "9800000000",
        emergencyContactPhone: "----------",
        risk: "Routine",
        candidateSetVersion: emptyCandidateVersion("9800000000"),
      },
      "client-create-key-emergency-phone",
      actor,
    ),
    /7 to 15 digits/,
  );
});

test("number-first matching reports a shared household without exposing sensitive fields", async () => {
  const service = new ClientsV1Service(
    {
      customer: {
        findMany: async () => [
          {
            id: "client-a",
            patientCode: "CL-000001",
            fullName: "Asha Rai",
            phone: "9800000000",
            normalizedPhone: "9779800000000",
            lastVisitAt: null,
            updatedAt: new Date("2030-01-01T00:00:00.000Z"),
            phones: [{
              id: "phone-a",
              rawValue: "9800000000",
              normalizedValue: "9779800000000",
              updatedAt: new Date("2030-01-01T00:00:00.000Z"),
              label: null,
              type: "Mobile",
              isPrimary: true,
            }],
          },
          {
            id: "client-b",
            patientCode: "CL-000002",
            fullName: "Bina Rai",
            phone: "+977 9800000000",
            normalizedPhone: "9779800000000",
            lastVisitAt: null,
            updatedAt: new Date("2030-01-02T00:00:00.000Z"),
            phones: [],
          },
        ],
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.numberMatches({ phone: "+977 9800000000" }, actor);

  assert.equal(result.classification, "shared_household");
  assert.equal(result.matches.length, 2);
  assert.ok(result.matches.every((match) => match.classification === "shared_household"));
  assert.ok(result.matches.every((match) => !("email" in match.client)));
  assert.ok(result.matches.every((match) => !("risk" in match.client)));
  assert.equal(result.candidateSetVersion.length, 24);
});

test("appending an existing normalized phone is idempotent and preserves the primary projection", async () => {
  let transactionCalled = false;
  const service = new ClientsV1Service(
    {
      customer: { findFirst: async () => ({ id: "client-a" }) },
      clientPhone: {
        findFirst: async () => ({
          id: "phone-a",
          rawValue: "+977 9800000000",
          type: "Mobile",
          label: null,
          isPrimary: true,
          verificationStatus: "Unverified",
          createdAt: new Date("2030-01-01T00:00:00.000Z"),
        }),
      },
      $transaction: async () => {
        transactionCalled = true;
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.appendPhone(
    "client-a",
    { phone: "9800000000", reason: "Booking intake" },
    actor,
  );

  assert.equal(result.added, false);
  assert.equal(result.phone.isPrimary, true);
  assert.equal(transactionCalled, false);
});

test("Provider cannot bypass caller match evidence through the generic phone endpoint", async () => {
  const provider = { ...actor, role: "Provider", effectiveRoles: ["Provider"] };
  const service = new ClientsV1Service(
    {} as never,
    { requireSession: async () => provider } as never,
  );

  await assert.rejects(
    service.appendPhone(
      "client-a",
      { phone: "9800000000", reason: "Booking" },
      provider,
    ),
    /not allowed to create or change Client identity/,
  );
});

test("Provider can append a caller phone only with current selected-match evidence", async () => {
  const provider = { ...actor, role: "Provider", effectiveRoles: ["Provider"] };
  const updatedAt = new Date("2030-01-01T00:00:00.000Z");
  const matchedPhone = {
    id: "phone-a",
    rawValue: "9800000000",
    normalizedValue: "9779800000000",
    updatedAt,
    label: null,
    type: "Mobile",
    isPrimary: true,
  };
  const transaction = {
    customer: {
      findMany: async ({ where }: { where: { id?: unknown } }) =>
        where.id
          ? []
          : [{
              id: "client-a",
              patientCode: "CL-000001",
              fullName: "Asha Rai",
              phone: "9800000000",
              normalizedPhone: "9779800000000",
              lastVisitAt: null,
              updatedAt,
              phones: [matchedPhone],
            }],
      count: async () => 1,
    },
    clientPhone: {
      findFirst: async () => ({
        id: "phone-a",
        rawValue: "9800000000",
        type: "Mobile",
        label: null,
        isPrimary: true,
        verificationStatus: "Unverified",
        createdAt: updatedAt,
      }),
    },
  };
  const service = new ClientsV1Service(
    {
      clientPhone: transaction.clientPhone,
      $transaction: async (
        callback: (tx: typeof transaction) => Promise<unknown>,
      ) => callback(transaction),
    } as never,
    { requireSession: async () => provider } as never,
  );
  const candidateSetVersion = buildClientCandidateSetVersion(
    "9779800000000",
    [{
      id: "client-a",
      updatedAt,
      phones: [{
        id: matchedPhone.id,
        normalizedValue: matchedPhone.normalizedValue,
        updatedAt,
      }],
    }],
  );

  const result = await service.appendCallerPhone(
    "client-a",
    {
      name: "Asha Rai",
      phone: "9800000000",
      candidateSetVersion,
      reason: "Provider received caller",
    },
    provider,
  );
  assert.equal(result.added, false);
});

test("Provider Client creation authority does not grant profile-correction authority", async () => {
  const provider = { ...actor, role: "Provider", effectiveRoles: ["Provider"] };
  const service = new ClientsV1Service(
    {} as never,
    { requireSession: async () => provider } as never,
  );

  await assert.rejects(
    service.update(
      "client-a",
      { name: "Changed", phone: "9800000000", risk: "Routine" },
      provider,
    ),
    /not allowed to create or change Client identity/,
  );
});

test("prior-visit intake creates a pending identity review from server-derived candidates", async () => {
  let reviewData: Record<string, unknown> | undefined;
  const tx = {
    $executeRaw: async () => 1,
    clientCodeSequence: { upsert: async () => ({ nextValue: 2 }) },
    customer: {
      findMany: async () => [],
      create: async () => ({ ...clientRow, id: "client-new", patientCode: "CL-000001" }),
    },
    clientPhone: { create: async () => ({}) },
    clientIdentityReview: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        reviewData = data;
        return { id: "review-a", status: "Pending" };
      },
    },
    clientCreationReceipt: {
      findUnique: async () => null,
      create: async () => ({}),
    },
    auditLog: { create: async () => ({}) },
  };
  const service = new ClientsV1Service(
    {
      clientCreationReceipt: { findUnique: async () => null },
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.create(
    {
      name: "Asha Rai",
      phone: "9800000000",
      risk: "Routine",
      priorVisitedClinic: true,
      candidateSetVersion: emptyCandidateVersion("9800000000"),
    },
    "client-create-key-0003",
    actor,
  );

  assert.equal(result.identityReview?.status, "Pending");
  assert.equal(reviewData?.reason, "PriorVisitClaim");
  assert.deepEqual(result.identityReview?.triggers, ["prior_visit_claim"]);
});

test("new phone append stores a secondary phone and redacts the full number from audit metadata", async () => {
  let phoneData: Record<string, unknown> | undefined;
  let auditData: Record<string, unknown> | undefined;
  const tx = {
    customer: { count: async () => 1 },
    clientPhone: {
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        phoneData = data;
        return {
          id: "phone-b",
          rawValue: data.rawValue,
          type: data.type,
          label: data.label ?? null,
          isPrimary: data.isPrimary,
          verificationStatus: "Unverified",
          createdAt: new Date("2030-01-01T00:00:00.000Z"),
        };
      },
    },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        auditData = data;
        return {};
      },
    },
  };
  const service = new ClientsV1Service(
    {
      customer: { findFirst: async () => ({ id: "client-a" }) },
      clientPhone: { findFirst: async () => null },
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.appendPhone(
    "client-a",
    { phone: "9812345678", type: "Guardian", reason: "Booking intake" },
    actor,
  );

  assert.equal(result.added, true);
  assert.equal(phoneData?.isPrimary, false);
  assert.equal(phoneData?.normalizedValue, "9779812345678");
  assert.equal(JSON.stringify(auditData).includes("9812345678"), false);
  assert.equal(JSON.stringify(auditData).includes("5678"), true);
});

test("identity review resolution uses compare-and-swap versioning", async () => {
  const manager = { ...actor, role: "Manager", effectiveRoles: ["Manager"] };
  let updateWhere: Record<string, unknown> | undefined;
  const tx = {
    clientIdentityReview: {
      updateMany: async ({ where }: { where: Record<string, unknown> }) => {
        updateWhere = where;
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({
        id: "review-a",
        status: "Resolved",
        version: 2,
        resolution: "confirmed_distinct",
        resolvedAt: new Date("2030-01-02T00:00:00.000Z"),
      }),
    },
    auditLog: { create: async () => ({}) },
  };
  const service = new ClientsV1Service(
    {
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    } as never,
    { requireSession: async () => manager } as never,
  );

  const result = await service.resolveIdentityReview(
    "review-a",
    { expectedVersion: 1, resolution: "confirmed_distinct", reason: "Household members confirmed" },
    manager,
  );

  assert.equal(updateWhere?.organizationId, "clinic-a");
  assert.equal(updateWhere?.version, 1);
  assert.equal(result.version, 2);
});

test("exact number candidates cannot be crowded out by recent name matches", async () => {
  let queryCount = 0;
  const exact = {
    id: "client-exact",
    patientCode: "CL-000099",
    fullName: "Older Exact Client",
    phone: "9800000000",
    normalizedPhone: "9779800000000",
    lastVisitAt: null,
    updatedAt: new Date("2020-01-01T00:00:00.000Z"),
    phones: [],
  };
  const service = new ClientsV1Service(
    {
      customer: {
        findMany: async () => {
          queryCount += 1;
          return queryCount === 1
            ? [exact]
            : [{
                ...exact,
                id: "client-name",
                fullName: "Asha Rai",
                phone: "9811111111",
                normalizedPhone: "9779811111111",
                updatedAt: new Date("2030-01-01T00:00:00.000Z"),
              }];
        },
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.numberMatches(
    { phone: "9800000000", name: "Asha Rai" },
    actor,
  );

  assert.equal(result.matches[0]?.client.id, "client-exact");
  assert.equal(result.matches[0]?.classification, "possible");
  assert.equal(result.matches[1]?.client.id, "client-name");
});

test("administrative phone correction preserves the old primary as history", async () => {
  const phoneUpdates: Array<Record<string, unknown>> = [];
  const phoneCreates: Array<Record<string, unknown>> = [];
  const tx = {
    clientPhone: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        "normalizedValue" in where ? null : { id: "phone-old" },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        phoneUpdates.push(data);
        return {};
      },
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        phoneCreates.push(data);
        return {};
      },
    },
    customer: {
      updateMany: async () => ({ count: 1 }),
      findUniqueOrThrow: async () => ({ ...clientRow, phone: "9812345678" }),
    },
    auditLog: { create: async () => ({}) },
  };
  const service = new ClientsV1Service(
    {
      customer: { findFirst: async () => clientRow },
      $transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    } as never,
    { requireSession: async () => actor } as never,
  );

  await service.update(
    "client-a",
    { name: "Asha Rai", phone: "9812345678", risk: "Routine" },
    actor,
  );

  assert.deepEqual(phoneUpdates, [{ isPrimary: false }]);
  assert.equal(phoneCreates[0]?.normalizedValue, "9779812345678");
  assert.equal(phoneCreates[0]?.isPrimary, true);
});

test("non-existing identity resolutions reject a contradictory resolved Client", async () => {
  const manager = { ...actor, role: "Manager", effectiveRoles: ["Manager"] };
  const service = new ClientsV1Service(
    {} as never,
    { requireSession: async () => manager } as never,
  );

  await assert.rejects(
    service.resolveIdentityReview(
      "review-a",
      {
        expectedVersion: 1,
        resolution: "confirmed_distinct",
        resolvedClientId: "client-a",
        reason: "Distinct person",
      },
      manager,
    ),
    /allowed only when confirming an existing identity/,
  );
});

test("generic duplicate matching preserves an older exact phone candidate and treats phone-only evidence as weak", async () => {
  const queries: Array<Record<string, unknown>> = [];
  const exact = {
    ...clientRow,
    id: "client-exact",
    fullName: "Different Household Member",
    normalizedPhone: "9779800000000",
    phones: [],
  };
  const service = new ClientsV1Service(
    {
      customer: {
        findMany: async ({ where }: { where: Record<string, unknown> }) => {
          queries.push(where);
          return "OR" in where ? [exact] : [];
        },
      },
    } as never,
    { requireSession: async () => actor } as never,
  );

  const result = await service.match(
    { name: "New Household Member", phone: "9800000000" },
    actor,
  );

  assert.equal(result.matches[0]?.client.id, "client-exact");
  assert.equal(result.matches[0]?.confidence, "weak");
  assert.ok("OR" in queries[0]!);
});
