import assert from "node:assert/strict";
import test from "node:test";

import {
  hiddenRouteRedirect,
  isPathEnabled,
  moduleForPath,
  resolveModuleSwitches,
  workspaceHomeRoute,
} from "./module-switches";

const admin = { role: "Admin" as const, providerId: undefined };
const provider = { role: "Provider" as const, providerId: "provider-1" };

test("missing switches are treated as on (older API or existing clinics)", () => {
  const modules = resolveModuleSwitches(undefined);
  assert.ok(Object.values(modules).every(Boolean));
  assert.equal(resolveModuleSwitches({ finance: false }).finance, false);
  assert.equal(resolveModuleSwitches({ finance: false }).inventory, true);
});

test("routes map to their module", () => {
  assert.equal(moduleForPath("/billing"), "finance");
  assert.equal(moduleForPath("/inventory/items"), "inventory");
  assert.equal(moduleForPath("/archive"), "archive");
  assert.equal(moduleForPath("/my-schedule"), "my_schedule");
  assert.equal(moduleForPath("/archived"), null);
  assert.equal(moduleForPath("/clients"), null);
});

test("a hidden route redirects to the home screen", () => {
  const modules = resolveModuleSwitches({ finance: false, my_schedule: false });
  assert.equal(isPathEnabled("/billing", modules), false);
  assert.equal(hiddenRouteRedirect("/billing", admin, modules), "/dashboard");
  assert.equal(hiddenRouteRedirect("/clients", admin, modules), null);
  assert.equal(hiddenRouteRedirect("/my-schedule", provider, modules), "/reservations");
});

test("providers land on My schedule only while that module is on", () => {
  assert.equal(workspaceHomeRoute(provider, resolveModuleSwitches({})), "/my-schedule");
  assert.equal(workspaceHomeRoute(provider, resolveModuleSwitches({ my_schedule: false })), "/reservations");
  assert.equal(workspaceHomeRoute(admin, resolveModuleSwitches({})), "/dashboard");
});
