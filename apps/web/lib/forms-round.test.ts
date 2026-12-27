import assert from "node:assert/strict";
import test from "node:test";
import { createDelayedSend, UNDO_WINDOW_MS } from "./delayed-send";
import { addMonthsToDateKey, defaultCallPreset, followupCallPresets, safetyNetDate, visitFollowupPresets } from "./followup-presets";
import { completeNote, nextFollowupProblem, saveNextFollowup, saveWhatNext, whatNextProblem } from "./next-followup";

const at = (iso: string) => new Date(iso);

function fakeTimers(start = 0) {
  let now = start;
  let nextId = 1;
  const queue = new Map<number, { at: number; callback: () => void }>();
  return {
    timers: {
      setTimeout: (callback: () => void, ms: number) => { const id = nextId++; queue.set(id, { at: now + ms, callback }); return id; },
      clearTimeout: (id: unknown) => { queue.delete(id as number); },
      now: () => now,
    },
    advance(ms: number) {
      now += ms;
      for (const [id, entry] of [...queue]) if (entry.at <= now) { queue.delete(id); entry.callback(); }
    },
    pending: () => queue.size,
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("follow-up presets: same-day first, passed ones hidden", () => {
  const morning = followupCallPresets(at("2026-12-10T10:05:00+05:45"));
  assert.deepEqual(morning.slice(0, 3).map((p) => [p.key, p.date, p.time]), [
    ["in-2-hours", "2026-12-10", "12:15"], ["this-evening", "2026-12-10", "17:00"], ["tomorrow", "2026-12-11", undefined],
  ]);
  const evening = followupCallPresets(at("2026-12-10T17:00:00+05:45")).map((p) => p.key);
  assert.equal(evening.includes("this-evening"), false);
  assert.equal(evening[0], "in-2-hours");
  const late = followupCallPresets(at("2026-12-10T22:30:00+05:45")).map((p) => p.key);
  assert.equal(late.includes("in-2-hours"), false);
  assert.equal(late[0], "tomorrow");
});

test("no-answer default is In 2 hours before 15:00, otherwise Tomorrow; answered is 1 week", () => {
  assert.equal(defaultCallPreset("no_answer", at("2026-12-10T14:59:00+05:45")), "in-2-hours");
  assert.equal(defaultCallPreset("no_answer", at("2026-12-10T15:00:00+05:45")), "tomorrow");
  assert.equal(defaultCallPreset("reached", at("2026-12-10T09:00:00+05:45")), "1-week");
  assert.equal(safetyNetDate(at("2026-12-10T23:50:00+05:45")), "2026-12-11");
});

test("visit presets count from the visit date and drop dates already passed", () => {
  const now = at("2026-12-10T12:00:00+05:45");
  assert.deepEqual(visitFollowupPresets("2026-12-10", now).map((p) => p.date), ["2026-12-17", "2026-12-24", "2027-01-10", "2027-03-10", "2027-06-10"]);
  assert.deepEqual(visitFollowupPresets("2026-11-20", now).map((p) => p.key), ["1-month", "3-months", "6-months"]);
  assert.equal(addMonthsToDateKey("2027-01-31", 1), "2027-02-28");
});

test("undo inside the window sends nothing; after 10 s it sends once", async () => {
  const clock = fakeTimers();
  const sent: string[] = [];
  const sender = createDelayedSend<string>({ send: async (value) => { sent.push(value); }, timers: clock.timers });
  sender.start("a");
  clock.advance(UNDO_WINDOW_MS - 1);
  assert.equal(sender.remainingMs(), 1);
  assert.equal(sender.undo(), true);
  clock.advance(5_000);
  await settle();
  assert.deepEqual(sent, []);
  assert.equal(sender.state, "idle");

  sender.start("b");
  clock.advance(UNDO_WINDOW_MS);
  await settle();
  assert.deepEqual(sent, ["b"]);
  assert.equal(sender.state, "sent");
  assert.equal(sender.undo(), false);
});

test("flush sends at once (drawer closed / page hidden) and only once", async () => {
  const clock = fakeTimers();
  let calls = 0;
  const sender = createDelayedSend<string>({ send: async () => { calls += 1; }, timers: clock.timers });
  sender.start("x");
  await Promise.all([sender.flush(), sender.flush()]);
  clock.advance(UNDO_WINDOW_MS);
  await settle();
  assert.equal(calls, 1);
  assert.equal(clock.pending(), 0);
});

test("a failed send keeps the payload so Try again re-sends the same request", async () => {
  const clock = fakeTimers();
  const payloads: Array<{ id: string }> = [];
  let fail = true;
  const sender = createDelayedSend<{ id: string }>({ send: async (value) => { payloads.push(value); if (fail) throw new Error("offline"); }, timers: clock.timers });
  sender.start({ id: "req-1" });
  await sender.flush();
  assert.equal(sender.state, "failed");
  fail = false;
  await sender.flush();
  assert.equal(sender.state, "sent");
  assert.deepEqual(payloads.map((p) => p.id), ["req-1", "req-1"]);
});

test("next follow-up step is required and No follow-up keeps its reason", () => {
  assert.match(nextFollowupProblem(null)!, /Choose/);
  assert.match(nextFollowupProblem({ kind: "none", reason: " " })!, /why/);
  assert.equal(nextFollowupProblem({ kind: "book" }), null);
  assert.equal(completeNote({ kind: "none", reason: "Treatment finished" }), "No follow-up: Treatment finished");
  assert.equal(completeNote({ kind: "book" }), undefined);
  assert.match(whatNextProblem({ kind: "call", date: "", reason: "" })!, /when/);
});

test("Complete follow-ups use only the existing schedule and update actions", async () => {
  const now = at("2026-12-10T12:00:00+05:45");
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const fetchJson = async <T,>(path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return (path.startsWith("/followups/clients?") ? { items: [{ customerId: "c1", upcomingFollowup: { id: "t9", canManage: true } }] } : { ok: true }) as T;
  };
  await saveNextFollowup({ kind: "call", date: "2027-01-10", reason: "Check healing", note: "lower left" }, { clientId: "c1", appointmentId: "a1", requestId: "r1", fetchJson, now });
  await saveNextFollowup({ kind: "book" }, { clientId: "c1", appointmentId: "a1", requestId: "r2", fetchJson, now });
  await saveNextFollowup({ kind: "none", reason: "Treatment finished" }, { clientId: "c1", appointmentId: "a1", requestId: "r3", fetchJson, now });
  await saveWhatNext({ kind: "call", date: "2026-12-10", time: "17:00", reason: "Call to rebook" }, { clientId: "c1", requestId: "r4", fetchJson, now });
  await saveWhatNext({ kind: "none" }, { clientId: "c1", requestId: "r5", fetchJson, now });
  const bodies = calls.map((call) => call.init?.body ? JSON.parse(String(call.init.body)) : null);
  assert.equal(calls[0].path, "/followups/clients/c1/actions");
  assert.deepEqual(bodies[0], { action: "schedule", requestId: "r1", appointmentId: "a1", dueAtIso: "2027-01-09T18:15:00.000Z", dateOnly: true, reason: "Check healing — lower left" });
  assert.equal(bodies[1].reason, "Book next visit");
  assert.equal(bodies[1].dueAtIso, "2026-12-09T18:15:00.000Z");
  assert.equal(calls[3].path, "/followups/t9");
  assert.deepEqual(bodies[3], { status: "Done", outcome: "No follow-up: Treatment finished" });
  assert.deepEqual({ ...bodies[4], requestId: undefined }, { action: "schedule", requestId: undefined, dueAtIso: "2026-12-10T11:15:00.000Z", dateOnly: false, reason: "Call to rebook" });
  assert.equal(calls.length, 5, "No follow-up after Cancel sends nothing");
});

import { bookedOutcome, closeOpenFollowup } from "./followup-close";
import { orderTodayFollowups } from "./followup-work";

test("after booking, the open follow-up closes as Booked with the existing PATCH, retrying once", async () => {
  assert.equal(bookedOutcome("2026-12-12T04:15:00.000Z"), "Booked for Sat 12 Dec 10:00");
  const calls: string[] = [];
  let failures = 1;
  const fetchJson = async <T,>(path: string, init?: RequestInit) => {
    calls.push((init?.method ?? "GET") + " " + path + (init?.body ? " " + init.body : ""));
    if (init?.method === "PATCH" && failures-- > 0) throw new Error("network");
    return (path.startsWith("/followups/clients?") ? { items: [{ customerId: "c1", upcomingFollowup: { id: "t1", canManage: true } }] } : { ok: true }) as T;
  };
  const result = await closeOpenFollowup({ clientId: "c1", outcome: "Booked for Sat 12 Dec 10:00", fetchJson });
  assert.deepEqual({ closed: result.closed, taskId: result.taskId, attempts: result.attempts }, { closed: true, taskId: "t1", attempts: 2 });
  assert.deepEqual(calls, [
    "GET /followups/clients?view=all&customerId=c1",
    'PATCH /followups/t1 {"status":"Done","outcome":"Booked for Sat 12 Dec 10:00"}',
    'PATCH /followups/t1 {"status":"Done","outcome":"Booked for Sat 12 Dec 10:00"}',
  ]);
});

test("closing uses a known task id, skips clients with nothing open, and gives up after one retry", async () => {
  const seen: string[] = [];
  const ok = async <T,>(path: string) => { seen.push(path); return { items: [{ customerId: "c1", upcomingFollowup: null }] } as T; };
  assert.equal((await closeOpenFollowup({ clientId: "c1", outcome: "x", taskId: "t7", fetchJson: ok })).closed, true);
  assert.deepEqual(seen, ["/followups/t7"]);
  assert.deepEqual(await closeOpenFollowup({ clientId: "c1", outcome: "x", fetchJson: ok }), { closed: false, taskId: null, attempts: 1 });
  const down = async <T,>(): Promise<T> => { throw new Error("offline"); };
  const failed = await closeOpenFollowup({ clientId: "c1", outcome: "x", taskId: "t7", fetchJson: down });
  assert.equal(failed.closed, false);
  assert.equal(failed.attempts, 2);
});

test("Today list puts timed items first, in time order", () => {
  const items = [
    { id: "day-a", dueAtIso: "2026-12-09T18:15:00.000Z", dateOnly: true },
    { id: "17:00", dueAtIso: "2026-12-10T11:15:00.000Z", dateOnly: false },
    { id: "day-b", dueAtIso: "2026-12-09T18:15:00.000Z", dateOnly: null },
    { id: "12:15", dueAtIso: "2026-12-10T06:30:00.000Z", dateOnly: false },
  ];
  assert.deepEqual(orderTodayFollowups(items).map((item) => item.id), ["12:15", "17:00", "day-a", "day-b"]);
});
