# 64. Time-based booking: data model, complications and API contract

Date: 2026-12-20. Status: **draft for owner review**. Nothing built.
Builds on [62](62-time-based-booking-plan.md) (the plan) and [63](63-handoff.md) §3 (the brief).

## 0. Two facts from the code that shape everything

1. **There is no public or website booking endpoint today.** Every booking route needs a staff session. `booking_requests` is only a module switch for a future inbox. So "public stays strict" is a rule for code we have not written yet.
2. **Overlaps are blocked in three places, not one:**
   - the database constraint `Appointment_provider_time_no_overlap` (migration `20260719_000009`);
   - the service checks: `scheduling.getEffectiveSlotTiming` / `assertSlotAvailable` treat any other visit as "outside availability", and past booking has `assertProviderFree`;
   - holds: `assertNoCompetingHold` refuses a time another person is holding.

   All three must change for staff. Dropping the constraint alone changes nothing visible.

## 1. Appointment fields

| Field | Today | Proposed |
|---|---|---|
| `startsAt` | any minute, staff UI uses slot list | **5-min boundary** (Nepal time; +05:45 keeps 5-min marks aligned) |
| `endsAt` | `startsAt + durationMinutes` | sent by the client as **`endsAtIso`**; server checks it matches |
| `durationMinutes` | 15–1440, step 15 | **5–1440, step 5**; kept as a column (reports, reminders use it) |
| `bufferMinutes` (cleanup) | max(service buffer, working-hours window buffer) | same rule; **outside hours** (no window) falls back to max(service buffer, clinic `defaultBufferMinutes`) |
| `status` | unchanged | unchanged |
| overlap flag | — | **not stored; computed on read** (see below) |
| `bookedOutsideHours` | — | **not a column**; recorded in the audit entry at save, shown live from current hours |

**Overlap flag: computed, not stored.** A stored flag goes stale whenever the *other* visit is moved, cancelled, marked no-show or completed, and we would have to rewrite neighbours in every lifecycle path. Computing it is cheap: a doctor's day is a few dozen rows, already loaded for the schedule. Moving a visit then clears or updates everyone's Overlap marks automatically (62 §6).

**Overlap rules** (one helper used everywhere):

- Counted statuses: Scheduled, Confirmed, CheckedIn, InProgress. For past times (S6 log) also Completed. Never Cancelled, Rescheduled or NoShow.
- **Overlap:** `a.start < b.end && b.start < a.end` (half-open, so back-to-back is free).
- **Cleanup-only:** no overlap, but the ranges overlap once each side's buffer is added to its end.
- Same doctor across all locations of the clinic (as the constraint did today).
- The visit being edited is left out.

**Audit.** Actions stay `created` / `updated` / `rescheduled`. `newValue` gains `bookingFlags: { overlapWith: [ids], cleanupOnly, outsideHours, pastTime }` and the description reads "Booked with overlap" / "Booked outside hours" when set. The workflow event note gets the same words. This records who made the call and what they saw.

**Data-error checks in the database** (new, replace the old guard as the last line of defence):
`CHECK ("endsAt" > "startsAt" AND "durationMinutes" BETWEEN 5 AND 1440)`, added `NOT VALID` then validated.

## 2. Dropping the constraint while public booking stays strict

| Option | How | Verdict |
|---|---|---|
| A. Provider row lock + service check | Public confirm locks the `Provider` row (`FOR UPDATE`, already used) and checks overlaps and holds in the same transaction | **Recommended** |
| B. Partial constraint by booking source | Add `bookingSource`; keep the exclusion constraint `WHERE bookingSource = 'Public'` | Does not work |

Why B fails: exclusion constraints are symmetric and only compare rows that both match the `WHERE`. A public booking over a staff booking would pass, which is the case we care about. Making the constraint cover all rows blocks staff again.

Option A is safe because **every** booking path (staff and public) already takes the provider row lock, so bookings for one doctor run one at a time. Cost: the rule lives in code, so a future write path that forgets the lock could double-book. Mitigation: one shared `lockProviderAndReadDay()` helper and a test that every create path calls it.

Recommendation for D2: when the website form arrives, requests land in the Requests inbox and staff convert them (staff rules). If the owner later wants instant online booking, it uses option A plus holds.

## 3. Holds

