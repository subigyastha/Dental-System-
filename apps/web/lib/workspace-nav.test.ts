import assert from "node:assert/strict";
import test from "node:test";

import { resolveModuleSwitches } from "./module-switches";
import { activePrimaryNav, primaryNavItems, profileMenuLinks, workspacePageTitle } from "./workspace-nav";

const allAccess = { canAccessInventory: true, canAccessStaff: true, canAccessSettings: true };
const admin = { role: "Admin" as const, providerId: undefined };
const provider = { role: "Provider" as const, providerId: "provider-1" };
const finance = { role: "Finance" as const, providerId: undefined };

test("the main nav is Today, Schedule, Follow-ups and Clients", () => {
  const modules = resolveModuleSwitches({});
  assert.deepEqual(primaryNavItems(admin, modules).map((item) => item.label), ["Today", "Schedule", "Follow-ups", "Clients"]);
  assert.equal(primaryNavItems(admin, modules)[1]?.href, "/reservations");
  assert.equal(primaryNavItems(provider, modules)[1]?.href, "/my-schedule");
  assert.equal(primaryNavItems(provider, resolveModuleSwitches({ my_schedule: false }))[1]?.href, "/reservations");
  assert.deepEqual(primaryNavItems(finance, modules).map((item) => item.key), ["today", "schedule", "clients"]);
});

test("Settings and the other modules sit in the profile menu, and switches still hide them", () => {
  const on = resolveModuleSwitches({});
  assert.deepEqual(profileMenuLinks(admin, allAccess, on).map((link) => link.label), ["Finance", "Inventory", "Staff", "Archive center", "Settings"]);
  const off = resolveModuleSwitches({ finance: false, inventory: false, archive: false });
  assert.deepEqual(profileMenuLinks(admin, allAccess, off).map((link) => link.label), ["Staff", "Settings"]);
  const noAccess = { canAccessInventory: false, canAccessStaff: false, canAccessSettings: false };
  assert.deepEqual(profileMenuLinks(provider, noAccess, on).map((link) => link.href), ["/reservations"]);
});

test("the current page maps to its nav item and title", () => {
  assert.equal(activePrimaryNav("/today"), "today");
  assert.equal(activePrimaryNav("/my-schedule"), "schedule");
  assert.equal(activePrimaryNav("/clients/client-1"), "clients");
  assert.equal(activePrimaryNav("/settings"), null);
  assert.equal(workspacePageTitle("/settings", [{ href: "/settings", label: "Settings" }]), "Settings");
  assert.equal(workspacePageTitle("/followups", []), "Follow-ups");
});
