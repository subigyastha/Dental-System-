import assert from "node:assert/strict";
import test from "node:test";

import { ForbiddenException, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { UserRole } from "@prisma/client";

import { RoleGovernanceController } from "../auth/role-governance.controller";
import { FinanceV1Controller } from "../api-v1/finance-v1.controller";
import { InventoryController } from "../api-v1/inventory.controller";
import { ScheduleV1Controller } from "../api-v1/schedule-v1.controller";
import { WorkspaceBootstrapService } from "../api-v1/workspace-bootstrap.service";
import { BillingController } from "../billing/billing.controller";
import { CustomersController } from "../customers/customers.controller";
import { PlatformService } from "../platform/platform.service";
import { CORE_ONLY_DISABLED_MODULES, MODULE_DISABLED_CODE, MODULE_KEYS, type ModuleKey } from "./module-keys";
import { ModuleSwitchService, resolveModuleSwitches } from "./module-switch.service";
import { ModuleSwitchGuard, REQUIRED_MODULE, type RequiredModule } from "./require-module";

type Row = { key: string; enabled: boolean };
type OverrideRow = { organizationId: string; featureKey: string; enabled: boolean };

function switchStore(flags: Row[] = [], overrides: OverrideRow[] = []) {
  return {
    platformFeatureFlag: {
      findMany: async ({ where }: { where: { key: { in: string[] } } }) =>
        flags.filter((flag) => where.key.in.includes(flag.key)),
    },
    organizationFeatureOverride: {
      findMany: async ({ where }: { where: { organizationId: string; featureKey: { in: string[] } } }) =>
        overrides
          .filter((row) => row.organizationId === where.organizationId && where.featureKey.in.includes(row.featureKey))
          .map(({ featureKey, enabled }) => ({ featureKey, enabled })),
    },
  };
}

const clinicAdmin = {
  id: "admin-a",
  organizationId: "clinic-a",
  name: "Admin",
  email: "admin@clinic-a.test",
  role: UserRole.Admin,
};

function contextFor(handler: (...args: never[]) => unknown, controller: new (...args: never[]) => unknown, request: object) {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function guardWith(store: ReturnType<typeof switchStore>) {
  return new ModuleSwitchGuard(new Reflector(), new ModuleSwitchService(store as never));
}

test("every module is on when no switch rows exist (existing clinics keep everything)", async () => {
  const switches = await resolveModuleSwitches(switchStore(), "clinic-a");
  assert.deepEqual(Object.keys(switches), [...MODULE_KEYS]);
  assert.ok(Object.values(switches).every(Boolean));
});

test("a clinic override beats the global flag, and other clinics are unaffected", async () => {
  const store = switchStore(
    [{ key: "finance", enabled: true }, { key: "automation", enabled: false }],
    [
      { organizationId: "clinic-a", featureKey: "finance", enabled: false },
      { organizationId: "clinic-b", featureKey: "automation", enabled: true },
    ],
  );
  const clinicA = await resolveModuleSwitches(store, "clinic-a");
  const clinicB = await resolveModuleSwitches(store, "clinic-b");
  assert.equal(clinicA.finance, false);
  assert.equal(clinicA.automation, false);
  assert.equal(clinicB.finance, true);
  assert.equal(clinicB.automation, true);
});

test("the gated controllers declare their module key", () => {
  const reflector = new Reflector();
  const classKey = (target: object) => reflector.get<RequiredModule | undefined>(REQUIRED_MODULE, target as never)?.key;
  const methodKey = (target: { prototype: object }, name: string) =>
    reflector.get<RequiredModule | undefined>(REQUIRED_MODULE, (target.prototype as Record<string, never>)[name])?.key;

  assert.equal(classKey(FinanceV1Controller), "finance");
  assert.equal(classKey(BillingController), "finance");
  assert.equal(classKey(InventoryController), "inventory");
  assert.equal(classKey(RoleGovernanceController), "access_matrix");
  assert.equal(methodKey(CustomersController, "listArchived"), "archive");
  assert.equal(methodKey(CustomersController, "restoreCustomer"), "archive");
  assert.equal(methodKey(CustomersController, "purgeCustomer"), "archive");
  assert.equal(methodKey(CustomersController, "archiveCustomer"), undefined);
  assert.equal(methodKey(ScheduleV1Controller, "bootstrap"), "my_schedule");
  assert.equal(methodKey(ScheduleV1Controller, "day"), undefined);
});

test("the guard refuses a switched-off module with 403 MODULE_DISABLED for that clinic only", async () => {
  const guard = guardWith(switchStore([], [{ organizationId: "clinic-a", featureKey: "inventory", enabled: false }]));
  const handler = InventoryController.prototype.workspace;

  await assert.rejects(
    guard.canActivate(contextFor(handler, InventoryController, { authSession: clinicAdmin })),
    (error: unknown) => {
      assert.ok(error instanceof ForbiddenException);
      assert.equal(error.getStatus(), 403);
      const body = error.getResponse() as { code: string; module: ModuleKey };
      assert.equal(body.code, MODULE_DISABLED_CODE);
      assert.equal(body.module, "inventory");
      return true;
    },
  );
  assert.equal(
    await guard.canActivate(contextFor(handler, InventoryController, { authSession: { ...clinicAdmin, organizationId: "clinic-b" } })),
    true,
  );
});

test("the guard ignores the request body and never gates platform super-admins", async () => {
  const guard = guardWith(switchStore([{ key: "access_matrix", enabled: false }]));
  const handler = RoleGovernanceController.prototype.list;
  await assert.rejects(
    guard.canActivate(contextFor(handler, RoleGovernanceController, {
      authSession: clinicAdmin,
      body: { organizationId: "clinic-b" },
    })),
    ForbiddenException,
  );
  assert.equal(
    await guard.canActivate(contextFor(handler, RoleGovernanceController, {
      authSession: { ...clinicAdmin, role: UserRole.SuperAdmin },
    })),
    true,
  );
});

test("my_schedule only gates the full schedule bootstrap used by My schedule", async () => {
  const guard = guardWith(switchStore([], [{ organizationId: "clinic-a", featureKey: "my_schedule", enabled: false }]));
  const handler = ScheduleV1Controller.prototype.bootstrap;
  assert.equal(
    await guard.canActivate(contextFor(handler, ScheduleV1Controller, { authSession: clinicAdmin, query: { detail: "summary" } })),
    true,
  );
  await assert.rejects(
    guard.canActivate(contextFor(handler, ScheduleV1Controller, { authSession: clinicAdmin, query: { detail: "full" } })),
    ForbiddenException,
  );
});

test("workspace bootstrap exposes the clinic switches and hides inventory capability when off", async () => {
  const service = new WorkspaceBootstrapService(
    {
      organization: {
        findFirst: async () => ({ id: "clinic-a", name: "Clinic A", businessType: "dental_clinic", timezone: "Asia/Kathmandu", primaryCalendar: "AD" }),
      },
      location: { findMany: async () => [{ id: "location-a", name: "Main", timezone: "Asia/Kathmandu" }] },
    } as never,
    { requireSession: async () => ({ ...clinicAdmin, effectiveRoles: [UserRole.Admin] }) } as never,
    new ModuleSwitchService(switchStore([], [
      { organizationId: "clinic-a", featureKey: "inventory", enabled: false },
      { organizationId: "clinic-a", featureKey: "finance", enabled: false },
    ]) as never),
  );
  const result = await service.getBootstrap(clinicAdmin);
  assert.equal(result.context.modules.inventory, false);
  assert.equal(result.context.modules.finance, false);
  assert.equal(result.context.modules.archive, true);
  assert.equal(result.context.capabilities.canAccessInventory, false);
});

test("platform core-only preset turns off non-core modules for one clinic with an audit entry", async () => {
  const flags: Row[] = [];
  const overrides: OverrideRow[] = [];
  const audits: unknown[] = [];
  const store = switchStore(flags, overrides);
  const prisma = {
    ...store,
    organization: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "clinic-new" ? { id: where.id } : null) },
    platformFeatureFlag: {
      ...store.platformFeatureFlag,
      upsert: async ({ where, create }: { where: { key: string }; create: Row }) => {
        if (!flags.some((flag) => flag.key === where.key)) flags.push({ key: create.key, enabled: create.enabled });
      },
    },
    organizationFeatureOverride: {
      ...store.organizationFeatureOverride,
      upsert: ({ create }: { create: OverrideRow }) => {
        overrides.push({ organizationId: create.organizationId, featureKey: create.featureKey, enabled: create.enabled });
        return create;
      },
    },
    $transaction: async (operations: unknown[]) => operations,
    auditLog: { create: async (value: unknown) => audits.push(value) },
  };
  const service = new PlatformService(prisma as never, { requireSession: async (value: unknown) => value } as never);
  const superAdmin = { ...clinicAdmin, id: "super", organizationId: "platform", role: UserRole.SuperAdmin };

  const result = await service.applyCoreOnlyModules("clinic-new", "New production clinic", superAdmin);
  const enabled = Object.fromEntries(result.modules.map((module) => [module.key, module.enabled]));
  for (const key of CORE_ONLY_DISABLED_MODULES) assert.equal(enabled[key], false, key);
  assert.equal(enabled.booking_requests, true);
  // Global flags are created ON, so no other clinic changes.
  assert.ok(flags.every((flag) => flag.enabled));
  assert.equal((await resolveModuleSwitches(store, "clinic-old")).finance, true);
  assert.equal(audits.length, 1);

  await assert.rejects(service.applyCoreOnlyModules("clinic-new", "x", clinicAdmin), ForbiddenException);
});

test("platform feature list includes module keys before any row exists", async () => {
  const service = new PlatformService({
    platformFeatureFlag: { findMany: async () => [{ key: "whatsapp", enabled: false, description: null, updatedAt: new Date(), updatedByUserId: null }] },
  } as never, { requireSession: async (value: unknown) => value } as never);
  const list = await service.listFeatureFlags({ ...clinicAdmin, role: UserRole.SuperAdmin });
  const finance = list.find((flag) => flag.key === "finance");
  assert.equal(finance?.enabled, true);
  assert.equal(finance?.isModule, true);
  assert.equal(list.find((flag) => flag.key === "whatsapp")?.isModule, false);
  assert.equal(list.length, MODULE_KEYS.length + 1);
});