- Kept, for public booking only. Tables and endpoints stay.
- Staff booking sends no `holdId` and never checks competing holds. A live public hold at that time shows as a warning (`HELD_ONLINE`), not a refusal.
- The web stops calling `POST /v1/booking/holds` (frontend task).

## 4. Slot generator

- `listProviderSlots` and `rankedAvailability` stay for public booking and for **suggestions** only.
- Staff start times are any 5-min mark; no slot list.
- Free gaps (phone free-time cards, "start after", "shorten to fit", "Dr. KC is free") come from the **union of real busy intervals** inside working hours, so overlaps never create negative gaps.

## 5. Complications and proposed fixes

| # | Complication | Fix |
|---|---|---|
| 1 | **Tests expecting 409**: `appointments.service.spec.ts:69` (constraint → 409), `past-appointment.service.spec.ts:221` (overlap blocks log), `booking-confirmation` integration `:151, :293` (`SLOT_UNAVAILABLE`), `booking-availability.service.spec.ts:250` (hold vs hold) | Rewrite the first three to "saved with overlap, reported". Hold-vs-hold stays (public). Add a public-path test that still refuses. |
| 2 | **`slotStartIntervalMinutes`** (5/10/15/20/30/60) | Keeps its meaning for public slots, suggestion steps and the schedule grid rows. It no longer limits staff start times. Settings label: "Online booking slot step". |
| 3 | **15-min rule** in `BookingProcedureDto` (`@Min(15) @IsDivisibleBy(15)`), `assertBookingProcedure`, `appointments.service.ts:816`, `scheduling.assertDurationMinutes`, and `Math.ceil(d/15)*15` defaults | All move to 5. Service presets round up to 5, not 15 (a 20-min service stays 20). |
| 4 | **No-show timing** | Already per visit (`endsAt + bufferMinutes`). No change; add a test with two overlapping visits. |
| 5 | **Reschedule history**: any time change today makes a new successor row (`Rescheduled` + `sourceAppointmentId`). One-tap fixes ("Start after M33") would create a chain of successors, and reminders/communications point at the old id | **Owner question Q3.** Proposed: a new in-place **time adjust** for Scheduled/Confirmed visits with no billing (audit keeps old and new times); keep reschedule-with-successor for "client asked to move" with a reason. |
| 6 | **Cache invalidation**: slot, grid and summary caches are cleared per doctor and date | Already called after every write. Add: the edited visit's old *and* new doctor and date (time adjust), and the past-log path. The check endpoint is never cached. |
| 7 | **Reports**: day summary `bookedMinutes` sums lengths, so overlaps count twice; `hasOpenCapacity` can say "full" when there is a gap | Use the union of busy intervals for load and open capacity. Visit counts and finance are per visit and unaffected. |
| 8 | **Schedule grid hides the second visit**: `listScheduleGridForDay` uses `.find()`, so only the first overlapping visit appears in a cell | Return all visits per cell (`appointments[]`) plus `overlapsWith` ids; keep `appointmentId` for one release so the current web keeps working. |
| 9 | **S6 past booking** refuses overlap (`assertProviderFree`) and checks holds | Save and return overlap info; Completed visits count for past times. Outcome rules unchanged. |
| 10 | **Follow-up close on booking** is done by the web after save (`closeOpenFollowup`, PATCH, retried once), not by the API | Unaffected by overlaps. Optional later: an atomic server-side close. Not in this slice. |
| 11 | **Idempotent replay with changed times**: the request hash covers start and length | Add `endsAtIso` to the hash, drop `holdId`. Same key + changed times → `409 IDEMPOTENCY_KEY_REUSED` (unchanged); the web makes a new key when the person changes anything after a failure. A replay returns the overlap info **as saved**, with `replayed: true`. |
| 12 | **Migration rollback**: an exclusion constraint cannot be added `NOT VALID`; once overlaps exist, re-adding it fails | Roll back **code only**; the old code still blocks overlaps through its service checks. Re-adding the constraint needs a cleanup script (listed in the migration notes) first. |
| 13 | **Check query speed**: dropping the constraint also drops its GiST index | Overlap reads use `@@index([organizationId, providerId, startsAt])` with a bounded lookback (`startsAt > start − 1440 − maxBuffer` min). The client query uses `[organizationId, customerId, startsAt]`. One day per doctor is tens of rows; target < 50 ms. The web debounces checks (300 ms). |

