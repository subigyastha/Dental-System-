import assert from "node:assert/strict";
import test from "node:test";
import { appointmentWhenLabel, changeTimeState, doesntFitMessage, findUpcomingAppointment } from "./appointment-change";

test("Now line shows date, time range and doctor in clinic time", () => {
  assert.equal(appointmentWhenLabel("2026-12-10T14:00:00+05:45", 45, "Dr. Sharma"), "Thu 10 Dec · 14:00–14:45 · Dr. Sharma");
  assert.equal(appointmentWhenLabel("2026-12-11T10:00:00+05:45", 60), "Fri 11 Dec · 10:00–11:00");
});

test("Move that one here finds the open same-time visit for the client only", () => {
  const rows = [
    { id: "a1", customerId: "c1", startsAtIso: "2026-12-10T04:15:00.000Z", status: "Cancelled" as const },
    { id: "a2", customerId: "c2", startsAtIso: "2026-12-10T04:15:00.000Z", status: "Scheduled" as const },
    { id: "a3", customerId: "c1", startsAtIso: "2026-12-10T04:15:00.000Z", status: "Confirmed" as const },
  ];
  assert.equal(findUpcomingAppointment(rows, "c1", "2026-12-10T10:00:00+05:45")?.id, "a3");
  assert.equal(findUpcomingAppointment(rows, "c1", "2026-12-10T11:00:00+05:45"), null);
  assert.equal(findUpcomingAppointment(rows, "c9", "2026-12-10T10:00:00+05:45"), null);
  assert.equal(findUpcomingAppointment(rows, "", "2026-12-10T10:00:00+05:45"), null);
});

test("edit keeps the current time for a notes-only change; reschedule needs a new one", () => {
  const base = { isReschedule: false, originalIso: "o", selectedIso: "o", timeInputsChanged: false, slotsLoading: false, originalInSlots: false };
  assert.equal(changeTimeState(base), "keep");
  assert.equal(changeTimeState({ ...base, selectedIso: "" }), "keep");
  assert.equal(changeTimeState({ ...base, selectedIso: "n" }), "new");
  assert.equal(changeTimeState({ ...base, timeInputsChanged: true, slotsLoading: true }), "checking");
  assert.equal(changeTimeState({ ...base, timeInputsChanged: true, originalInSlots: true }), "keep");
  assert.equal(changeTimeState({ ...base, timeInputsChanged: true }), "doesnt-fit");
  assert.equal(changeTimeState({ ...base, timeInputsChanged: true, dateChanged: true }), "pick");
  assert.equal(changeTimeState({ ...base, isReschedule: true }), "pick");
  assert.equal(changeTimeState({ ...base, isReschedule: true, selectedIso: "n" }), "new");
});

test("doesn't-fit message names the current time and the new length", () => {
  assert.equal(doesntFitMessage("2026-12-10T14:00:00+05:45", 60), "14:00 doesn't fit 1 h. Pick a new time.");
  assert.equal(doesntFitMessage("2026-12-10T14:00:00+05:45", 45), "14:00 doesn't fit 45 min. Pick a new time.");
  assert.equal(doesntFitMessage("2026-12-10T14:00:00+05:45", 90), "14:00 doesn't fit 1 h 30 min. Pick a new time.");
});
