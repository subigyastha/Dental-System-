# 63. Handoff: decisions, state and next work (2026-12-20)

Read this first when continuing. Details: [60 plan](60-next-round-plan.md), [61 form designs](61-form-designs-and-flows.md), [62 time-based booking](62-time-based-booking-plan.md), [58 design system](58-design-system.md), [55 core workflow](55-core-workflow-study.md).

## 1. Where the code is

- **Main working branch:** `codex/ui-refresh` (local, not pushed, no PR). It is round 1–3 merged, all checks passing at 016f61d.
- **Committed but not merged** into `codex/ui-refresh` (all work committed, nothing uncommitted):

| Branch | What | State |
|---|---|---|
| `claude/booking-leftovers-49f841` | W1: edit/reschedule redesign (Form 2), Priority removed, "Move that one here" | Checks pass; not browser-checked |
| `claude/visit-record-0923c5` | W2: visit sheet at Complete (procedure, note, payment, follow-up, Undo) | Tests pass; **web and API builds not run** |
| `claude/nav-today-b75cb9` | W3: five-item nav and Today screen | **Stopped at usage limit; checks unknown.** Phone fixes still needed: clinic name overlaps the search icon, and bottom labels are cut off at 375px |
| `claude/staff-setup-9791c4` | W4: staff drawer (Doctor/Reception/Admin), doctor hours | Web checks pass; **API checks not run** (missing `@nestjs/core` in that worktree) |
| `claude/whatsapp-sending-112ec5` | WhatsApp Stage A: pre-filled message button, sent log, reply record | Checks pass; no real message sent |

- **Local test clinic:**
  - database `workflow_eye_test_20261009`;
  - API 4102 and web 3102 via `node .codex-temp/eye-test-servers.cjs api|web`;
  - the API runs from `dist`, so rebuild after API edits.

## 2. Decisions made by the owner

**Working rules**

- Improve the current UI in place; no new experiences unless asked.
- Keep answers short and plain.
- Compact a side session before giving it new work, or start a fresh one.
- Commit or push only when asked.

**Look**

- Soulful design system: greys for structure, soft blue for selection (never black), amber for warnings and past times, red for late and errors.
- Soulful tables.
- Drawers 520px; phones get a bottom sheet.
- Text ≥13px; phone tap targets 48px.
- **Forms:** client on top, fields below, all buttons in one sticky footer.

**Booking**

- One procedure per booking: service chips + Other. No multi-select, no priority.
- Notes always shown.
- Booking works time-first or client-first.
- Upcoming-booking strip: same day (amber, Move that one here), another day (info), open follow-up ("Booking will close it").
- Bookings go up to 60 days ahead; past that, "Add a follow-up for that date instead".
- Past bookings: past times in amber and still selectable.
  - Confirm "Log it as a past booking?", then a required outcome (Completed, Cancelled with reason, No-show with reason) and a "Logged later" tag.
  - Up to 30 days back.

**Follow-up**

- The log has Answered / No answer, each with a note (preset chips) and a required next date (preset chips), plus Save and Save and book.
- **Presets:** In 2 hours, This evening (17:00), Tomorrow, 3 days, 1 week, 2 weeks, 1 month, 6 months.
- **Defaults:** No answer → In 2 hours before 15:00, otherwise Tomorrow. Answered → 1 week.
- Follow-up rows have a visible Book button.
- **Booking closes the open follow-up** ("Booked for …"). The next follow-up is then set at the visit's Complete, not by the log form. With Save and book, a Tomorrow safety net stays until the booking is saved.

**Visit**

- Complete asks for the next follow-up (Follow-up call with presets, Book now, or No follow-up with reason).
- A 10 s Undo by delayed send.
- Cancel and No-show ask "What next?".

**Search and navigation**

- Page search sits on its own line.
- A global client search in the top bar.
- Five-item nav: Today · Schedule · + · Follow-ups · Clients.

**Modules**

- Per-clinic switches: finance, inventory, archive, my_schedule, access_matrix, booking_requests, automation. A switched-off module is hidden and its API is refused.

**Time-based booking** ([62](62-time-based-booking-plan.md)), owner direction 2026-12-20:

