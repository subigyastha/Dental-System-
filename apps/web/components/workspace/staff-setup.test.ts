import assert from "node:assert/strict";
import test from "node:test";

import type { StaffMember } from "@/lib/domain";
import {
  availabilityFromWeek,
  buildStaffDraft,
  contactError,
  defaultWeek,
  simpleRoleFor,
  weekError,
  weekFromAvailability,
} from "./staff-setup";

test("the three simple roles map onto existing auth roles", () => {
  assert.equal(simpleRoleFor("Provider"), "Doctor");
  assert.equal(simpleRoleFor("Receptionist"), "Reception");
  assert.equal(simpleRoleFor("Admin"), "Admin");
  assert.equal(simpleRoleFor("Manager"), null);
  const doctor = buildStaffDraft({ name: " Dr Sita ", phone: "9800000000", email: "", role: "Provider" });
  assert.equal(doctor.role, "Provider");
  assert.equal(doctor.staffLabel, "Doctor");
  assert.equal(doctor.isSchedulable, true);
  assert.equal(doctor.name, "Dr Sita");
  const reception = buildStaffDraft({ name: "Ram", phone: "", email: "ram@example.test", role: "Receptionist" });
  assert.equal(reception.isSchedulable, false);
  assert.equal(reception.staffLabel, "Reception");
});

test("phone or email is required", () => {
  assert.equal(contactError({ phone: " ", email: "" }), "Enter a phone number or an email.");
  assert.equal(contactError({ phone: "98", email: "" }), null);
  assert.equal(contactError({ phone: "", email: "a@b.test" }), null);
});

test("editing keeps fields the simple form doesn't show", () => {
  const initial = {
    id: "u1", organizationId: "c1", name: "Gita", email: "g@example.test", role: "Assistant", staffLabel: "Nurse",
    department: "Ward", notes: "keep", startDateIso: "2026-01-01T00:00:00.000Z", status: "Invited", isSchedulable: true,
  } as StaffMember;
  const draft = buildStaffDraft({ name: "Gita", phone: "", email: "g@example.test", role: "Assistant" }, initial);
  assert.equal(draft.staffLabel, "Nurse");
  assert.equal(draft.isSchedulable, true);
  assert.equal(draft.department, "Ward");
  assert.equal(draft.notes, "keep");
  assert.equal(draft.status, "Invited");
  assert.equal(draft.startDateIso, initial.startDateIso);
  const moved = buildStaffDraft({ name: "Gita", phone: "", email: "g@example.test", role: "Receptionist" }, initial);
  assert.equal(moved.isSchedulable, false);
  assert.equal(moved.staffLabel, "Reception");
});

test("a week round-trips to one window per working day", () => {
  const week = defaultWeek();
  week[1] = { ...week[1], start: "10:00", end: "14:00" };
  const rows = availabilityFromWeek(week);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.find((row) => row.dayOfWeek === 1), { dayOfWeek: 1, startsAtLocal: "10:00", endsAtLocal: "14:00", slotDurationMinutes: 60, bufferMinutes: 0, isActive: true });
  assert.equal(rows.some((row) => row.dayOfWeek === 6), false);
  assert.deepEqual(weekFromAvailability(rows).map((row) => row.on), [true, true, true, true, true, true, false]);
});

test("split hours stay untouched until that day is edited", () => {
  const original = [
    { dayOfWeek: 2, startsAtLocal: "09:00", endsAtLocal: "12:00", slotDurationMinutes: 30, bufferMinutes: 5, isActive: true },
    { dayOfWeek: 2, startsAtLocal: "14:00", endsAtLocal: "18:00", slotDurationMinutes: 30, bufferMinutes: 5, isActive: true },
    { dayOfWeek: 3, startsAtLocal: "09:00", endsAtLocal: "17:00", slotDurationMinutes: 30, bufferMinutes: 5, isActive: true },
  ];
  const week = weekFromAvailability(original);
  assert.ok(week[2].kept);
  assert.equal(week[2].start, "09:00");
  assert.equal(week[2].end, "18:00");
  assert.equal(week[0].on, false);
  assert.deepEqual(availabilityFromWeek(week, original), original);
  week[3] = { ...week[3], end: "16:00" };
  const saved = availabilityFromWeek(week, original);
  assert.equal(saved.find((row) => row.dayOfWeek === 3)?.slotDurationMinutes, 30);
});

test("start must be before end on working days", () => {
  const week = defaultWeek();
  week[4] = { ...week[4], start: "17:00", end: "09:00" };
  assert.equal(weekError(week), "Thursday: start must be before end.");
  week[4] = { ...week[4], on: false };
  assert.equal(weekError(week), null);
});
