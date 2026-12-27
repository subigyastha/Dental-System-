# 64. Time-based booking: data model, complications and API contract

Date: 2026-12-20. Status: **approved by the owner and built** on `claude/backend-time-booking-842880`.
Builds on [62](62-time-based-booking-plan.md) (the plan) and [63](63-handoff.md) (decisions).

## 0. Owner answers (2026-12-20)

| # | Question | Answer |
|---|---|---|
| Q1 | Drop the database overlap rule for staff? | **Yes.** Future online bookings go through the Requests inbox, strict, by a service check under the doctor lock. |
| Q2 | 15-min walk-in grace for past starts? | **No.** No extra time rules. A past start always uses the past-booking flow. |
| Q3 | One-tap fixes edit in place? | **Yes**, with an audit entry. Reschedule with a reason stays for client-requested moves. |
| Q4 | `allowOverlaps` setting | Follow the recommendation: **leave it unused** (no per-clinic switch). |
| Q5 | Completed visit counts when logging a past booking? | **Yes.** |
| New | Visit statuses | Staff use **Booked → Confirmed → Completed** (§7). |

## 1. Two facts from the code

1. **There is no public or website booking endpoint.** Every booking route needs a staff session. "Online stays strict" is a rule for future code.
2. **Overlaps were blocked in three places:** the constraint `Appointment_provider_time_no_overlap`, the service checks (`getEffectiveSlotTiming`, `assertSlotAvailable`, past `assertProviderFree`), and competing holds. All three are gone for staff.

## 2. Appointment fields

| Field | Rule now |
|---|---|
| `startsAt` | On a 5-min mark (Nepal time). |
| `endsAt` | Sent as `endsAtIso`. Older clients may send `durationMinutes` instead. |
| `durationMinutes` | 5–1440, step 5; must equal end − start when both are sent. No crossing midnight. |
| `bufferMinutes` (cleanup) | max(working-hours window buffer, service buffer, sent `bufferMinutes`). Outside hours, the clinic `defaultBufferMinutes` replaces the window buffer. Past logs keep 0. |
| Overlap flag | **Not stored. Computed on read**, so moving or cancelling a visit updates everyone's marks. |
| Outside hours | **Not a column.** Recorded in the audit entry at save; computed live for display. |

**Overlap rules** (`scheduling/booking-time.ts`, `staff-booking-check.ts`):

- Counted statuses: Scheduled, Confirmed (and old CheckedIn/InProgress). Past logs also count Completed. Never Cancelled, Rescheduled or NoShow.
- Overlap: `a.start < b.end && b.start < a.end`. Back-to-back is free.
- Cleanup-only: they touch only once cleanup is added.
- Same doctor across all of the clinic's locations. The visit being edited is left out.

**Audit:** `newValue.bookingFlags = { overlapWith, cleanupOnlyWith, cleanupOnly, outsideHours, pastTime }`. The description reads "Booked with overlap" / "Booked outside hours". Time fixes use action `time_adjusted` with the old and new times.

## 3. Constraint, holds and slots

- **Migration** `20261220_000029_staff_booking_overlaps` drops the exclusion constraint and adds `Appointment_max_duration_check` (≤ 1440). Existing `valid_interval` and `positive_duration` checks stay. A rolled-back dry run on the eye-test database passed.
- **Why not a constraint by source:** exclusion constraints are symmetric, so a public booking over a staff booking would pass. Online strictness will be a code check under the doctor row lock, which every booking path already takes.
- **Holds:** kept for online booking only. Staff never need one. A staff request carrying its own hold marks it used. Another person's live hold shows as the `HELD_ONLINE` warning.
- **Slot generator:** only for online booking and suggestions. Free gaps come from the union of real busy intervals.
- **`slotStartIntervalMinutes`** still sets the schedule grid rows and online slot steps. It no longer limits staff start times.

## 4. Complications and what was done