- Book by **Start and End time** with − / + in **5 min** steps; the length shows as text (D5 agreed).
- **No hard blocking rules for staff.** Inform, don't block: a day strip shows booked visits, overlaps are shown in orange with one-tap fixes, and the Book button names the result ("Book with overlap"). This means the database "never double-book" rule is removed for staff bookings (D1, owner direction).
- Still refused: data errors only.
- Request-id duplicate protection stays.
- **To confirm with the owner:**
  - D2: website/online requests keep the strict rules (recommended yes).
  - D3: Book button wording instead of a confirm step (recommended yes).
  - D4: "Overlaps today" on Today and Overlap marks on the schedule (recommended yes).

**Owner answers on doc 64 (2026-12-20):**

1. **Q1:** remove the database "never double-book" rule for staff bookings (D1). Future online bookings go through the Requests inbox and keep the strict rules (D2).
2. **Q2: No walk-in grace window.** Add no extra time-based rules. A start in the past always uses the past-booking flow.
3. **Q3:** one-tap time fixes change the visit in place, recorded in the audit log. A client asking to move still uses reschedule with a reason.
4. **Q4:** follow doc 64's recommendation on the unused `allowOverlaps` setting.
5. **Q5:** when logging a past booking, a completed visit at that time counts as an overlap.

**Visit statuses simplified:**

- **Staff see only Booked → Confirmed → Completed.**
  - Check in and In progress are removed from the screens and the flow.
  - Completed is reachable straight from Booked or Confirmed.
- **Cancelled and No-show stay as ways out,** with a reason and "What next?". This is assumed; confirm with the owner.
- Existing Checked in / In progress records are shown as Confirmed. The database values stay for old data.

## 3. Next work (two sessions)

### Backend session: data model first

1. **Model and complications report.** Write `docs/64-time-booking-data-model.md`, then stop for owner review. It covers:
   - **Appointment fields:** start, end, length (5-min), buffer, status, an overlap flag versus computing overlap on read, `bookedOutsideHours`, and audit actions.
   - **The database overlap constraint:** drop it for staff, and how public bookings stay strict without it (a check in the service with a provider row lock, or a partial constraint by booking source).
   - **Holds:** keep them for public booking; staff booking needs none.
   - **Slot generator:** generated slots are only used for public booking and suggestions; free gaps come from real intervals.
   - **Complications to resolve:**
     - existing tests that expect a 409 conflict;
     - `slotStartIntervalMinutes` settings;
     - the 15-min rule in the service and DTOs;
     - no-show timing with overlaps;
     - reschedule history;
     - schedule cache invalidation;
     - reports that assume no overlap;
     - the past-booking endpoint (S6), which currently refuses overlap;
     - the follow-up-close-on-booking hook;
     - idempotency replay with changed times;
     - migration rollback;
     - performance of the check query.
2. **After approval:**
   - the check endpoint;
   - staff booking without a hold, always saving and returning overlap info;
   - the 5-min length rule;
   - the migration;
   - tests (list in 62 §5).
3. **Contract:** publish the request and response shapes in doc 64 for the frontend.

### Frontend session

1. **Integrate wave 4 on its own branch:**
   - merge W1, W2, W3, W4 and WhatsApp;
   - fix W3's phone issues;
   - run every web and API check and the builds;
   - browser-walk the flows not yet checked: Cancel/No-show "What next?", module switches, phone layout, staff setup, visit sheet.
2. **Once the backend contract exists:**
   - Start/End fields, day strip, status line and fix buttons in booking, edit and reschedule (they replace the time list);
   - exact-minute cards with Overlap marks;
   - the post-save toast;
   - "Overlaps today" on Today.

### Later

- Booking requests and quick add (study 55 step 5).
- Website request form.
- Consent-to-message switch.
- WhatsApp Stage B.
- Production release: push, PR, migrations, signed-in production check.

## 4. Checks

- **Web** (`apps/web`):
  - `npm run typecheck`;
  - `npx eslint components app lib`;
  - `npm run test:calendar|pwa|workspace-boundary|api-client|phase-two`;
  - `npx tsx --test` on the extra test files named in `docs/progress.md`;
  - `npx next build --webpack`.
- **API** (`apps/api`): `npm run typecheck`, `npm run test:v1`, `npm run test:auth`, `npm run build`.
- Save logs to `.codex-temp/`.
