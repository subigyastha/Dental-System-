# 60. Next round: requests, plan and parallel sessions

Date: 2026-12-10. Follows [57](57-current-ui-audit.md)–[59](59-ux-interaction-study.md). No server changes in this round except R14 (past bookings, required) and anything marked *(server, optional)*.

## 1. Every request (owner, this round)

| # | Request | Where it lands |
|---|---|---|
| R1 | No server change for several procedures; keep one procedure per booking | Booking form keeps single-select chips + Other |
| R2 | Duration: no typing; − / + buttons that step 15 min, preset filled from the service | Booking form, edit form |
| R3 | Edit form must use the same scheduling system (today it accepts any date and time and only checks on save); same in every place an appointment is edited | `appointment-booking-modal.tsx` edit mode |
| R4 | After Complete, ask for the next follow-up date | Appointment details → complete step |
| R5 | Two-step plan for forms: design first (UX principles), then build. Layout: client details on top, the rest below, all buttons in one place | Booking, edit, reschedule, complete, follow-up log |
| R6 | Schedule rows grow to fit their content (cards are clipped now) | Day grid (and week grid) |
| R7 | An appointment of 30 min or more shows as one block, not several 15-min blocks | Day grid, week grid, phone list |
| R8 | Check for earlier Codex work: **none open** (all 7 `codex/*` branches merged, PRs #1–#9 merged) | — |
| R9 | Follow-up needs a Book button | Follow-up rows (visible button) and log drawer ("Save and book" exists) |
| R10 | Page search boxes are cramped: put search on its own line | Shared table toolbar |
| R11 | Add a global search bar for quick search | Top bar |
| R12 | Plan the booking flow against how the server works today, and how follow-up links to booking and back | Section 3 |
| R13 | Split work into planning, design, flow study/refine/connect, implementation, run in parallel sessions | Section 4 |
| R15 | Booking works in both orders (time first, client first) | §3b |
| R16 | Before booking, show the client's upcoming booking or follow-up; too far ahead → add a follow-up instead | §3b |
| R17 | Follow-ups later today and tomorrow | §3b |
| R18 | When a follow-up leads to a booking, the next follow-up comes from that visit, not the log form | §3b |
| R14 | **Past bookings:** allow logging an appointment whose time has passed. Warn "This time has passed. Log this as a past booking?", then record what happened (completed, cancelled, no-show). In the time list, show past times in a different colour but still selectable | Section 3a; *(server, required)* |

## 2. Added items (likely missed)

- **A1 Commit first.** About 30 files are uncommitted on `main`. New sessions in their own worktrees start from the last commit, so they would not see this work. Commit to a branch (for example `codex/ui-refresh`) before starting them.
- **A2 Clients page search** is squashed to "Nam…" (screenshot); fixed by R10.
- **A3 Phone bottom bar:** Follow-ups and Clients are still under More (study §6).
- **A4 Undo after Complete** instead of a one-click irreversible change (study §4).
- **A5 Month → Day keeps the chosen date** (study §2).
- **A6 Canvas:** update the boards for the new forms so design and code match.
- **A7** *(server, optional)* Confirming a booking closes the client's open follow-up as "Booked" (doc 54). Without it, staff close the follow-up themselves after booking.

## 3. Booking ↔ follow-up flow on today's server

How booking works now (no change):

1. **Pick** doctor, one procedure (service or Other) and duration in steps of 15 min.
2. **Find times:** the availability API returns free times that fit; overlaps are impossible.
3. **Hold:** choosing a time creates a short hold, and a timer shows.
4. **Client:** the client is chosen (or a new one is created), with possible-match review.
5. **Confirm:** a confirmation with a request id; retries are safe and never double-book.

Edit and reschedule use the same steps 1–3 for the new time and then save the change (R3). The edit form loses its free time box.

Links:

- **Follow-up → booking:** the row's Book button, "Save and book" in the log, or ⋯ → Book. Booking opens with the client and last doctor filled in. The call is saved first with a next date as a safety net (A7 would close it automatically).
- **Booking → follow-up:**
  - On **Complete** the drawer asks "Next follow-up" (presets 1 week … 6 months, or "Book now", or "No follow-up needed" with a reason).
  - This uses the existing follow-up schedule action, with no server change (R4).
  - **Cancel and no-show** prompt the same choice.
- **Client page:** shows the one next step (booking or follow-up), with Book and Log buttons.

## 3a. Past booking flow (R14)

**Today:** the server refuses any time that has passed:

- free-time search: `booking-availability.service.ts:91`
- hold: `booking-availability.service.ts:175`
- confirmation: `booking-confirmation.service.ts:186`

So this needs a small server addition. The normal booking path stays exactly as it is.

**Server (new, separate from normal booking):**

- **Free-time list:**
  - Today's (and earlier days') free times come back with `past: true` instead of being dropped.
  - Future times are unchanged.
  - Past days are only allowed back to a set limit (for example 30 days).
