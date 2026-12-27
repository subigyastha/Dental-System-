import assert from "node:assert/strict";
import test from "node:test";
import type { RankedBookingSlot } from "./booking-availability";
import { bookingTimeList, buildPastAppointmentRequest, isPastSlot, pastConfirmMessage } from "./past-booking";

const slot = (time: string, extra: Partial<RankedBookingSlot> = {}): RankedBookingSlot => ({
  slotId: time, startsAtIso: `2026-12-10T${time}:00+05:45`, time, timeLabel: time, dateKey: "2026-12-10", rank: 1, rankReason: "later", recommended: false, past: false, ...extra,
});

test("time list puts flagged past times first, then free future times", () => {
  const list = bookingTimeList({ pastSlots: [slot("09:00", { past: true, rankReason: "past" }), slot("09:15", { rankReason: "past" })], recommended: [slot("14:00", { recommended: true })], later: [slot("15:00")] });
  assert.deepEqual(list.map((item) => [item.time, item.past]), [["09:00", true], ["09:15", true], ["14:00", false], ["15:00", false]]);
  assert.deepEqual(bookingTimeList(null), []);
  assert.deepEqual(bookingTimeList({ recommended: [slot("14:00")], later: [] }).map((item) => item.time), ["14:00"]);
});

test("a time counts as past when flagged or already started", () => {
  const now = new Date("2026-12-10T10:00:00+05:45");
  assert.equal(isPastSlot(slot("11:00"), now), false);
  assert.equal(isPastSlot(slot("10:00"), now), true);
  assert.equal(isPastSlot(slot("12:00", { past: true }), now), true);
});

test("past confirm message names the date and time in clinic time", () => {
  assert.equal(pastConfirmMessage("2026-12-10T03:15:00.000Z"), "This time has passed (Thu 10 Dec, 09:00). Log it as a past booking?");
});

test("past booking request follows the S6 contract", () => {
  const now = new Date("2026-12-10T12:00:00+05:45");
  const base = { clientId: "c1", locationId: "l1", providerId: "p1", serviceId: "s1", durationMinutes: 45, startsAtIso: "2026-12-10T09:00:00+05:45" };
  assert.deepEqual(buildPastAppointmentRequest({ ...base, outcome: "Completed", reason: "ignored", notes: " note " }, now),
    { ...base, outcome: "Completed", notes: "note" });
  assert.deepEqual(buildPastAppointmentRequest({ ...base, serviceId: undefined, customProcedureName: " Polish ", outcome: "NoShow", reason: "Did not come" }, now),
    { clientId: "c1", locationId: "l1", providerId: "p1", customProcedureName: "Polish", durationMinutes: 45, startsAtIso: base.startsAtIso, outcome: "NoShow", reason: "Did not come" });
  assert.throws(() => buildPastAppointmentRequest({ ...base, outcome: "Cancelled" }, now), /reason/);
  assert.throws(() => buildPastAppointmentRequest({ ...base, outcome: "" }, now), /what happened/);
  assert.throws(() => buildPastAppointmentRequest({ ...base, clientId: "", outcome: "Completed" }, now), /client/);
  assert.throws(() => buildPastAppointmentRequest({ ...base, durationMinutes: 40, outcome: "Completed" }, now), /steps of 15/);
  assert.throws(() => buildPastAppointmentRequest({ ...base, startsAtIso: "2026-12-10T13:00:00+05:45", outcome: "Completed" }, now), /not passed/);
});

import { chooseUpcomingNotice } from "./upcoming-booking";
import { bookingDateLimits, isBeyondBookingLimit } from "./booking-window";

test("upcoming strip: a booking on the chosen day warns, another day informs, else the open follow-up", () => {
  const followup = { id: "t1", dueAtIso: "2026-12-15T00:00:00+05:45", dateOnly: true, reason: "Check healing" };
  assert.deepEqual(chooseUpcomingNotice({ upcomingVisitAtIso: "2026-12-10T04:15:00.000Z", upcomingFollowup: followup }, "2026-12-10"), { kind: "same-day", atIso: "2026-12-10T04:15:00.000Z" });
  assert.equal(chooseUpcomingNotice({ upcomingVisitAtIso: "2026-12-12T04:15:00.000Z" }, "2026-12-10")?.kind, "other-day");
  // 23:30 UTC on 9 Dec is 10 Dec 05:15 in Kathmandu: still the same clinic day.
  assert.equal(chooseUpcomingNotice({ upcomingVisitAtIso: "2026-12-09T23:30:00.000Z" }, "2026-12-10")?.kind, "same-day");
  assert.deepEqual(chooseUpcomingNotice({ upcomingVisitAtIso: null, upcomingFollowup: followup }, "2026-12-10"), { kind: "followup", dueAtIso: followup.dueAtIso, dateOnly: true, taskId: "t1" });
  assert.equal(chooseUpcomingNotice({ upcomingVisitAtIso: null, upcomingFollowup: null }, "2026-12-10"), null);
  assert.equal(chooseUpcomingNotice(null, "2026-12-10"), null);
});

test("bookings open 60 days ahead and past bookings reach 30 days back", () => {
  assert.deepEqual(bookingDateLimits("2026-12-10"), { min: "2026-11-10", max: "2027-02-08" });
  assert.equal(isBeyondBookingLimit("2027-02-08", "2026-12-10"), false);
  assert.equal(isBeyondBookingLimit("2027-02-09", "2026-12-10"), true);
  assert.equal(isBeyondBookingLimit("", "2026-12-10"), false);
});
