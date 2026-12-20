import assert from "node:assert/strict";
import test from "node:test";

import { BadRequestException } from "@nestjs/common";

import {
  busyMinutes,
  displayAppointmentStatus,
  findOverlaps,
  normalizeStaffBookingTime,
} from "./booking-time";
import {
  evaluateStaffBooking,
  freeGaps,
  type DayVisit,
} from "./staff-booking-check";

// 2030-01-01 in Nepal (+05:45). Local 14:00 = 08:15Z.
const at = (local: string) => new Date(`2030-01-01T${local}:00+05:45`);
const dateKey = "2030-01-01";
const now = new Date("2029-12-31T00:00:00.000Z");
const context = {
  providerName: "Dr. Sharma",
  availability: [{ startsAtLocal: "09:00", endsAtLocal: "17:00", bufferMinutes: 10 }],
  recurringBlocks: [{ startsAtLocal: "13:00", endsAtLocal: "13:30", reason: "Lunch" }],
  blockedTimes: [],
};
function visit(id: string, start: string, end: string, extra: Partial<DayVisit> = {}): DayVisit {
  return {
    id,
    startsAt: at(start),
    endsAt: at(end),
    bufferMinutes: 0,
    status: "Scheduled",
    locationId: "location-a",
    customerId: `client-${id}`,
    customer: { fullName: `Client ${id}`, patientCode: id.toUpperCase() },
    ...extra,
  };
}
function check(start: string, end: string, visits: DayVisit[], extra: Partial<Parameters<typeof evaluateStaffBooking>[0]> = {}) {
  return evaluateStaffBooking({
    dateKey,
    providerId: "provider-a",
    locationId: "location-a",
    startsAt: at(start),
    endsAt: at(end),
    bufferMinutes: 0,
    now,
    context,
    visits,
    clientVisitsElsewhere: [],
    foreignHolds: [],
    canSeeLocation: () => true,
    include: { suggestions: true, dayBlocks: true },
    ...extra,
  });
}

test("an overlap is reported with its minutes and fixes, never refused", () => {
  const result = check("14:05", "14:50", [visit("m33", "14:00", "14:15")]);
  assert.equal(result.result, "overlap");
  assert.equal(result.overlaps[0].overlapMinutes, 10);
  assert.equal(result.overlaps[0].clientLabel, "M33");
  const kinds = result.suggestions?.map((item) => item.kind);
  assert.ok(kinds?.includes("start_after"));
  const startAfter = result.suggestions?.find((item) => item.kind === "start_after");
  assert.equal(startAfter?.startsAtIso, at("14:15").toISOString());
  assert.equal(startAfter?.label, "Start after M33 (14:15)");
});

test("back-to-back (end = next start) is free", () => {
  const result = check("14:15", "14:45", [visit("m33", "14:00", "14:15")]);
  assert.equal(result.result, "free");
  assert.deepEqual(result.overlaps, []);
});

test("only the cleanup time touching is a cleanup-only overlap", () => {
  const result = check("14:20", "14:45", [visit("m33", "14:00", "14:15", { bufferMinutes: 10 })]);
  assert.equal(result.result, "cleanup_overlap");
  assert.equal(result.overlaps[0].cleanupOnly, true);
  assert.equal(result.overlaps[0].overlapMinutes, 5);
});

test("same client, same doctor and same start is a possible duplicate", () => {
  const result = check("14:00", "14:30", [visit("m33", "14:00", "14:15", { customerId: "client-x" })], {
    clientId: "client-x",
  });
  assert.equal(result.flags.possibleDuplicate, true);
  assert.ok(result.warnings.some((item) => item.code === "POSSIBLE_DUPLICATE"));
  assert.equal(result.overlaps[0].sameStart, true);
});

test("outside hours, a break and a day off are warnings, not errors", () => {
  const late = check("16:45", "17:30", []);
  assert.equal(late.result, "outside_hours");
  assert.equal(late.warnings[0].message, "After Dr. Sharma's hours (17:00)");
  const move = late.suggestions?.find((item) => item.kind === "next_working_time");
  assert.equal(move?.label, "Move to 16:15");
  const lunch = check("13:15", "13:45", []);
  assert.ok(lunch.warnings.some((item) => item.code === "IN_BREAK"));
  const off = check("10:00", "10:30", [], { context: { ...context, availability: [] } });
  assert.equal(off.warnings[0].code, "DAY_OFF");
});

test("the client being with another doctor is a warning", () => {
  const result = check("14:00", "14:30", [], {
    clientId: "client-x",
    clientVisitsElsewhere: [{ ...visit("m33", "14:00", "14:30"), providerId: "provider-b", providerName: "Dr. KC" }],
  });
  assert.equal(result.result, "free");
  assert.equal(result.warnings[0].code, "CLIENT_BUSY");
  assert.equal(result.warnings[0].message, "M33 is with Dr. KC 14:00–14:30");
});