**Found in the code** (beyond the brief):

| # | Item | Fix |
|---|---|---|
| 14 | Outside hours is refused by `getEffectiveSlotTiming` (no matching window) and the buffer comes from that window | Staff: warn, take buffer per §1. Inactive or unbookable doctor stays a refusal (data error). |
| 15 | Legacy `POST /appointments` (web `createAppointment`) has no request id, and `PATCH /appointments/:id` refuses any time change | Same 5-min, no-block rules. Recommend the web moves new bookings to `/v1/booking/confirm` (request-id safe). |
| 16 | `OrganizationSetting.allowOverlaps` exists but is forced `false` and unused | **Owner question Q4.** Proposed: leave it unused for now (no per-clinic switch). |
| 17 | Staff confirm refuses `startsAt <= now`; a walk-in booked at 14:00 at 14:03 must go through the past-booking flow | **Owner question Q2.** Proposed: allow a 15-min grace for "now". |
| 18 | Server horizon is 1 year; the owner rule is 60 days | Leave server at 1 year (UI rule). Note only. |
| 19 | Two staff booking at once: only the second gets the heads-up; the first saved before the second existed | As designed (62 §4). The provider lock makes the second response exact. |

## 6. API contract (draft)

All routes need a staff session, take the clinic from the session (body `organizationId` is ignored or must match), and refuse other clinics' ids as **404**. Times are ISO strings; the server works in Nepal time.

### 6.1 `POST /v1/booking/check` (read-only)

Request:

```json
{
  "locationId": "loc_1",
  "providerId": "prv_1",
  "startsAtIso": "2026-12-21T14:05:00+05:45",
  "endsAtIso": "2026-12-21T14:50:00+05:45",
  "clientId": "cus_1",
  "serviceId": "svc_1",
  "customProcedureName": null,
  "excludeAppointmentId": null,
  "include": ["dayBlocks", "suggestions"]
}
```

`clientId`, `serviceId`/`customProcedureName`, `excludeAppointmentId` and `include` are optional.

Response `200`:

```json
{
  "result": "overlap",
  "interval": { "startsAtIso": "…", "endsAtIso": "…", "durationMinutes": 45, "bufferMinutes": 10 },
  "flags": { "overlap": true, "cleanupOnly": false, "outsideHours": false, "pastTime": false, "possibleDuplicate": false },
  "overlaps": [
    {
      "appointmentId": "apt_9", "clientLabel": "M33", "clientName": "Maya T.",
      "startsAtIso": "…14:00…", "endsAtIso": "…14:15…", "cleanupEndsAtIso": "…14:25…",
      "overlapMinutes": 10, "cleanupOnly": false, "sameStart": false, "sameClient": false,
      "status": "Scheduled", "otherLocation": false
    }
  ],
  "warnings": [
    { "code": "OUTSIDE_HOURS", "message": "After Dr. Sharma's hours (17:00)", "atIso": "…17:00…" }
  ],
  "suggestions": [
    { "kind": "start_after", "label": "Start after M33 (14:15)", "startsAtIso": "…", "endsAtIso": "…" },
    { "kind": "other_provider", "label": "Dr. KC is free", "providerId": "prv_2", "startsAtIso": "…", "endsAtIso": "…" }
  ],
  "dayBlocks": {
    "dateKey": "2026-12-21",
    "workingHours": [{ "startsAtIso": "…", "endsAtIso": "…" }],
    "breaks": [], "blocked": [],
    "visits": [{ "appointmentId": "apt_9", "label": "M33", "startsAtIso": "…", "endsAtIso": "…", "cleanupEndsAtIso": "…", "status": "Scheduled" }]
  },
  "checkedAtIso": "…"
}
```

- `result`: `free` | `cleanup_overlap` | `overlap` | `outside_hours` (worst first: overlap > outside_hours > cleanup_overlap > free). The web picks the Book label from it.
- Warning codes: `OUTSIDE_HOURS`, `IN_BREAK`, `DAY_OFF`, `BLOCKED_TIME`, `CLIENT_BUSY` (with `appointmentId`, `providerId`), `POSSIBLE_DUPLICATE` (same client, doctor and start), `PAST_TIME`, `HELD_ONLINE`.
- Suggestion kinds: `start_after`, `end_before`, `shorten_to_fit`, `next_working_time`, `next_working_day`, `other_provider` (max 3, offer the service at that location).
- Visits at a location the user cannot see return `clientLabel: null`, `otherLocation: true`.