| # | Item | Done |
|---|---|---|
| 1 | 409 tests | Rewritten as "saved and reported": appointments, confirm, past log, Postgres integration. |
| 2 | `slotStartIntervalMinutes` | Unchanged meaning (§3). |
| 3 | 15-min rule | DTOs, `assertBookingProcedure`, the appointments service and preset rounding now use 5. |
| 4 | No-show timing | Unchanged: after the visit's own end and cleanup, or early by Owner/Admin with a reason. |
| 5 | Reschedule history | New in-place `adjust-time` (Q3). Reschedule keeps its successor. |
| 6 | Cache invalidation | Every write clears old and new doctor/date. The check is never cached. |
| 7 | Reports | Week load and open capacity use the union of busy time, active and completed only. Overlaps no longer count twice. |
| 8 | Grid hid the second visit | Cells now carry `appointments[]` with `overlapsWith`. `appointmentId`/`appointmentSummary` remain for the current web. |
| 9 | S6 past log | Saves and returns `check`. Completed counts (Q5). Cancelled outcome is not checked. |
| 10 | Follow-up close | Still done by the web after save. Unaffected. |
| 11 | Replay with changed times | The hash covers start and end and drops `holdId`. Changed times with the same key → 409 `IDEMPOTENCY_KEY_REUSED`. A replay returns the check as saved. |
| 12 | Rollback | Code only. Re-adding the constraint needs the overlap list in the migration's header comment cleared first. |
| 13 | Check speed | Index `[organizationId, providerId, startsAt]` with a 26 h lookback; client index for "client busy". About 5 small queries; other-doctor suggestions add 3. |
| 14 | Outside hours used to be refused | Now a warning. An inactive doctor, or a service the doctor does not offer, is still refused. |
| 15 | Legacy `POST /appointments` | Same rules, returns `check`. Request-id safety is only on `/v1/booking/confirm`, so the web should use that one. |
| 16 | `allowOverlaps` | Unused (Q4). |
| 17 | Past start on staff booking | `422 PAST_TIME` (Q2). |
| 18 | Horizon | Server 1 year; 60 days is a UI rule. |
| 19 | Two people at once | Both save. The doctor lock makes the later response list the earlier booking. |
| 20 | Client timeline text | Old "CheckedIn appointment" titles are left as they are, to avoid clashing with W2's edit of the same lines. |

## 5. API contract

All routes need a staff session and use the session's clinic. Ids from another clinic give **404**. v1 routes wrap results as `{ data, meta }`; errors are `{ error: { code, message, reason } }`, where `reason` is the code below.

### 5.1 `POST /v1/booking/check` (read-only, `Cache-Control: no-store`)

Request:

```json
{
  "locationId": "loc_1", "providerId": "prv_1",
  "startsAtIso": "2026-12-21T14:05:00+05:45", "endsAtIso": "2026-12-21T14:50:00+05:45",
  "clientId": "cus_1", "serviceId": "svc_1", "customProcedureName": null,
  "excludeAppointmentId": null, "mode": "booking",
  "include": ["dayBlocks", "suggestions"]
}
```

Only the first four fields are required. `mode: "past"` counts completed visits.

Response `data`:

```json
{
  "result": "overlap",
  "interval": { "startsAtIso": "…", "endsAtIso": "…", "durationMinutes": 45, "bufferMinutes": 10 },
  "flags": { "overlap": true, "cleanupOnly": false, "outsideHours": false, "pastTime": false, "possibleDuplicate": false },
  "overlaps": [{
    "appointmentId": "apt_9", "clientLabel": "M33", "clientName": "Maya T.",
    "startsAtIso": "…", "endsAtIso": "…", "cleanupEndsAtIso": "…",
    "overlapMinutes": 10, "cleanupOnly": false, "sameStart": false, "sameClient": false,
    "status": "Scheduled", "otherLocation": false
  }],
  "warnings": [{ "code": "OUTSIDE_HOURS", "message": "After Dr. Sharma's hours (17:00)" }],
  "suggestions": [
    { "kind": "start_after", "label": "Start after M33 (14:15)", "startsAtIso": "…", "endsAtIso": "…" },
    { "kind": "other_provider", "label": "Dr. KC is free", "providerId": "prv_2", "startsAtIso": "…", "endsAtIso": "…" }
  ],
  "dayBlocks": {
    "dateKey": "2026-12-21", "providerId": "prv_1",
    "workingHours": [{ "startsAtIso": "…", "endsAtIso": "…" }],
    "breaks": [{ "startsAtIso": "…", "endsAtIso": "…", "reason": "Lunch" }],
    "blocked": [],
    "visits": [{ "appointmentId": "apt_9", "label": "M33", "startsAtIso": "…", "endsAtIso": "…", "cleanupEndsAtIso": "…", "status": "Scheduled", "otherLocation": false }]
  },
  "checkedAtIso": "…"
}
```

- **`result`** (worst first): `overlap` > `outside_hours` > `cleanup_overlap` > `free`. The Book label follows it.
- **Warning codes:**
  - `OUTSIDE_HOURS`, `DAY_OFF`, `IN_BREAK`, `BLOCKED_TIME`. All four set `flags.outsideHours`.
  - `CLIENT_BUSY` (with `appointmentId`, `providerId`).
  - `POSSIBLE_DUPLICATE` (same client, doctor and start).
  - `PAST_TIME`, `HELD_ONLINE`.
- **Suggestions:**
  - Same doctor (up to 3): `start_after`, `end_before` (keeps the length), `shorten_to_fit` (keeps the start), `next_working_time` (nearest free start that day, e.g. "Move to 16:15").
  - Plus up to 2 `other_provider`.
  - Every suggestion is free and inside hours.
