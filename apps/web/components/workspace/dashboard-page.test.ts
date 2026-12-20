import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  TodayAppointmentList,
  TodayFollowupList,
  todayActionLabel,
  todayAppointments,
  todayFollowups,
  todayOverlaps,
} from "./dashboard-page";
import type { FollowupWorkTask } from "./followup-work-queue";
import type { Appointment, AppointmentStatus } from "@/lib/domain";

const appointment = (id: string, startsAtIso: string, status: AppointmentStatus): Appointment => ({
  id, organizationId: "org-1", customerId: `client-${id}`, providerId: "provider-1", serviceIds: [],
  startsAtIso, durationMinutes: 30, bufferMinutes: 0, status, priority: "Normal", chair: "", notes: "",
  communicationState: "Unconfirmed", clientSummary: { id: `client-${id}`, name: `Client ${id}` },
  providerSummary: { id: "provider-1", name: "Dr Rai", color: "#000" },
});

const task = (id: string, dueAtIso: string, extra: Partial<FollowupWorkTask> = {}): FollowupWorkTask => ({
  id, customerId: `client-${id}`, appointmentId: null, type: "Recall", status: "Open", summary: "Recall",
  nextAction: "Call", dueAtIso, updatedAtIso: dueAtIso, canManage: true,
  client: { name: `Client ${id}`, phone: "9800000000", code: null }, visit: null, lastResponse: null, ...extra,
});

test("Today lists what is still to come in time order and counts the day", () => {
  const groups = todayAppointments([
    appointment("b", "2026-12-10T06:00:00.000Z", "Confirmed"),
    appointment("a", "2026-12-10T04:00:00.000Z", "CheckedIn"),
    appointment("c", "2026-12-10T03:00:00.000Z", "Completed"),
    appointment("d", "2026-12-10T05:00:00.000Z", "Cancelled"),
  ]);
  assert.deepEqual(groups.upcoming.map((item) => item.id), ["a", "b"]);
  assert.deepEqual(groups.done.map((item) => item.id), ["c"]);
  assert.deepEqual(groups.counts, { booked: 3, toCome: 2, confirmed: 2, done: 1 });
});

test("status steps are short labels that open the details drawer", () => {
  assert.equal(todayActionLabel("Scheduled"), "Confirm");
  assert.equal(todayActionLabel("Confirmed"), "Complete");
  assert.equal(todayActionLabel("CheckedIn"), "Complete");
  assert.equal(todayActionLabel("Completed"), "Open");

  const html = renderToStaticMarkup(createElement(TodayAppointmentList, {
    upcoming: [appointment("a", "2026-12-10T04:15:00.000Z", "Confirmed")],
    done: [], canBook: true, onBook: () => undefined, onOpen: () => undefined,
  }));
  assert.match(html, /Client a/);
  assert.match(html, /Complete/);
  assert.doesNotMatch(html, /Check in/);
  assert.match(html, /10:00/);
});

test("an empty day offers booking", () => {
  const html = renderToStaticMarkup(createElement(TodayAppointmentList, {
    upcoming: [], done: [], canBook: true, onBook: () => undefined, onOpen: () => undefined,
  }));
  assert.match(html, /No appointments today/);
  assert.match(html, /Book appointment/);
});

test("follow-ups due now put timed ones first, then whole-day, then overdue", () => {
  const items = todayFollowups(
    [
      task("whole-day", "2026-12-09T18:15:00.000Z", { dateOnly: true }),
      task("late", "2026-12-10T09:00:00.000Z", { dateOnly: false }),
      task("early", "2026-12-10T04:00:00.000Z", { dateOnly: false }),
      task("done", "2026-12-10T05:00:00.000Z", { dateOnly: false, status: "Done" }),
    ],
    [task("old", "2026-12-08T04:00:00.000Z", { dateOnly: false })],
  );
  assert.deepEqual(items.map((item) => item.id), ["early", "late", "whole-day", "old"]);
  assert.deepEqual(items.map((item) => item.overdue), [false, false, false, true]);
});

test("follow-up rows offer Log and Book only to staff who can act on them", () => {
  const items = todayFollowups([task("mine", "2026-12-10T04:00:00.000Z", { dateOnly: false })], [task("other", "2026-12-08T04:00:00.000Z", { canManage: false })]);
  const html = renderToStaticMarkup(createElement(TodayFollowupList, { items, hasMore: true, onLog: () => undefined, onBook: () => undefined }));
  assert.equal(html.match(/>Log</g)?.length, 1);
  assert.equal(html.match(/>Book</g)?.length, 1);
  assert.match(html, /Overdue/);
  assert.match(html, /href="tel:9800000000"/);
  assert.match(html, /href="\/followups"/);
});

test("Today lists same-doctor overlaps once per pair; cleanup-only and other doctors are not listed", () => {
  const items = todayOverlaps([
    appointment("a", "2026-12-10T08:15:00.000Z", "Scheduled"),
    appointment("b", "2026-12-10T08:30:00.000Z", "Confirmed"),
    appointment("c", "2026-12-10T08:45:00.000Z", "Scheduled"),
    { ...appointment("d", "2026-12-10T08:15:00.000Z", "Scheduled"), providerId: "provider-2" },
    appointment("e", "2026-12-10T08:20:00.000Z", "Cancelled"),
  ]);
  assert.deepEqual(items.map((item) => item.ids), [["a", "b"], ["b", "c"]]);
  assert.match(items[0].label, /Client a 14:00 and Client b 14:15/);
});

test("tapping a row's name opens the visit", () => {
  const html = renderToStaticMarkup(createElement(TodayAppointmentList, {
    upcoming: [appointment("a", "2026-12-10T04:15:00.000Z", "Scheduled")],
    done: [], canBook: true, onBook: () => undefined, onOpen: () => undefined,
  }));
  assert.match(html, /<button[^>]*>Client a<\/button>/);
  assert.match(html, /Booked/);
});
