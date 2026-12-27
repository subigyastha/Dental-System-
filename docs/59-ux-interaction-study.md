# UX and interaction study (current app)

Date: 2026-12-10. Method: walked each core workflow in the local eye-test clinic at 1280×860 and 390×844 after the batch 1 and monochrome changes, counting clicks, scrolls and dead ends. One synthetic test appointment (TEST M22) was completed to observe what happens after completion. Phone redesign boards (M5) are on the [canvas](https://claude.ai/artifact/TmKFWJey743tCuKPz1rufC). Severity: **High** = blocks or loses work, **Med** = slows every day, **Low** = polish.

## 1. Overview (Today)

| Finding | Sev | Fix |
|---|---|---|
| Metric tiles are not clickable. | Med | Each tile links to its list (appointments → Schedule, overdue → Follow-ups). |
| An overdue follow-up only links to the client page; logging the call takes 3 more clicks via Follow-ups. | Med | Add a **Log call** button on each row that opens the same drawer. |
| No "see all" on the overdue panel. | Low | Add a "See all 6" link. |
| Phone: Overview is not in the bottom bar. | Med | Add it as "Today" (see §6). |

## 2. Schedule

| Finding | Sev | Fix |
|---|---|---|
| At 1280px the day grid is 1,048px wide in a 588px box: **only one doctor is visible**; the second needs sideways scrolling. | High | Narrow doctor columns (drop the wide "+" gutter; click an empty slot to book) and collapse the Filters panel into the toolbar, so two doctors fit from 1024px. |
| The grid scrolls inside the page (max 70vh), giving two vertical scrolls. | Med | One page scroll with sticky doctor headers. |
| Empty 15-minute rows dominate (8 rows visible at 1280×860). | Med | Show 30-minute rows by default; keep 15-minute starts in the booking time list. |
| Month → Day loses the chosen date; reaching a date two months back takes 5 clicks. | Med | Keep the selected date across views; clicking a month day opens that day. |
| Phone: 144 "Available" cards on an empty day (page about 7½ screens); appointments get buried. | High | Phone list shows appointments, plus one "Free 11:30–13:00 · Book" row per gap. |
| Blocks show the raw "CheckedIn"; the "Provider-based Client board" chip is jargon. | Low | Use the readable status label; remove the chip. |
| The selected date in the picker is still blue. | Low | Ink fill (design system). |

## 3. Booking

| Finding | Sev | Fix |
|---|---|---|
| The step label jumps "Step 1" → "Step 3". | Low | Number the steps that are actually shown, or drop the numbers. |
| **Existing client:** 5 actions to book (pick client → service → time → Review → Confirm). | Med | Merge Review into the time step: show the summary and the **Book** button under the times. |
| Duration list has 97 options (15 to 1,440 minutes). | Med | Default from the service; offer chips for 15/30/45/60 and "Other". |
| No "any doctor" option; the first doctor is preselected silently. | Med | "Any doctor" first, showing the earliest free time across both doctors. |
| 34 times in one grid. | Low | Group by Morning / Afternoon; show the first free time first. |
| Leaving asks "Discard this booking?". | ✓ | Keep. |

## 4. Appointment drawer and finishing a visit

| Finding | Sev | Fix |
|---|---|---|
| **Complete** is one click, with no confirmation or Undo, and asks for nothing: no procedure, notes or next step. | High | Complete opens the short visit form (done, notes, payment, required next step) in the same drawer; show "Completed · Undo" for 10 s. |
| After completing: "No upcoming follow-up. Schedule one when needed." The client can be left with no next step. | High | The next step is required in the visit form (study 54: one next step per client). |
| Main action sits below Log payment and Notes. | Med | Put the status action (Check in / Complete) at the top of the drawer. |
| "Archive appointment" sits beside "Edit details". | Med | Move it into a "More" menu with a reason prompt. |
| Schedule follow-up opens a second drawer exactly over the first. | Med | Show it inline in the same drawer section. |
| Follow-up shortcuts are only "Later today" and "Tomorrow"; the date field is AD-only mm/dd/yyyy. | Med | Chips: 3 days, 1 week, 2 weeks, 6 months, plus the app's own AD/BS date picker. |

## 5. Follow-ups and clients

| Finding | Sev | Fix |
|---|---|---|
| The log drawer asks only "Did you speak to the client?". It has no note, no call/WhatsApp button, no phone number and no next step. | High | Contact note per study 54: Call/WhatsApp/SMS buttons, 5 outcome chips, note, required next step, "Save & next". |
| Rows are 146–237px tall with up to 4 stacked buttons; the table starts 500px down (filters); about 2 rows visible. Phone: first row at 820px, page 5,014px for 17 items. | High | One-line rows (name + phone, reason, due, last contact) with one button; the row opens the drawer. Filters collapse to one line of chips plus a search box. |
| Two filled buttons per page (top-bar Book + "New follow-up"). | Low | Page action becomes secondary. |
| The client page has no Book, Edit, Call or WhatsApp; visit history starts 1,228px down. | Med | Header actions: Call · WhatsApp · Book (primary) · Edit. Order: next step → visits → details → payments. |
| Clients list: only the small "Open profile" link opens a client. | Low | The whole row opens the client. |
| Phone: Follow-ups and Clients are two taps deep under More. | High | Bottom bar: Today · Schedule · **Book** · Follow-ups (badge) · More. |

## 6. Order of fixes

1. **High, front end only:**
   - Schedule two-doctor fit and the phone free-slot list;
   - follow-up row compaction;
   - phone bottom bar.
2. **High, needs API:** visit form on Complete with a required next step, and the new contact note (study 55 steps 3–4).
3. **Med:**
   - booking (merge review, any doctor, duration chips);
   - drawer action order;
   - follow-up date chips;
   - client header actions;
   - keep the date across views.
4. **Low:** labels, jargon, picker colour, row-click.

These replace and extend batch 3 in the [audit](57-current-ui-audit.md).

## 7. Applied (2026-12-10, uncommitted)

Owner direction: keep every interaction, only fix fonts and remove clutter; follow-up log is just **Answered / No answer**, each with a note and next follow-up date, both with preset buttons.

- **Log follow-up drawer:** two big buttons Answered / No answer; Note with preset chips (answered: will book, doing well, will call back, not interested; no answer: ringing, switched off, busy, wrong number); Next follow-up date with presets Tomorrow, 3 days, 1 week, 2 weeks, 1 month, 6 months. Picking an outcome prefills the date (Answered 1 week, No answer tomorrow). Date is required, so a call can't close without a next step. One save writes the contact and moves the client's single open reminder to the new date (or creates one); safe to retry.
- **API:** `log` now accepts `dueAtIso`/`dateOnly` in the same transaction. A no-answer note is stored as `metadata.staffNote` (the database keeps its rule that a missed call has no client reply); history already shows it as the note.
- **Follow-up table:** rows tighter, phone is a tap-to-call link, visit info on one line, last response and date on one line with the note clamped to two lines, action buttons side by side.
- **Booking:** step numbers removed (they jumped 1→3), helper sentences shortened or removed, duplicate top Back removed where the footer has Back, duration list cut from 96 to 13 common lengths (an existing odd value is kept), step label grey.
- **Appointment panel:** subtitle removed, main action (Confirm/Check in/Complete) moved right under the client, date and time merged into one "When" field, duplicate cancel reason and helper line removed, shorter button labels.

Checked in the local clinic: a No answer + note + 3-day save showed in the table with the new date. Web 182 tests, API v1 172 tests, typecheck, lint and build all exit 0.

## 8. Schedule fixes (2026-12-10, uncommitted)

- **Desktop day view:** the "Daily list" side panel (a repeat of the grid) now sits beside the grid only at 1536px and wider; below that it moves under the grid, so the grid gets the full width (~960px at 1280). Doctor columns shrink to 150px minimum (was 220), time column 64px, + column 36px. When all doctors fit the measured panel width, the inner scroll box is removed: the page scrolls once and the doctor header sticks under the top bar. Too many doctors or overlapping lanes fall back to the old scroll box. Removed the "Provider-based Client board" chip and the "+ books available time" text.
- **Phone day view:** back-to-back free slots for a doctor become one "Free 08:00–12:00" card with time buttons (first 8, then "+N more"); tapping a time opens booking at that time as before. An empty day went from 144 cards (~6,260px) to 4 cards (1,705px). Booked, cancelled and history cards are unchanged.

Checks: web tests 183 (+1 new), typecheck, lint, build exit 0. Seen in the local clinic at desktop pane width and 375px.

## 9. Booking form and Book from follow-up (2026-12-10, uncommitted)

**Done**
- **Priority removed** from booking (new appointments stay Normal).
- **One procedure picker:** catalog services shown as chips (with length), plus **Other**, which shows a name box. This replaces the "Procedure type" select, the service select and the separate custom field.
- **Duration:** an open number field (minutes) with preset buttons 15 min, 30, 45, 1 h, 1 h 30, 2 h. Picking a service fills its length and highlights the matching preset. The server still needs steps of 15 minutes, because the schedule grid is 15 minutes and overlaps are blocked.
- **Notes shown directly;** the "Optional details" box and its location line are gone.
- **Save and book** in the Log follow-up drawer (follow-up page), shown when the outcome is Answered. It saves the call with its next date, then opens booking for that client with the visit's doctor preselected. Rows also have "Book appointment" in the ⋯ menu.

**Planned (needs server changes, not started)**
1. **Several procedures on one booking.** The booking server takes exactly one service *or* one custom name (`assertBookingProcedure`). Plan:
   - accept `serviceIds[]` plus an optional `customProcedureName`;
   - default the duration to the sum of the chosen services' lengths, editable;
   - store the services in the appointment's existing service list;
   - include the full list in the hold and duplicate-protection fingerprint, so a retry can never book twice;
   - billing lines follow the chosen services.
   The front end then switches the chips to multi-select.
2. **Booking closes the follow-up.** As decided in doc 54, confirming a booking for a client should close their open follow-up as "Booked" and link the appointment, in the same server transaction. Until then, "Save and book" keeps the next date as a safety net: if the booking is abandoned, the client still has a next step. If the booking goes through, staff will still see that follow-up until they close it.