- A visit at a location the user cannot access has `clientLabel` and `clientName` set to `null` and `otherLocation: true`.

### 5.2 Staff booking: `POST /v1/booking/confirm`

- **Header:** `Idempotency-Key` (16–100 characters), unchanged.
- **Body:** as before, plus `endsAtIso`.
  - `durationMinutes` is optional; if neither is sent, a catalog procedure's length is used.
  - `holdId` is optional and never needed.
- **Response `data`:** as before, plus `appointment.endsAtIso` and `check` (the 5.1 shape without `suggestions`/`dayBlocks`). The check is computed inside the transaction, after the doctor lock.

### 5.3 Edit, time fix, reschedule, past log

- **`POST /appointments/:id/adjust-time`** (new; in place).
  - Body: `{ startsAtIso, endsAtIso | durationMinutes, providerId?, expectedUpdatedAtIso? }`.
  - Returns `{ appointment: { id, providerId, status, startsAtIso, endsAtIso, durationMinutes, bufferMinutes, updatedAtIso }, check }`.
  - Booked/Confirmed visits only, with no invoice or payment. Changing the doctor locks both doctors.
- **`POST /appointments/:id/reschedule`:** accepts `endsAtIso`, needs no hold, and returns `{ originalAppointmentId, successorAppointmentId, check }`.
- **`POST /appointments`** returns `{ id, check }`. **`PATCH /appointments/:id`** returns `{ id, check }` and still refuses time changes (use `adjust-time`).
- **`POST /v1/booking/past-appointments`:** accepts `endsAtIso`. Overlaps are saved. The response adds `check` (`null` for a Cancelled outcome).

### 5.4 Errors (only data errors refuse)

| HTTP | `reason` | When |
|---|---|---|
| 400 | `INVALID_TIME` | bad date, start not on a 5-min mark, end ≤ start, length outside 5–1440 or not a 5-min step, crosses midnight, length ≠ end − start, over 1 year ahead |
| 400 | `INVALID_CONFIRMATION`, `INVALID_INPUT` | missing client details, bad or inactive procedure |
| 400 | `STATUS_NOT_USED` | check-in, start, or a CheckedIn/InProgress status change |
| 403 | `BOOKING_NOT_ALLOWED` | role, location, or a doctor booking someone else's visit |
| 404 | `NOT_FOUND` | doctor, client, location or appointment not in this clinic |
| 409 | `PROVIDER_UNAVAILABLE` | doctor inactive |
| 409 | `SERVICE_NOT_OFFERED` | doctor does not offer that procedure here |
| 409 | `IDEMPOTENCY_KEY_REUSED` | same key, different request |
| 409 | `APPOINTMENT_CHANGED` | `adjust-time` raced another change |
| 422 | `PAST_TIME` | start in the past on booking, reschedule or adjust (use the past-booking flow) |

`SLOT_UNAVAILABLE` and the hold errors remain only for the hold endpoints (future online use).

## 6. Tests added or changed

- **Overlap rules:** overlap saved and reported; cleanup-only; back-to-back free; cancelled and no-show ignored.
- **Edits:** edit and adjust exclude the visit itself.
- **Concurrency:** two simultaneous bookings both save and the later one reports (Postgres spec).
- **Hours and length:** outside hours saved and flagged; 5-min lengths and bad times.
- **Request ids and holds:** replay returns the saved check; changed times with the same key → 409; a foreign or expired hold never blocks.
- **Errors:** past start → 422; cross-clinic → 404.
- **Grid and statuses:** the grid returns both overlapping visits; old statuses read as Confirmed; Completed straight from Booked/Confirmed.
- **Fixes:** adjust-time audit, the two-doctor lock order, and its refusals.
- **Online path:** the strict check is **not built yet** (no online endpoint exists). The hold-vs-hold test still guards the hold endpoints.

## 7. Visit statuses: Booked → Confirmed → Completed

- **Transitions:**
  - Scheduled → Confirmed, Completed, Cancelled, NoShow.
  - Confirmed → Completed, Cancelled, NoShow.
  - Old CheckedIn/InProgress → Completed, Cancelled, NoShow.
- **Retired steps:** `check-in` and `start` return `400 STATUS_NOT_USED`.
- **Reasons:** Cancelled and No-show still need a reason (owner to confirm).
- **Old data:** enum values stay. API responses map CheckedIn/InProgress to **Confirmed**: appointment list/detail, adjust-time, schedule grid, week status counts, dashboard, operational data. The list filter `status=Confirmed` also finds the old values.
- **Who may complete:** unchanged (scheduling staff, the assigned doctor, Owner/Admin).
- **No-show timing:** unchanged.
- **Visit sheet at Complete:** the API side is the same `complete` call, now allowed from Booked/Confirmed. W2's sheet is web-only plus a timeline read.
