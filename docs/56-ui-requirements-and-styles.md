# UI requirements and style options

Recorded 2026-12-09. The owner's two main concerns with the current app are that text is **hard to read** and that interactions **aren't smooth**. The core workflow (55) and the reliability of saves and reminders running in the background have to work every time. Screens are on the [design canvas](https://claude.ai/artifact/TmKFWJey743tCuKPz1rufC). This also takes in the decisions in [54](54-notification-engine-plan.md): one next step per client, no answer must end in a next step, family links.

## Three style options

| | A. Classic menu | B. Big buttons | C. Task feed (recommended, with B's sizing) |
| --- | --- | --- | --- |
| Home | Tabs plus lists of sections | 4–6 large tiles: Book, Calls, Today's patients, Requests, Find client | One list of cards in order of urgency. Each card has one or two large actions (Confirm, Call, Check in, Complete) |
| Feels like | The current app, tidied up | A ticket machine: one job per tile | An inbox: work it down to empty |
| Best for | Staff who want to see everything at once | Staff new to the app, and one-handed use | Daily reception and doctor work, because it matches "one next step per client" |
| Risk | Small text and buttons creep back in; lots of reading | Little overview; more screens to step through | Browsing the schedule needs its own tab (kept) |

**Recommendation:** the C task feed for Today, with B's large type and buttons everywhere, and A's five tabs kept for Schedule, Follow-ups and Clients. The desktop uses the same cards in columns.

## Requirements every screen must pass

IDs are used in design and code reviews. A screen ships only when all **Must** items pass.

### Legibility (L)
- **L1 Must:** body text at least 16px on phones and 15px on desktop. Secondary text at least 14px. Nothing below 13px, including badges and tab labels.
- **L2 Must:** text contrast at least 4.5:1, and 7:1 for names, times and amounts. Secondary grey no lighter than `#5c6b78` (5.5:1 on white).
- **L3 Must:** a status is never shown by colour alone. It always has a text label, and a shape too (dashed = Requested, solid = booked, struck through = Cancelled).
- **L4 Must:** client name, time and phone are the three largest items on any card. Names are never cut off without a way to see them in full.
- **L5 Should:** dates shown as BS first with AD under or beside it; numbers in fixed-width digits; times in 24-hour format.
- **L6 Must:** still usable at 200% browser zoom and with the phone's large text setting, without text being cut off or screens scrolling sideways.

### Interaction (I)
- **I1 Must:** touch targets at least 48×48px on phones with at least 8px between them. On desktop, at least 40px.
- **I2 Must:** on phones the main action sits at the bottom, within reach of the thumb. There's one main action per screen.
- **I3 Must:** tap limits for core tasks, starting from Today. Log a call outcome in 3 taps or fewer. Quick add a booking for a known client in 4 or fewer. Check in a client in 1, complete a visit in 3 plus typing. Confirm a request in 3 or fewer.
- **I4 Must:** suggested defaults are filled in (next follow-up date, duration, doctor). The phone field opens the number keypad.
- **I5 Must:** a reversible action gives **Undo** for 5 seconds instead of asking "Are you sure?". Only cancel, stop and delete ask for confirmation, and cancel needs a reason.
- **I6 Must:** nothing works only on hover, and screens never stack a pop-up on top of another pop-up.
- **I7 Must:** a tap shows a response within 100ms. Moving between screens takes under 300ms on a mid-range Android phone. Loading shows grey placeholders that keep the layout steady instead of a full-screen spinner.
- **I8 Must:** a client cannot be left without a next step (54). After a no-answer, Save stays disabled until Book, a next date or Stop is chosen, and the button says why.
- **I9 Should:** on desktop, `/` focuses search, `N` opens quick add, and Enter saves the open form.

### Reliable background work (R)
- **R1 Must:** every save appears instantly and shows its state on the item itself: *Saving…*, *Saved ✓*, *Waiting for connection* or *Couldn't save · Retry*. No silent failures.
- **R2 Must:** writes are queued on the device with a unique key, so a retry after a timeout or a sleeping server never creates a second booking, call log or payment. Booking already works this way; it extends to calls, visits and follow-ups.
- **R3 Must:** typed notes and forms are saved as drafts on the device and restored after closing the app, switching apps or losing signal.
- **R4 Must:** when a slot clashes because someone else booked it first, the app keeps what was entered, says who took the slot, and offers the next free times. It never fails with a generic error.
- **R5 Must:** lists (Today, the call list, the schedule) refresh when the screen is opened, after every save, when the app comes back into view, and every 60 seconds while it's open. A client leaves the call list for everyone as soon as one person resolves the call.
- **R6 Must:** when the free-plan server is waking up, the app shows one quiet "Connecting…" line and queues saves. Never an error page.
- **R7 Must:** scheduled jobs (the morning list, alerts) can run twice without sending twice. A missed or failed run raises an alert on the admin's Today screen, and each run's last result is visible in Settings.
- **R8 Must:** automated checks run each core flow at 390px and 1280px, including offline, slow-network and repeated-tap cases, before every release.

### Accessibility (A)
- **A1 Must:** real buttons, links and labelled fields; icon-only buttons have spoken labels; keyboard focus is visible.
- **A2 Should:** animations respect the phone's reduce-motion setting; nothing flashes.

## How the current designs measure up

The first set of designs (v1 on the canvas) fails **L1** (11–12px labels and badges), **L3** in places (dashed and struck-through shapes missing on some cards), **I1** (36px chips, 34px toggles) and **I8** (no-answer could be saved without a next step). They also don't show **R1** save states. The v2 boards and the updated v1 boards fix these.

## Desktop v3 (2026-12-09)

Drawn in the recommended style for owner sign-off: Today, Schedule with appointment panel, Calls with contact note (outcome, per-person next step, visible history), Complete visit, Book with "Which family member?", and Client page with family and consent. All use 16px body, 15px secondary, 44px+ controls and a visible save state. Mobile is redrawn after desktop is signed off.

## Desktop v4: decided direction (2026-12-09)

The owner chose **not to reinvent the UI**. Desktop keeps the current app: the 272px sidebar, a sticky top bar, `PageHeader`/`MetricTile`, `Panel` with its title band, the right-side `Drawer` and the `Modal`. Changes:

- **Bigger text:** table cells 15px, client names 16px semibold with a second line, page title 26px, labels 13px or larger. This replaces the 14px/`text-xs` sizes.
- **Tables first:** Today, Calls and Clients use `data-table` style tables with 56px rows; clicking a row opens its drawer.
- **Pop-ups and drawers for every change:** booking is a dialog; logging a call, viewing a client and completing a visit are right-side drawers.
- **One filled button per view**, status chips with a dot and a text label, and title, search and **+ Book** sharing the top bar.
- These table and type rules are borrowed from the Soulful OS design system (row anatomy, header band, one accent action). The colours stay this app's own.

The v3 task-card boards are superseded. The mobile redraw comes next.
