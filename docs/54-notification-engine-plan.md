# Notification engine, call list and family contacts: working plan

2026-12-09. Plan only; no code, schema or production changes. Builds on [53](53-automation-reminders-study.md) (channels and costs) and stays in line with the core workflow in [55](55-core-workflow-study.md). Owner answers from the brainstorm are marked **Decided**. Where they change 55, the last section says so.

## 1. The rule behind everything: one next step per client

**Decided.** Every active client has exactly one next step at any time:

| Next step | Where its date comes from | Shown as |
| --- | --- | --- |
| **Booked** | The upcoming appointment. Its reminder calls (below) are the follow-up. | "Booked 12 Dec 10:30" |
| **Follow-up** | One open follow-up with one date (after treatment or recall) | "Call 15 Dec" |
| **Stopped** | Client said they will not come any more. This is the only use of Stop. | "Stopped: not returning" |

What this means in practice:

- **Only one open follow-up per client.** Scheduling a new date replaces the old one; it never adds a second. The database enforces this with a unique rule on open follow-ups per client, in addition to the screens.
- **Booking closes the open follow-up as "Booked"** and links it to the appointment. The appointment's reminder calls then carry the client, so there is no second date to keep track of. If the client cancels or doesn't come, they return to the list and need a new next step.
- **A treatment being finished is not a Stop.** The next step becomes a recall, with a suggested date of 6 months (from 55).
- **"No next step" is a warning, not an allowed state.** Clients with a completed visit but no booking, follow-up or Stop show in a small "Needs a next step" group. This should apply only to visits after go-live, so old records don't flood the list.
- **Before go-live:** count clients who already have two or more open follow-ups. Staff pick which one to keep; the others close with a note and are never deleted.

## 2. The daily call list (one clinic list, always up to date)

**Decided:** one list for the whole clinic. The 08:00 push is only a nudge with counts: "9 to call: 3 today's reminders, 2 tomorrow unconfirmed, 3 follow-ups, 1 no-show." The list itself is worked out from current data every time it is opened, after every save, and every few minutes while open. A client leaves the list as soon as their call is resolved, whichever staff member resolved it.

**Contents, in order, decided for day one:**

1. **Today's reminder calls.** Today's appointments that haven't had a reminder call yet.
2. **Tomorrow's unconfirmed bookings.** The confirmation call.
3. **Overdue follow-ups.** Oldest first; doctor-requested ones are marked.
4. **Follow-ups due today.**
5. **Yesterday's no-shows** that have no new next step.
6. **No-answer retries**, highlighted (for example "No answer ×2").

Pending booking requests stay at the top of Today, as described in 55.

**One card per phone number.** A client who appears for two reasons gets one card showing both reasons. Family members who share a number are grouped on one card ("1 call · Sita (8) and Ram"). Each person on the card keeps their own next step.

## 3. Ending a call: staff decide, the app keeps the record

**Decided:** no automatic rules about retries, such as "after 3 no-answers try WhatsApp". The app shows the contact history clearly and staff decide how to approach the client next. What matters is that every attempt is recorded in a consistent way.

**Contact note with reason tabs.** One small form, used for calls, WhatsApp and SMS:

1. **Outcome tab (one tap, required):** Answered · No answer · Busy, call back · Switched off/unreachable · Wrong number.
2. **Reason tab (one tap, pre-selected from why the client is on the list):** Reminder · Confirmation · After-treatment check · Recall · No-show · Other.
3. **Channel:** filled in from the button used (Call, WhatsApp, SMS); staff can change it.
4. **Open note (optional):** free text, for example "will come after Dashain".
5. **Next step:** **Book**, **Next follow-up** date, or **Stop** (only for "not coming any more"). As decided earlier, a card can't be closed with nothing.

**History on the card.** The last few attempts are shown as a short line, for example "No answer (call) 3 Dec · Busy (call) 5 Dec · WhatsApp sent 6 Dec". Staff see the pattern and choose. The app suggests nothing.

**Storage.** This uses the existing communication history ([43](43-followup-data-model.md)): outcome goes in `result`, reason in `purpose`, channel in `channel`, and the note in `responseText`. `result` currently allows only reached and no_answer, so the three extra outcomes need a small migration to its allowed values. Only Answered counts as successful contact.

**Reminder and confirmation calls** for a booking use the same form. The next step is the booking itself: Confirmed, Rescheduled, or Cancelled (reason needed).

## 3a. WhatsApp reminders: sent is not confirmed

**Decided:** a reminder counts as done only when the client responds. This matches common clinic software: "reminder sent" is a separate status from "confirmed", and an appointment becomes Confirmed only when the patient replies. Open Dental, Dentally, Dental Intelligence and YAPI all work this way (sources below). A WhatsApp read tick is not a reply.

How it works with Stage A, where staff send from the clinic's WhatsApp Business app:

- Tapping **WhatsApp** on a card opens the ready message and saves a "WhatsApp sent" entry. The card stays on the list, labelled **Sent, waiting for reply**.
- When the client replies in WhatsApp, staff open the card and save the outcome **Answered**, with a note if needed. For bookings, they then tap **Confirmed** or Rescheduled, and the card leaves the list.
- With no reply, the card stays (for example still unconfirmed at the 16:00 alert). Staff decide whether to call.
- A confirmed booking gets no more confirmation requests. An on-the-day reminder is still allowed if the clinic wants one.
- With Stage B later, a reply of YES, OK or 1 can set Confirmed automatically. Anything else goes to staff to read.

