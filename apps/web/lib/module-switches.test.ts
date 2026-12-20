import assert from "node:assert/strict";
import test from "node:test";

import {
  hiddenRouteRedirect,
  isPathEnabled,
  moduleForPath,
  resolveModuleSwitches,
  WORKSPACE_HOME_ROUTE,
} from "./module-switches";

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

test("a hidden route redirects to Today", () => {
  const modules = resolveModuleSwitches({ finance: false, my_schedule: false });
  assert.equal(isPathEnabled("/billing", modules), false);
  assert.equal(hiddenRouteRedirect("/billing", modules), "/today");
  assert.equal(hiddenRouteRedirect("/clients", modules), null);
  assert.equal(hiddenRouteRedirect("/my-schedule", modules), "/today");
  assert.equal(hiddenRouteRedirect("/today", modules), null);
  assert.equal(WORKSPACE_HOME_ROUTE, "/today");
});
