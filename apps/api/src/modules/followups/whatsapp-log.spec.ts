import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { StaffFollowupsService } from "./staff-followups.service";
import { type StaffFollowupDto } from "./staff-followup.dto";

const actor = { id: "staff", organizationId: "clinic", role: "Receptionist", effectiveRoles: ["Receptionist"] };
const upcoming = { id: "upcoming", customerId: "client", organizationId: "clinic", status: "Scheduled", startsAt: new Date("2099-01-01T04:45:00Z"), locationId: "location", providerId: "provider", customProcedureName: null, services: [], provider: { displayName: "Doctor" } };

/** In-memory clinic data: two clinics, so cross-tenant ids must not resolve. */
function fixture(options: { actor?: unknown; phone?: string; phones?: unknown[] } = {}) {
  const customers = [{ id: "client", organizationId: "clinic", phone: options.phone ?? "9812345678", archivedAt: null, mergedIntoCustomerId: null },
    { id: "other-client", organizationId: "other-clinic", phone: "9800000000", archivedAt: null, mergedIntoCustomerId: null }];
  const appointments = [upcoming, { ...upcoming, id: "other-visit", customerId: "other-client", organizationId: "other-clinic" }];
  const contacts: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const updates: unknown[] = [];
  let locked = false;
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) => Object.entries(where).every(([key, value]) => {
    if (value && typeof value === "object" && !(value instanceof Date)) {
      if ("in" in value) return (value as { in: unknown[] }).in.includes(row[key]);
      return true;
    }
    return row[key] === value;
  });
  const tx = {
    $queryRaw: async () => { locked = true; },
    customer: { findFirst: async ({ where }: { where: Record<string, unknown> }) => { assert.ok(where.organizationId, "customer reads are tenant scoped"); return customers.find(row => matches(row, where)) ?? null; } },
    clientPhone: { findMany: async ({ where }: { where: Record<string, unknown> }) => { assert.equal(where.organizationId, "clinic"); return options.phones ?? []; } },
    appointment: { findFirst: async ({ where }: { where: Record<string, unknown> }) => { assert.ok(where.organizationId, "appointment reads are tenant scoped"); return appointments.find(row => matches(row, where)) ?? null; } },
    followUpTask: { findFirst: async () => null, updateMany: async (args: unknown) => { updates.push(args); return { count: 1 }; }, create: async (args: unknown) => { updates.push(args); return { id: "x" }; } },
    communicationLog: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => { assert.equal(where.organizationId, "clinic"); return contacts.find(row => matches(row, where)) ?? null; },
      create: async ({ data }: { data: Record<string, unknown> }) => { assert.ok(locked); contacts.push(data); return { id: "contact" }; },
    },
    auditLog: { findFirst: async () => null, create: async ({ data }: { data: Record<string, unknown> }) => { audits.push(data); } },
  };
  const service = new StaffFollowupsService({ $transaction: async (run: (value: typeof tx) => Promise<unknown>) => run(tx) } as never,
    { requireSession: async () => options.actor ?? actor } as never);
  const dto: StaffFollowupDto = { action: "whatsapp_sent", requestId: "wa-1", appointmentId: upcoming.id, purpose: "appointment_reminder" };
  return { service, dto, contacts, audits, updates };
}

test("a WhatsApp send is logged as a manual outbound delivery with no result, once per request", async () => {
  const f = fixture();
  await f.service.save("client", f.dto); await f.service.save("client", f.dto);
  assert.equal(f.contacts.length, 1);
  const row = f.contacts[0];
  assert.equal(row.organizationId, "clinic"); assert.equal(row.customerId, "client"); assert.equal(row.appointmentId, "upcoming");
  assert.equal(row.channel, "whatsapp"); assert.equal(row.direction, "outbound"); assert.equal(row.source, "manual");
  assert.equal(row.purpose, "appointment_reminder"); assert.equal(row.result, null); assert.equal(row.responseText, null);
  assert.equal(row.requestId, "wa-1"); assert.equal(row.recordedByUserId, "staff");
  assert.deepEqual(row.metadata, { recipient: "+9779812345678" });
  assert.equal(f.updates.length, 0, "a send never changes follow-up tasks");
  await assert.rejects(f.service.save("client", { ...f.dto, purpose: "recall" }), ConflictException);
});

test("WhatsApp sends cannot reach another clinic's client or appointment", async () => {
  const f = fixture();
  await assert.rejects(f.service.save("other-client", { ...f.dto, appointmentId: undefined }), NotFoundException);
  await assert.rejects(f.service.save("client", { ...f.dto, appointmentId: "other-visit" }), NotFoundException);
  const location = fixture({ actor: { ...actor, effectiveRoleScopes: [{ role: "Receptionist", locationId: "other-location" }] } });
  await assert.rejects(location.service.save("client", location.dto), NotFoundException);
  const provider = fixture({ actor: { ...actor, role: "Provider", effectiveRoles: ["Provider"], providerId: "other" } });
  await assert.rejects(provider.service.save("client", provider.dto), ForbiddenException);
  for (const run of [f, location, provider]) assert.equal(run.contacts.length, 0);
});

test("a WhatsApp send needs a valid mobile and a known reason, and carries no contact outcome", async () => {
  const landline = fixture({ phone: "01-4412345" });
  await assert.rejects(landline.service.save("client", landline.dto), BadRequestException);
  const primary = fixture({ phone: "", phones: [{ normalizedValue: "9779801111111", type: "Mobile", isPrimary: true, archivedAt: null }] });
  await primary.service.save("client", primary.dto);
  assert.deepEqual(primary.contacts[0].metadata, { recipient: "+9779801111111" });
  const f = fixture();
  for (const bad of [{ purpose: "marketing" }, { purpose: undefined }, { result: "reached" }, { responseText: "Root canal done" }, { dueAtIso: "2099-01-01T00:00:00Z" }] as Array<Partial<StaffFollowupDto>>) {
    await assert.rejects(f.service.save("client", { ...f.dto, requestId: "bad-" + JSON.stringify(bad), ...bad } as StaffFollowupDto), BadRequestException, JSON.stringify(bad));
  }
  assert.equal(f.contacts.length, 0);
});