### 6.2 Staff booking: `POST /v1/booking/confirm` (changed)

Header `Idempotency-Key` (unchanged). Body as today, plus `endsAtIso` (required). `durationMinutes` becomes optional; if sent it must equal end − start. `holdId` is refused for staff (`400`).

Response `201` adds `check` (same shape as 6.1 without `suggestions`/`dayBlocks`), computed **inside** the transaction after the provider lock:

```json
{
  "confirmationId": "…",
  "appointment": { "id": "apt_10", "status": "Scheduled", "startsAtIso": "…", "endsAtIso": "…", "durationMinutes": 45, "bufferMinutes": 10 },
  "client": { "id": "cus_1", "name": "…", "clientCode": "M34", "created": false },
  "check": { "result": "overlap", "flags": { … }, "overlaps": [ … ], "warnings": [ … ] },
  "replayed": false
}
```

### 6.3 Edit and reschedule

- **Proposed** `POST /v1/appointments/:id/adjust-time` (Q3): `{ startsAtIso, endsAtIso, providerId?, expectedUpdatedAt }` → `200 { appointment, check }`. In place; Scheduled/Confirmed, no billing records. `409 APPOINTMENT_CHANGED` if `expectedUpdatedAt` differs.
- `POST /appointments/:id/reschedule` (existing): accepts `endsAtIso`, no hold, returns `{ originalAppointmentId, successorAppointmentId, check }`.
- `POST /v1/booking/past-appointments` (S6): accepts `endsAtIso`; overlap no longer refuses; response adds `check`.

### 6.4 Errors (only data errors refuse)

| HTTP | `code` | When |
|---|---|---|
| 400 | `INVALID_TIME` | end ≤ start, length outside 5–1440, not on a 5-min mark, crosses midnight, `durationMinutes` ≠ end − start |
| 400 | `INVALID_CONFIRMATION` | client details missing (as today); `holdId` sent by staff |
| 403 | `BOOKING_NOT_ALLOWED` | role or location not allowed (as today) |
| 404 | `NOT_FOUND` | doctor, client, location or appointment not in this clinic |
| 409 | `PROVIDER_UNAVAILABLE` | doctor inactive or not bookable |
| 409 | `CLIENT_UNAVAILABLE` | client archived or merged |
| 409 | `IDEMPOTENCY_KEY_REUSED` | same key, different request |
| 409 | `APPOINTMENT_CHANGED` | edit raced another change |
| 422 | `PAST_TIME` | start in the past on confirm (use the past-booking flow) |

`SLOT_UNAVAILABLE` and `HOLD_EXPIRED` remain for the public path only.

## 7. Migration

```sql
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_provider_time_no_overlap";
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_time_sane_check"
  CHECK ("endsAt" > "startsAt" AND "durationMinutes" BETWEEN 5 AND 1440) NOT VALID;
ALTER TABLE "Appointment" VALIDATE CONSTRAINT "Appointment_time_sane_check";
```

`btree_gist` stays installed. No Prisma model change.

## 8. Tests (62 §5, plus)

Overlap saved and reported; cleanup-only; back-to-back free; cancelled/no-show/rescheduled ignored; edit excludes itself; two simultaneous bookings both save, second reports the first; outside hours saved and flagged; 5-min lengths and bad lengths; replay returns the saved check; changed times with the same key → 409; public-path helper still refuses; cross-tenant ids → 404; grid returns both overlapping visits; load uses busy-interval union; S6 log saves with overlap.

## 9. Open questions for the owner

1. **D1/D2:** drop the database rule for staff, and keep strict rules only for a future online booking (via the Requests inbox first)?
2. **Walk-in grace:** allow booking a start up to 15 min in the past as a normal booking?
3. **Edit = adjust in place?** One-tap fixes change the same visit (history in the audit log) instead of creating a "Rescheduled" successor each time. Reschedule-with-reason stays for client moves.
4. **Per-clinic switch:** keep the unused `allowOverlaps` setting unused, or use it so a clinic can turn strict mode back on?
5. **Past times:** should a completed visit count as an overlap when logging a past booking (proposed yes)?
