import assert from "node:assert/strict";
import test from "node:test";
import { appointmentStatusLabel, getPrimaryAppointmentAction, isOpenAppointment } from "./appointment-workflow";

test("the daily flow is Booked → Confirmed → Completed with no check-in or start step", () => {
  assert.equal(getPrimaryAppointmentAction("Scheduled")?.status, "Confirmed");
  assert.equal(getPrimaryAppointmentAction("Confirmed")?.status, "Completed");
  // Old rows read and act as Confirmed.
  assert.equal(getPrimaryAppointmentAction("CheckedIn")?.status, "Completed");
  assert.equal(getPrimaryAppointmentAction("InProgress")?.status, "Completed");
  for (const status of ["Completed", "Cancelled", "NoShow", "Rescheduled", "FollowUpRequired"] as const) {
    assert.equal(getPrimaryAppointmentAction(status), null);
  }
  for (const status of ["Scheduled", "Confirmed", "CheckedIn", "InProgress"] as const) assert.equal(isOpenAppointment(status), true);
  assert.equal(isOpenAppointment("Completed"), false);
});

test("status labels never say Check in or In progress", () => {
  assert.equal(appointmentStatusLabel("Scheduled"), "Booked");
  assert.equal(appointmentStatusLabel("CheckedIn"), "Confirmed");
  assert.equal(appointmentStatusLabel("InProgress"), "Confirmed");
  assert.equal(appointmentStatusLabel("NoShow"), "No-show");
});
