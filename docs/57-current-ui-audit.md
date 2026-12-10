# Current UI audit and small-change plan

Date: 2026-12-09. Scope: improve the **current** app in place. Keep the sidebar, header, panels, drawers and dialogs. No redesign. Audit was done from the code, because the packages are not installed on this machine and the app could not be started. Screens still need a visual check at 1280px and 390px once it runs.

## 1. Whole-app quick wins (shared files, low risk)

| # | Today | Change | File |
|---|---|---|---|
| G1 | Base text 14px / 20px line | 15px / 22px on desktop (phone fields already 16px) | `app/globals.css` |
| G2 | Buttons 36px high, 14px | 40px, 15px; main button in drawers 48px | `components/ui.tsx` `Button` |
| G3 | Inputs 40px, 14px | 44px, 15px | `elements.tsx` `inputClassName` |
| G4 | Panel title 15px, page title 24px | 17px and 26px | `ui.tsx` `Panel`, `elements.tsx` `PageHeader` |
| G5 | Tables 14px, names plain | Cells 15px; name 16px bold with phone or reason on a second 14px line; headers 13px, not uppercase | `data-table.tsx` + table cells |
| G6 | Status pill 12px; **Confirmed and Completed share one colour** | 13px with a dot; Completed grey, Confirmed blue, Checked in green, Cancelled/No-show red | `ui.tsx` `StatusPill` |
| G7 | 15 places use 10–11px text (calendar cells, slot times, "Urgent", detail labels) | Never below 12px in calendar cells, 13px elsewhere; uppercase tracked labels become normal case | `reservations-page.tsx`, `calendar-ui.tsx` |

Grey text (#5c6b78) already passes contrast; no colour change needed.

## 2. Navigation

- Hide **Finance, Inventory, Archive center, My schedule** behind per-clinic module switches (study [55](55-core-workflow-study.md), build step 1). Staff stays for admins only.
- Rename **Overview → Today** and **Reservations → Schedule**; use one verb, **Book**, everywhere ("New appointment" today).

## 3. Per workflow

**Today (Overview)** — `dashboard-page.tsx`
- Keep the layout: metric tiles, then two panels.
- Rename vague tiles "Agenda / Follow-ups / Clinic" to "Appointments today", "Calls due", "Waiting for reply".
- Show upcoming appointments as a table: Time, Client, Doctor, Status, one action.
- Remove Finance and Inventory from Quick actions.

**Schedule** — `reservations-page.tsx`
- The desktop search box in the header **does nothing** (no handler). Wire it to client search or remove it.
- Replace the big rounded tinted toolbar card with a plain toolbar line like other pages; drop the "N providers visible" chip.
- Calendar text sizes per G7.

**Book** — `appointment-booking-modal.tsx`
- Keep the dialog. Order fields Who → Why → When; tuck Priority and Location under "More details".
- Keep the "Confirmed by phone" tick next to the Book button.
- Two booking flows exist (this modal and `guided-quick-book-flow.tsx`, ~1,800 lines each). Use one on desktop; review the second for removal later.

**Appointment drawer / finish visit** — `reservations-page.tsx` (`AppointmentDetail`)
- Merge "Date and time", "Reserved time" and "Duration" into one line.
- Put the next status button (Check in / Complete) at the top.
- Turn the 12px uppercase "Schedule actions" heading into a normal label.
- **Gap:** Complete has no place for procedure, notes or next step; only payment and follow-up suggestions appear afterwards. Add a short "Complete visit" form in the same drawer (study 55, step 4). This is the one structural addition.

**Clients list** — `client-hub-page.tsx`
- Merge Client, Client code and Phone into one cell (name bold, phone and code below).
- Add a **Next step** column.
- Change the subtitle "Organization-scoped identity, duplicate review…" to "Find a client or add a new one."

**Client profile** — `client-hub-page.tsx`
- Order the panels: Follow-ups → Visit history → Details → Payments.
- Make the header action **Book**. Move Merge duplicate and Archive into a "More" menu (Archive is an open panel today).
- History dates at 14px, not 12px.

**Follow-ups** — `followup-work-queue.tsx`, `staff-followup-actions.tsx`
- Keep the table; hide the "Status board" view toggle.
- The client cell has three lines (link, phone, code); trim to name + phone.
- The log drawer offers only "Spoke to client / No answer" from a dropdown. Change it to outcome buttons (Answered, No answer, Busy, Switched off, Wrong number) and a required next step ([54](54-notification-engine-plan.md); build step 3). This is behaviour, not styling.

## 4. Cleanup found
`patient-detail-page.tsx` and `patient-workspace.tsx` are not used by any route (`/patients` redirects to `/clients`). Remove them in a later pass after the tests confirm it.

## 5. Order of work

1. **G1–G7** in one change: shared components only, then check screens at 1280px and 390px.
2. **Navigation:** module switches and renames.
3. **Screen tidy:** Today, Schedule toolbar and search, Clients columns, profile order. No API change.
4. **Behaviour:** Complete visit form, follow-up outcomes and next step. These need API work and tests.

## Batch 1 result (2026-12-09, uncommitted)

**Root cause found:** the base CSS set `html { font-size: 14px }`. Every Tailwind size is in rem, so the whole app rendered at 87.5% (`text-sm` 12.25px, `text-xs` 10.5px, buttons ~31px).

**Changes:**
- Root restored to 16px, body text 15px.
- `text-sm` 15px and `text-xs` 13px via `@theme`.
- Buttons 40px, inputs 44px, panel titles 17px, page titles 26px.
- Table headers 14px grey.
- Status pills get a dot; Completed grey, Checked in green, Scheduled amber.
- All 9–11px text raised: 12px in calendar cells, 13px elsewhere.
- Uppercase labels changed to normal case.

**Checks:**
- Web tests: 181 passed, 0 failed.
- Typecheck, lint and webpack build exit 0.
- Local eye-test clinic checked at 1280px (Overview, Schedule, Clients, Follow-ups) and 390px (Follow-ups, Schedule): no sideways overflow, no text under 12px.
- Logs: `.codex-temp/batch1-*.log`.

**Seen during the check (for batch 3):**
- Month → Day loses the chosen date.
- Month cells cut off "36 appointments".
- Calendar blocks show the raw "CheckedIn".
- Filter bars wrap to two rows on desktop and fill the first phone screen.

## Monochrome pass (2026-12-10, uncommitted)

[Design system](58-design-system.md) applied.

**Checks:**
- Web tests: 181 passed, 0 failed.
- Typecheck, lint and webpack build exit 0.
- Local clinic checked at 1280px (Overview, Schedule, Follow-ups) and 390px (Schedule): no sideways overflow.
- Logs: `.codex-temp/mono-*.log`.

**Note:** the local dev server does not reload `globals.css` changes; restart it after editing tokens.

**Still open for batch 3:** pages show two filled buttons (top-bar "Book appointment" plus a page action such as "New follow-up"); make the page action secondary.