- **New "log past appointment" action:**
  - **Inputs:** client, doctor, one procedure, duration, start time in the past, outcome (Completed, Cancelled with reason, No-show with reason), optional note and request id.
  - **One transaction:**
    - checks the doctor has no other appointment at that time, as today;
    - creates the appointment with its final status;
    - writes an audit entry "logged after the fact" with who and when.
  - **No hold:** the time is in the past, so nobody can take it.
  - **Retries:** a retry with the same request id returns the same appointment (no duplicates).
  - **Tenant rules:** clinic and location access rules apply as for normal booking.
  - **Billing and clinical:** a completed past visit can then get a payment, visit record and next follow-up like any completed visit.

**Server contract (S6, built):**

- **Free times:** `GET /v1/booking/availability` (unchanged query) adds `pastSlots: RankedBookingSlot[]`.
  - Passed free times for that day, back to `PAST_BOOKING_LIMIT_DAYS = 30`, oldest first; each has `past: true`, `rankReason: "past"`, `recommended: false`.
  - Times taken by any appointment except Cancelled or Rescheduled are left out.
  - `recommended` / `later` are unchanged (each slot now has `past: false`). Past times never enter `availabilityVersion` and cannot be held.
- **Log past appointment:** `POST /v1/booking/past-appointments`, header `Idempotency-Key` (16–100 chars), same auth as confirm.
  - **Body:** `{ clientId, locationId, providerId, serviceId? | customProcedureName?, durationMinutes (15–1440, step 15, required), startsAtIso, outcome: "Completed" | "Cancelled" | "NoShow", reason? (required unless Completed, ≤500), notes? (≤2000) }`.
  - **Response `data`:** `{ logId, appointment: { id, status, startsAtIso, endsAtIso, durationMinutes, bufferMinutes: 0, reason, loggedAfterTheFact: true, loggedAtIso, loggedByUserId }, client: { id, name, clientCode }, replayed }`.
  - **Errors:** 400 `INVALID_PAST_APPOINTMENT` / `IDEMPOTENCY_KEY_INVALID`; 409 `PAST_TIME_REQUIRED` (future start), `PAST_LIMIT_EXCEEDED`, `SLOT_UNAVAILABLE` (Provider busy), `CLIENT_UNAVAILABLE`, `SERVICE_UNAVAILABLE`, `IDEMPOTENCY_KEY_REUSED`; 403 location or Provider not allowed.
  - **Rules:** a start that has passed counts as past. Cancelled logs skip the overlap check (they never used the time). A cancellation reason is saved as `cancellationReason`; a no-show reason goes in the workflow note and audit, and the visit gets "Needs call" like a live no-show. The audit action is `logged_after_the_fact`.
  - **Not yet:** schedule reads do not expose "logged later"; it is only in the audit log.

**Screens:**

1. **Time list:** past times show in a muted amber with a small "Past" label. They stay selectable.
2. **Choosing a past time:** a confirm step says "This time has passed (Thu 10 Dec, 09:00). Log it as a past booking?" with the buttons "Log past booking" and "Pick another time".
3. **Choosing what happened (required):**
   - **Completed**, which then goes to the same "Next follow-up" step as R4;
   - **Cancelled** (reason);
   - **No-show** (reason).
