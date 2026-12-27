import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  bookButtonLabel,
  checkStatusLine,
  clinicDateKey,
  clinicIso,
  clinicMinutes,
  lengthLabel,
  moveEnd,
  moveStart,
  newOverlapsSince,
  parseClockInput,
  scheduleOverlapMarks,
  type BookingCheck,
} from "./booking-check";

const base: BookingCheck = {
  result: "free",
  interval: { startsAtIso: "2026-12-21T14:05:00+05:45", endsAtIso: "2026-12-21T14:50:00+05:45", durationMinutes: 45, bufferMinutes: 10 },
  flags: { overlap: false, cleanupOnly: false, outsideHours: false, pastTime: false, possibleDuplicate: false },
  overlaps: [], warnings: [], checkedAtIso: "2026-12-20T08:00:00Z",
};
const overlap = (id: string, extra: Partial<BookingCheck["overlaps"][number]> = {}) => ({
  appointmentId: id, clientLabel: "M33", clientName: "Maya T.", startsAtIso: "2026-12-21T14:00:00+05:45", endsAtIso: "2026-12-21T14:15:00+05:45",
  cleanupEndsAtIso: "2026-12-21T14:25:00+05:45", overlapMinutes: 10, cleanupOnly: false, sameStart: false, sameClient: false, status: "Scheduled", otherLocation: false, ...extra,
});

test("Book button states the result", () => {
  assert.equal(bookButtonLabel(null), "Book");
  assert.equal(bookButtonLabel({ result: "free" }), "Book");
  assert.equal(bookButtonLabel({ result: "cleanup_overlap" }), "Book");
  assert.equal(bookButtonLabel({ result: "overlap" }), "Book with overlap");
  assert.equal(bookButtonLabel({ result: "outside_hours" }), "Book outside hours");
  assert.equal(bookButtonLabel({ result: "overlap" }, "Save change"), "Save change with overlap");
});

test("one-line status follows doc 62 §3", () => {
  assert.deepEqual(checkStatusLine(base), { tone: "free", text: "Free · 14:05–14:50" });
  assert.equal(checkStatusLine({ ...base, result: "overlap", overlaps: [overlap("a")] }).text, "Overlaps M33 (14:00–14:15) by 10 min");
  const same = checkStatusLine({ ...base, result: "overlap", overlaps: [overlap("a", { sameStart: true })] });
  assert.equal(same.text, "Same time as M33"); assert.equal(same.strong, true);
  assert.equal(checkStatusLine({ ...base, result: "outside_hours", warnings: [{ code: "OUTSIDE_HOURS", message: "After Dr. Sharma's hours (17:00)" }] }).text, "After Dr. Sharma's hours (17:00)");
  assert.match(checkStatusLine({ ...base, result: "cleanup_overlap", overlaps: [overlap("a", { cleanupOnly: true, overlapMinutes: 5 })] }).text, /Cleanup time overlaps M33 by 5 min/);
  assert.equal(checkStatusLine({ ...base, flags: { ...base.flags, pastTime: true } }).text, "This time has passed");
});

test("clinic time helpers use Kathmandu time and 5-minute steps", () => {
  assert.equal(clinicMinutes("2026-12-21T08:20:00Z"), 14 * 60 + 5);
  assert.equal(clinicDateKey("2026-12-20T18:20:00Z"), "2026-12-21");
  assert.equal(clinicIso("2026-12-21", 14 * 60 + 5), "2026-12-21T14:05:00+05:45");
  assert.equal(parseClockInput("14:05"), 845);
  assert.equal(parseClockInput("1405"), 845);
  assert.equal(parseClockInput("9"), 540);
  assert.equal(parseClockInput("25:00"), null);
  assert.equal(parseClockInput("2pm"), null);
  assert.equal(lengthLabel(45), "45 min");
  assert.equal(lengthLabel(90), "1 h 30 min");
  // Moving Start keeps the length; End stays after Start.
  assert.deepEqual(moveStart(600, 645, 612), { start: 610, end: 655 });
  assert.deepEqual(moveEnd(600, 598), { start: 600, end: 605 });
});

test("the post-save heads-up lists only overlaps that were not seen before saving", () => {
  const seen = { ...base, overlaps: [overlap("a")] };
  assert.deepEqual(newOverlapsSince(seen, { ...base, overlaps: [overlap("a"), overlap("b"), overlap("c", { cleanupOnly: true })] }).map((item) => item.appointmentId), ["b"]);
  assert.deepEqual(newOverlapsSince(seen, undefined), []);
});

test("schedule marks overlapping same-doctor visits; cleanup-only is lighter; closed visits ignored", () => {
  const visit = (id: string, start: string, end: string, extra = {}) => ({ id, providerId: "p1", startsAtIso: start, endsAtIso: end, bufferMinutes: 10, status: "Scheduled", ...extra });
  const marks = scheduleOverlapMarks([
    visit("a", "2026-12-21T08:00:00Z", "2026-12-21T08:30:00Z"),
    visit("b", "2026-12-21T08:15:00Z", "2026-12-21T08:45:00Z"),
    visit("c", "2026-12-21T08:50:00Z", "2026-12-21T09:00:00Z"),
    visit("d", "2026-12-21T08:00:00Z", "2026-12-21T08:30:00Z", { providerId: "p2" }),
    visit("e", "2026-12-21T08:00:00Z", "2026-12-21T08:30:00Z", { status: "Cancelled" }),
  ]);
  assert.equal(marks.get("a")?.kind, "overlap");
  assert.equal(marks.get("b")?.kind, "overlap");
  assert.equal(marks.get("c")?.kind, "cleanup");
  assert.equal(marks.has("d"), false);
  assert.equal(marks.has("e"), false);
});

test("Start/End fields use − / + in 5-minute steps and show the length as text", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { TimeRangeFields, BookingCheckStatus } = await import("../components/workspace/booking-time-fields");
    const html = renderToStaticMarkup(createElement(TimeRangeFields, { start: 845, end: 890, onChange: () => undefined }));
    assert.match(html, /Start 5 minutes earlier/);
    assert.match(html, /End 5 minutes later/);
    assert.match(html, /value="14:05"/);
    assert.match(html, /value="14:50"/);
    assert.match(html, /45 min/);
    const status = renderToStaticMarkup(createElement(BookingCheckStatus, {
      check: { ...base, result: "overlap", overlaps: [overlap("a")], suggestions: [{ kind: "start_after", label: "Start after M33 (14:25)", startsAtIso: "x", endsAtIso: "y" }] },
      loading: false, error: null, onApply: () => undefined,
    }));
    assert.match(status, /Overlaps M33/);
    assert.match(status, /Start after M33 \(14:25\)/);
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});