## 4. Family connections and children

**Decided:** a child always has their own client record (their own visits, follow-ups and history), even without a phone. The child's record is linked to the guardian's record. Other relatives get a simple "Family member" link.

- **New `ClientRelationship` link** within one clinic:
  - client A, client B, and a type: **Guardian → Child**, or **Family member** for other relatives
  - whether A is B's **contact person**
  - who created the link and when
  - archived rather than deleted
- **Child with a guardian:** the child's card shows the guardian's name and number ("Call Ram Shrestha, father"). Calls, WhatsApp and SMS go to the guardian. The number is read from the guardian's profile, not copied, so one change updates every linked child.
- **Messaging consent** for a minor is the guardian's. If the guardian opts out, every child linked to them is opted out too.
- **Messages never** combine clinical details of family members. A reminder names the child's first name, the date and the time only.
- **Simple family view** on the client page: linked members with a tap-through, and "+ Add family member" (search an existing client or create a child record pre-filled with the guardian's number as the contact).
- **Shared numbers stay allowed** ([09](09-client-identity-and-record-governance.md)). A shared number is never treated as a duplicate. When booking by phone, the app shows every client on that number: "Which family member?"

## 5. The notification engine

One part of the API decides what to tell whom and when. Channel adapters handle how it is sent. It is built on the unused `Notification` table already in the schema, which gains:

- `ruleKey`
- a unique `dedupeKey` (clinic + rule + target + date)
- `userId` or `customerId` as the recipient
- `readAt`
- an `InApp` channel

A new `NotificationRule` holds each clinic's settings: on/off (off by default), time, audience, channels and quiet hours. Only Owner and Admin can change it, and changes are audited.

- **Trigger:** Supabase pg_cron calls `POST /internal/notifications/run` every 15 minutes. Each clinic's rules run at that clinic's local time. A repeated or late run never sends twice.
- **Rules at the start (from 55):**
  - the 08:00 morning digest
  - a new booking request has arrived
  - tomorrow is still unconfirmed at 16:00

  No further alert rules are planned. The owner prefers staff judgement guided by the visible history over extra automation.
- **Recall reminders to clients** later use the same engine and the same one-next-step date. They are only sent when consent is on and the clinic has switched the rule on.
- **Every rule:** scoped to the clinic and location, no clinical text, consent checked before any client message.

## 6. WhatsApp and SMS

**Decided:** the clinic will create a WhatsApp Business app number.

- **Stage A (with the call list):** the WhatsApp button opens `wa.me/<number>?text=…` with a ready, non-clinical message for that reason (reminder, confirmation, recall). Staff send it from the clinic's Business app and it is logged as a manual WhatsApp contact. The SMS button works the same way through `sms:`. For children, the guardian's number is used.
- **Stage B (later):** automatic sending through the engine's SMS adapter (Sparrow or Aakash) and WhatsApp adapter (Meta Cloud API), with replies logged against the client. Check with Meta whether the new Business app number can later be connected to the API, or whether a second number will be needed.

## 7. Build order

1. **One next step:** the unique open follow-up per client, Book closing it as Booked, Stop limited to "not returning", and the duplicate review before go-live.
2. **Call list and call outcome card:** live list, grouping by phone number, the no-answer guard, Stage A WhatsApp and SMS links.
3. **Family links:** relationships, the guardian as contact, the family view, "Which family member?" when booking.
4. **Engine:** `Notification` changes, rules table, pg_cron, staff push, 08:00 digest and the two first alerts.
5. **Later:** consent switch, Stage B SMS and WhatsApp, client recall reminders.

Each step needs a migration review, tenant-isolation and retry tests, and clinic acceptance before production.

## 8. Differences from 55, for the main plan

- **Call list scope:** the owner now wants **no-shows, no-answer retries and today's reminder calls from day one**. 55 left no-shows for later.
- **Stop:** only for "will not come any more". "Not interested" means the same thing. Other cases (unreachable, finished treatment) need a next date or a recall.
- **One open follow-up per client** becomes a database rule, not just one row per client on screen. Appointment reminder calls are worked out from the booking and are not stored as follow-ups.
- **New:** family and guardian links, and child records without their own phone.

- **Contact note with reason tabs** (outcome, reason, channel, open note) replaces the quick-note chips in 55. There are no automatic retry rules.
- **A WhatsApp reminder is "Sent, waiting for reply"** until the client responds. Only a reply confirms.

## Settled since the first draft

- No-answer handling: the app shows history and suggests nothing; staff decide.
- WhatsApp reminder: done only when the client responds.
- Family: Guardian → Child, plus a general Family member link.

## Sources (reminder standard)

- [Open Dental: confirmation list](https://opendental.com/manual/confirmationlist.html), [Open Dental: eConfirmation setup](https://opendental.com/manual/econfirmationsetup.html)
- [Dentally: automatic reminders and confirmations](https://help.dentally.com/en/articles/3566498-setting-up-automatic-appointment-reminders-and-confirmations)
- [Dental Intelligence: appointment confirmations](https://educate.dentalintel.com/en/articles/7025849-confirmations-engagement)
- [YAPI: appointment reminders](https://help.yapiapp.com/dx/en/appointment-reminders.html)
- [ADA: appointment confirmations](https://ada.org/resources/practice/practice-management/appointment-confirmations)