4. **Save:** the appointment shows on the schedule with its status and a "Logged later" tag in its details.
5. **Day grid:** empty past slots can open the same flow from the schedule.

## 3b. Booking orders, upcoming-booking check, same-day follow-ups, follow-up after booking (R15–R18)

Owner review of the design boards, 2026-12-10. None of this needs a server change.

**R15 Both booking orders use one form.** The design (doc 61, Form 1) only showed the client-first case.

- **Time first**
  - **Starts from:** a free slot on the schedule, or a phone time button.
  - **On open:**
    - the time is already held;
    - the time section is folded to one line, "Thu 14:00–14:45 · Dr. Sharma · held 4:32 · Change";
    - the cursor starts in client search.
  - **If the hold ends** before a client is chosen: the line turns amber with "Hold again". The client already typed stays.
- **Client first**
  - **Starts from:** a client page, a follow-up, Save and book, or Book now after Complete.
  - **On open:**
    - the client card is filled and locked;
    - the doctor is the client's last doctor;
    - the cursor starts on the procedure;
    - times load once the procedure is chosen.
- **Both orders:** client card on top, the fields below, one footer, and the same confirm step.

**R16 "Already has something coming up" check.** This runs as soon as the client is known, using the client follow-up list call that already returns `upcomingVisitAtIso` and `upcomingFollowup`. It is shown above the footer, never as a pop-up.

| What the client has | What staff see | Buttons |
|---|---|---|
| A booking on the same day | Amber: "Already booked today 10:00 · Dr. Sharma · Filling" | **Move that one here** (opens its reschedule), Book anyway |
| A booking on another day | Blue info: "Next visit Fri 12 Dec 10:00 · Dr. Sharma" | Book anyway (default), View |
| An open follow-up | Blue info: "Follow-up planned 15 Dec. Booking will close it." | None needed; see R18 |
| Nothing | Nothing shown | — |

**Dates too far ahead.**

- The clinic books only up to a set number of days ahead (UI setting, proposed **60 days**; the server allows a year).
- **Past that limit:** the date picker shows "Bookings open 60 days ahead. **Add a follow-up for 15 Mar instead**".
- **That button** saves a follow-up on that date with the reason "Book appointment". It uses the existing schedule action, so staff call to book nearer the time.

**R17 Same-day and next-day follow-ups.** The server already accepts today as a whole day and a later time today.

- **Presets in the log and Complete steps:** **In 2 hours**, **This evening (17:00)**, **Tomorrow**, 3 days, 1 week, 2 weeks, 1 month, 6 months, Pick date/time.
  - Presets that have already passed (for example 17:00 after 17:00) are hidden.
- **Defaults:**
  - No answer: In 2 hours before 15:00, otherwise Tomorrow.
  - Answered: 1 week.
- **Follow-up list:**
  - **Today** shows timed items first, in time order.
  - A timed item is "late" once its time passes; a whole-day item is late only after the day ends.
  - The phone bottom bar badge counts what is due now.

**R18 Booking sets the next follow-up, not the log form.**

- **Save and book:** the next-date field changes to "Next follow-up: after the visit", with a small safety net of **Tomorrow** in case the booking is not finished.
- **After the booking is confirmed** (from any entry point, not only follow-ups):
  - the client's open follow-up is closed as Done with the outcome "Booked for Fri 12 Dec 10:00";
  - this uses the existing follow-up update, so the safety-net date disappears;
  - no follow-up date is set at booking time.
- **At Complete:** the visit's Complete step (Form 3) asks for the next follow-up, counted from the visit date, not from the call.
- **If the booking is cancelled or is a no-show:** the "What next?" step (Form 3) creates the follow-up again (Rebook now / Call later / No follow-up).
- **If the booking is abandoned:** the safety-net follow-up stays for tomorrow, so the client is never lost.
- **Optional server item A7:** the confirm call itself closes the follow-up, so it also works when the web call fails. Until then the web closes it right after confirming, and retries once on failure.

