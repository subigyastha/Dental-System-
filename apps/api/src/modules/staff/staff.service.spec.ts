import assert from "node:assert/strict";
import test from "node:test";

import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { UserRole } from "@prisma/client";

import { isPlaceholderStaffEmail, NO_EMAIL_DOMAIN, resolveStaffEmail } from "../../lib/staff-contact";
import type { AuthSession } from "../auth/auth.service";
import { StaffService } from "./staff.service";

const validTestPassphrase = ["A-long", "passphrase", "for-testing"].join("-");

function serviceFor(actor: AuthSession, prisma: Record<string, unknown> = {}) {
  return new StaffService(
    prisma as never,
    { requireSession: async () => actor } as never,
  );
}

test("a location-scoped Admin cannot use organization-wide legacy Staff reads", async () => {
  const actor: AuthSession = {
    id: "admin-a",
    organizationId: "clinic-a",
    name: "Location Admin",
    email: "admin@example.test",
    role: UserRole.Admin,
    effectiveRoles: [],
    effectiveRoleScopes: [{ role: UserRole.Admin, locationId: "location-a" }],
  };
  await assert.rejects(serviceFor(actor).list(false), ForbiddenException);
});

test("an organization-scoped Owner can use the retained Staff compatibility read", async () => {
  const actor: AuthSession = {
    id: "owner-a",
    organizationId: "clinic-a",
    name: "Owner",
    email: "owner@example.test",
    role: UserRole.Owner,
    effectiveRoles: [UserRole.Owner],
    effectiveRoleScopes: [{ role: UserRole.Owner, locationId: null }],
  };
  const service = serviceFor(actor, { user: { findMany: async () => [] } });
  assert.deepEqual(await service.list(false), []);
});

test("an organization-scoped Admin cannot create an Owner account", async () => {
  const actor: AuthSession = {
    id: "admin-a",
    organizationId: "clinic-a",
    name: "Organization Admin",
    email: "admin@example.test",
    role: UserRole.Admin,
    effectiveRoles: [UserRole.Admin],
    effectiveRoleScopes: [{ role: UserRole.Admin, locationId: null }],
  };
  await assert.rejects(
    serviceFor(actor).create(
      { organizationId: "clinic-a", role: UserRole.Owner } as never,
    ),
    ForbiddenException,
  );
});

test("an organization-scoped Admin cannot reset an Owner password", async () => {
  const actor: AuthSession = {
    id: "admin-a",
    organizationId: "clinic-a",
    name: "Organization Admin",
    email: "admin@example.test",
    role: UserRole.Admin,
    effectiveRoles: [UserRole.Admin],
    effectiveRoleScopes: [{ role: UserRole.Admin, locationId: null }],
  };
  const service = serviceFor(actor, {
    user: {
      findFirst: async () => ({ id: "owner-a", organizationId: "clinic-a", role: UserRole.Owner }),
    },
  });
  await assert.rejects(
    service.resetPassword("owner-a", { password: validTestPassphrase }),
    ForbiddenException,
  );
});

const clinicAdmin: AuthSession = {
  id: "admin-a",
  organizationId: "clinic-a",
  name: "Organization Admin",
  email: "admin@example.test",
  role: UserRole.Admin,
  effectiveRoles: [UserRole.Admin],
  effectiveRoleScopes: [{ role: UserRole.Admin, locationId: null }],
};

const simpleDraft = {
  organizationId: "clinic-a",
  name: "Dr Sita",
  role: UserRole.Provider,
  staffLabel: "Doctor",
  status: "Active" as const,
  isSchedulable: true,
};

test("a staff member needs a phone or an email", async () => {
  const service = serviceFor(clinicAdmin);
  await assert.rejects(service.create({ ...simpleDraft } as never), BadRequestException);
});

test("a phone-only doctor is created without a password and a hidden placeholder email", async () => {
  let createdData: Record<string, unknown> | undefined;
  const tx = {
    user: {
      create: async ({ data }: { data: Record<string, unknown> }) => { createdData = data; return { id: "user-1" }; },
      findUniqueOrThrow: async () => ({ ...createdData, id: "user-1", organizationId: "clinic-a", provider: null, startDate: null, lastLoginAt: null }),
    },
    provider: { create: async () => ({ id: "provider-1" }) },
    auditLog: { create: async () => ({}) },
  };
  const service = serviceFor(clinicAdmin, {
    user: { findFirst: async () => null },
    $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
  });
  const result = await service.create({ ...simpleDraft, phone: "9800000000" } as never);
  assert.equal(createdData?.passwordHash, null);
  assert.ok(isPlaceholderStaffEmail(String(createdData?.email)));
  assert.equal(result.email, "");
});

test("a password can't be set on a phone-only account", async () => {
  const service = serviceFor(clinicAdmin, { user: { findFirst: async () => null } });
  await assert.rejects(
    service.create({ ...simpleDraft, phone: "9800000000", password: validTestPassphrase } as never),
    BadRequestException,
  );
  const resetService = serviceFor(clinicAdmin, {
    user: { findFirst: async () => ({ id: "u1", organizationId: "clinic-a", role: UserRole.Provider, email: `staff-1@${NO_EMAIL_DOMAIN}` }) },
  });
  await assert.rejects(resetService.resetPassword("u1", { password: validTestPassphrase }), BadRequestException);
});

test("editing a phone-only account keeps its placeholder email", () => {
  const existing = `staff-1@${NO_EMAIL_DOMAIN}`;
  assert.equal(resolveStaffEmail({ phone: "9800000000" }, existing), existing);
  assert.equal(resolveStaffEmail({ email: " Sita@Example.test ", phone: "" }, existing), "sita@example.test");
  assert.throws(() => resolveStaffEmail({ email: `x@${NO_EMAIL_DOMAIN}` }), BadRequestException);
});