test("visits at a location the user cannot see hide the client", () => {
  const result = check("14:05", "14:20", [visit("m33", "14:00", "14:15", { locationId: "location-b" })], {
    canSeeLocation: () => false,
  });
  assert.equal(result.overlaps[0].clientLabel, null);
  assert.equal(result.overlaps[0].otherLocation, true);
  assert.equal(result.dayBlocks?.visits[0].label, null);
});

test("shorten-to-fit and end-before use the next visit's start", () => {
  const result = check("14:00", "14:45", [visit("next", "14:30", "15:00")]);
  const shorten = result.suggestions?.find((item) => item.kind === "shorten_to_fit");
  assert.equal(shorten?.endsAtIso, at("14:30").toISOString());
  assert.equal(shorten?.label, "Shorten to fit (30 min)");
  const before = result.suggestions?.find((item) => item.kind === "end_before");
  assert.equal(before?.startsAtIso, at("13:45").toISOString());
});

test("day blocks list hours, breaks and visits for the strip", () => {
  const result = check("10:00", "10:30", [visit("m33", "14:00", "14:15", { bufferMinutes: 5 })]);
  assert.equal(result.dayBlocks?.workingHours[0].startsAtIso, at("09:00").toISOString());
  assert.equal(result.dayBlocks?.breaks[0].reason, "Lunch");
  assert.equal(result.dayBlocks?.visits[0].cleanupEndsAtIso, at("14:20").toISOString());
});

test("free gaps come from the union of busy intervals, so overlaps make no negative gaps", () => {
  const gaps = freeGaps(dateKey, context, [visit("a", "10:00", "11:00"), visit("b", "10:30", "10:45")]);
  assert.deepEqual(
    gaps.map((gap) => [gap.start.toISOString(), gap.end.toISOString()]),
    [
      [at("09:00").toISOString(), at("10:00").toISOString()],
      [at("11:00").toISOString(), at("13:00").toISOString()],
      [at("13:30").toISOString(), at("17:00").toISOString()],
    ],
  );
  assert.equal(busyMinutes([{ start: 0, end: 60 }, { start: 30, end: 45 }, { start: 90, end: 100 }]), 70);
});

test("findOverlaps is half-open and symmetric", () => {
  const a = { id: "a", startsAt: at("10:00"), endsAt: at("10:30"), bufferMinutes: 0 };
  assert.equal(findOverlaps({ startsAt: at("10:30"), endsAt: at("11:00"), bufferMinutes: 0 }, [a]).length, 0);
  assert.equal(findOverlaps({ startsAt: at("09:30"), endsAt: at("10:00"), bufferMinutes: 0 }, [a]).length, 0);
  assert.equal(findOverlaps({ startsAt: at("10:25"), endsAt: at("11:00"), bufferMinutes: 0 }, [a])[0].overlapMinutes, 5);
});

test("staff time rules: 5-min steps, 5-1440 min, no midnight crossing", () => {
  const ok = normalizeStaffBookingTime({ startsAtIso: at("14:05").toISOString(), endsAtIso: at("14:15").toISOString() });
  assert.equal(ok.durationMinutes, 10);
  assert.equal(ok.dateKey, dateKey);
  const full = normalizeStaffBookingTime({ startsAtIso: at("00:00").toISOString(), durationMinutes: 1440 });
  assert.equal(full.durationMinutes, 1440);
  for (const input of [
    { startsAtIso: at("14:03").toISOString(), endsAtIso: at("14:15").toISOString() },
    { startsAtIso: at("14:00").toISOString(), endsAtIso: at("14:00").toISOString() },
    { startsAtIso: at("14:00").toISOString(), endsAtIso: at("13:00").toISOString() },
    { startsAtIso: at("14:00").toISOString(), endsAtIso: at("14:07").toISOString() },
    { startsAtIso: at("23:30").toISOString(), endsAtIso: new Date(at("23:30").getTime() + 60 * 60_000).toISOString() },
    { startsAtIso: at("14:00").toISOString(), endsAtIso: at("14:30").toISOString(), durationMinutes: 20 },
    { startsAtIso: "nonsense", endsAtIso: at("14:30").toISOString() },
    { startsAtIso: at("14:00").toISOString() },
  ]) {
    assert.throws(
      () => normalizeStaffBookingTime(input),
      (error: unknown) =>
        error instanceof BadRequestException &&
        (error.getResponse() as { code?: string }).code === "INVALID_TIME",
    );
  }
});

test("old Checked-in and In-progress statuses read as Confirmed", () => {
  assert.equal(displayAppointmentStatus("CheckedIn"), "Confirmed");
  assert.equal(displayAppointmentStatus("InProgress"), "Confirmed");
  assert.equal(displayAppointmentStatus("Completed"), "Completed");
});