**Decided by the owner (2026-12-10):** booking limit 60 days; "This evening" is 17:00; no-answer default is In 2 hours before 15:00, otherwise Tomorrow.

## 4. Phases and parallel sessions

| Wave | Session | Kind | Owns (files) | Depends on |
|---|---|---|---|---|
| 0 | This session | Planning | docs only | — |
| 1 | **S1 Form design + flow study** | Design, flow study, refine (includes the R14 past-booking screens) | canvas boards, new doc 61 (no app code) | A1 not needed |
| 1 | **S2 Schedule grid** | Implement R6, R7, A5 | `reservations-page.tsx` grid, week and phone list functions, `lib/schedule-display.ts` | A1 |
| 1 | **S3 Search + follow-up Book** | Implement R9 (row button), R10, R11, A3 | `data-table.tsx`, `workspace-shell.tsx`, `mobile-workspace-nav.tsx`, `followup-work-queue.tsx` | A1 |
| 1 | **S4 Booking behaviour** (here) | Implement R2, R3 | `guided-quick-book-flow.tsx`, `appointment-booking-modal.tsx`, `lib/duration-choices.ts` | A1 |
| 1 | **S6 Past booking server** | Implement R14 server part with tests (past times flagged, log-past action, audit, idempotency) | `apps/api` booking modules and their specs only | A1 |
| 2 | **S5 Forms build** | Implement R4, R5, A4, R14 screens and R15–R18 from S1's approved design | booking/edit drawers, appointment details (moved to its own file), `staff-followup-actions.tsx` | S1 approved, S4 and S6 merged |
| 3 | Check | Run all tests, build and a browser walk of every flow; update progress | — | all |

Rules for parallel work:

- Each session touches only its files.
- S2 does not touch the appointment details panel; S5 moves it out of `reservations-page.tsx` after S2 merges.
- Every session runs typecheck, lint, the web test suites and the build before handing back, and keeps tenant, booking-idempotency and clinical invariants.

## 5. Wave 4: what's left and what can run in parallel (2026-12-10)

**Session rule (owner):** compact a side session before giving it new work; otherwise start a fresh session with a short brief.

| # | Work | Owns (files) | Parallel? |
|---|---|---|---|
| W1 | **Booking leftovers:** edit-form redesign (doc 61 Form 2: procedure chips, client on top, one footer); remove Priority from the confirm page; wire "Move that one here" | `appointment-booking-modal.tsx`, `guided-quick-book-flow.tsx`, `quick-book-surface.tsx` | Yes |
| W2 | **Visit record at Complete** (study 55 step 4): procedure, notes, payment and next follow-up in one sheet; the Complete step gains the visit note and payment | `appointment-detail-drawer.tsx`, visit-report parts of `patient-detail-page.tsx`, API visit reports | Yes |
| W3 | **Navigation and Today screen** (step 2): five items (Today · Schedule · + · Follow-ups · Clients), Settings in the profile menu, Today built from existing data | `workspace-shell.tsx`, `mobile-workspace-nav.tsx`, `dashboard-page.tsx`, routes | Yes |
| W4 | **Staff setup** (step 6, part): name, phone or email, role (Doctor / Reception / Admin), working-hours row for doctors | `staff-page.tsx`, API staff | Yes |
| W5 | **Booking requests and quick add** (step 5): `BookingRequest` record (migration), Requests list, phone match, Confirm opens booking via `openQuickBook`, Suggest time | new requests module and page; no edits to booking files | After W1 and W3 (needs the nav item and the final booking form) |
| W6 | **Check here:** browser walk of what isn't checked yet: same-day follow-up presets, Cancel/No-show "What next?", module switches, phone layout | none (read-only) | Yes, in this session |
| — | Later: website request form (step 7, after W5); consent-to-message switch (with the WhatsApp session); server closes the follow-up on booking (A7) | | |

**Proposed start:** W1–W4 as four fresh sessions in their own worktrees from `codex/ui-refresh`, while this session does W6. Then W5, then a merge and full check. Four sessions at once hit the usage limit last time, so running two at a time (W1 + W2, then W3 + W4) is the safer option.
