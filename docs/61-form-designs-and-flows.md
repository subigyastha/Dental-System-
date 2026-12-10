# 61. Form designs and flows (S1)

Date: 2026-12-10. Design only, no app code. Boards: "Forms round" rows on the [canvas](https://claude.ai/artifact/TmKFWJey743tCuKPz1rufC) (Form 1–5). Follows [60](60-next-round-plan.md) §1–4, [58](58-design-system.md) §6, [59](59-ux-interaction-study.md) §7–9.

## Shared rules

- Drawer 520px on ≥640px; full-width bottom sheet (92% height) on phones.
- Order: client card on top, then the fields, then **one sticky footer** with the summary line and every button.
- One filled button per footer. Selection is soft blue (`--accent-soft`, blue border), never black.
- Phone: 48px targets, 16px inputs; text never under 13px.
- Amber = warning and past times; red = error, late, cancel.
- Undo over confirmations, except the owner's required past-booking confirm.

## Form 1 · Booking

- **Fields:** client (prefilled, or search by name/phone with "+ New client" and match review), doctor (segment), procedure (service chips with length + Other with name box), duration (− / + in 15 min steps, from 15 min; service fills it), date (Today, Tomorrow, next day, Pick date… AD/BS), time (Morning / Afternoon groups), notes (optional). No priority.
- **Times:** free times in white; past times muted amber fill with a dashed amber border, no label (owner: colour only; screen readers hear "past"), still selectable (→ Form 5). Picking a time holds it; strip shows "14:00 is held for you · 4:32".
- **Footer:** "Thu 10 Dec · 14:00–14:45 · Dr. Sharma / Filling · client" + Cancel, **Book** (disabled until client + time).
- **States/errors:** hold ended (amber, pick again); time taken on Book (red, times refresh, nothing booked); no free time (grey strip with next free time + Show); network error keeps the request id; changing doctor/length/date reloads times and releases a hold that no longer fits; closing with changes asks "Discard this booking?".

## Form 2 · Edit and reschedule

- Same picker as booking. Client read-only, its line shows "Now: Thu 10 Dec · 14:00–14:45 · Dr. Sharma". The current slot shows dashed as "Now".
- Notes/procedure change with the same length saves without picking a time. Longer length that no longer fits → amber "14:00 doesn't fit 1 h. Pick a new time."; Save waits.
- Reschedule = same drawer, date first, doctor/procedure/length folded.
- **Footer:** "Move to Fri 11 Dec · 10:00–11:00" + Cancel, **Save change**.
- **Errors:** time taken (red, old time kept); changed by someone else ("Reload"); completed/cancelled/no-show visits have no Edit time.

## Form 3 · Appointment details, Complete, Undo, Cancel/No-show

- **Details:** client (with Call) → status chip → When, Doctor, Procedure, Notes, Payment, Next step.
- **Footer:** ⋯ More (Reschedule, Cancel, No-show, Archive), Edit, and the one status action filled (Confirm / Check in / Complete). Cancel and No-show only before check-in (server rule: CheckedIn → only InProgress/Completed).
- **Complete** opens "Next follow-up" in the same drawer, required: Follow-up call (1 week, 2 weeks, 1 month default, 3 months, 6 months, Pick date; reason chips; optional note), **Book now**, or **No follow-up** (reason chips). Second **Complete** saves.
- **Undo (delayed send):** the server cannot move an appointment back out of Completed, so Undo is done in the app:
  1. Pressing Complete shows the visit as Completed at once, with a toast "Completed · call on Thu 7 Jan · Undo" and a 10 s countdown. Nothing is sent yet.
  2. Undo inside 10 s: the drawer goes back to Checked in with the chosen next step still filled in. Nothing was saved, so nothing to reverse.
  3. After 10 s, or as soon as the drawer closes, another appointment opens or the page is hidden/closed, the app sends Complete and then the follow-up step (same request ids, so a retry never doubles).
  4. If the send fails, an amber strip says "Not completed yet. Try again" and the visit stays Checked in.
  - Risk: a crash or lost power inside the 10 s window loses the Complete; staff see the visit still Checked in and press Complete again.
- **Cancel / No-show:** reason chips, then "What next?" (Rebook now, Call later with presets, No follow-up). Red filled button.
- **Errors:** "Refresh before updating" on conflict; if the follow-up save fails after Complete → amber "Visit completed; follow-up not saved. Try again."

## Form 4 · Follow-up log and row Book

- **Row:** one visible button **Book**; the whole row opens the log drawer; ⋯ for History. Late due dates in red words ("8 Dec · late").
- **Log drawer:** client + tap-to-call on top; **Answered / No answer** (56px); note chips per outcome (will book, doing well, will call back, not interested / ringing, switched off, busy, wrong number) + free note; next date presets (Answered → 1 week, No answer → tomorrow), required.
- **Footer:** Cancel, Save, **Save and book** (Answered only).
- **Save and book:** saves the call with the follow-up still open and due today, then opens Form 1 with client and last doctor filled. The follow-up closes as "Booked" only when the booking is confirmed; abandoned → late (red) tomorrow. Same rule as Book now on Complete.
- **Outcomes, simplest form:** keep two buttons (Answered / No answer, today's `reached` / `no_answer`). Busy-call back, Switched off (unreachable) and Wrong number are No answer note chips, saved as the note. No database change. Wrong number also shows "Update phone".
- **Errors:** red "Couldn't save" strip, retry with the same request id.

## Form 5 · Past booking (plan §3a)

1. Pick a past time in Form 1. Footer turns amber: "This time has passed (Thu 10 Dec, 09:00). Log it as a past booking?" → **Log past booking** / Pick another time. No hold.
2. "What happened?" required: **Completed** → Form 3 Next follow-up step → save; **Cancelled** or **No-show** → reason chips + What next → save.
3. Saved appointment shows its final status + "Logged later" tag; payment and visit record as usual.
- **Errors:** doctor already busy then (red); beyond the day limit (dates disabled); retry keeps the request id.

## Flows end to end

- **Booking → visit → follow-up → booking:** Form 1 Book → schedule → details (Form 3) Check in → Complete → Next follow-up (call in 1 month) → Undo window → follow-up row appears on the due date → row click → Form 4 Answered "will book" → Save and book → Form 1 prefilled → Book. Staff then close the follow-up (A7 would automate).
- **Book now** on Complete: the visit is completed and a "Book next visit" follow-up is kept open, due today; then Form 1 opens prefilled. When the booking is confirmed the app closes that follow-up as "Booked" (existing close action). If booking is abandoned the follow-up stays open; from tomorrow it is late and shows in red on the follow-up list and Today, so nobody is lost.
- **Past booking:** Form 1 past time (or empty past slot on day grid) → confirm → outcome → (Completed: Next follow-up) → saved with "Logged later".

## Server changes

- **Needed:** past times flagged and the log-past action (S6), with a 30-day limit. Nothing else.
- Undo uses a 10 s delayed send; No follow-up stores its reason in the complete note and closes any open follow-up (existing PATCH).
- "Closes as Booked after booking" is two calls from the app (book, then close). Optional later: A7 does both in one server transaction.
- Contact outcomes: no migration (chips map to `no_answer`).

## Owner decisions (2026-12-10)

1. Undo by delayed send: explained above; to confirm.
2. Past times: colour only, no label.
3. Book now / Save and book: follow-up stays open, due today, and closes only after the booking is made; an unfinished one shows late.
4. Contact outcomes: simplest way, no database change (chips under No answer).
5. Past bookings: up to 30 days back.
