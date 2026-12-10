# Core workflow study: appointments, clients, visit records, follow-up

Recorded 2026-12-09 from the owner's answers in chat. This is a plan, not a release record. Automation research for reminders and auto-replies is in [53-automation-reminders-study.md](53-automation-reminders-study.md).

## Goal

Production shows only one workflow, and it must work equally well on a phone and a desktop:

**Booking → client record → visit record → follow-up → next booking.**

Everything else stays in the code but is hidden per clinic until it's needed again.

## Who does what

| Role (new label) | Existing role(s) it maps to | Daily work |
| --- | --- | --- |
| Doctor | `Provider`, `Owner` | Takes calls, quick-adds bookings on the phone, sees the schedule, writes visit records, sets the next follow-up |
| Reception | `Receptionist`, `Scheduler`, `Assistant` | Confirms requests, matches clients, makes follow-up calls, records outcomes, books |
| Admin | `Admin`, `Manager` (and `Owner`) | Clinic settings, adding staff, procedure list |

There's no permission grid in the visible UI. Each label is a fixed bundle of the existing permissions, so login and clinic-separation rules don't change. `Finance` and `InventoryManager` roles stay valid but aren't offered for now.

## The workflow, step by step

### 1. Booking comes in (three entry points)

| Source | What staff see | What happens |
| --- | --- | --- |
| Doctor takes a call | **Quick add**: name *or* phone, plus an optional time | Creates a **Requested** booking. If the phone matches a client, show a single "Same client: Ram Shrestha?" button; otherwise mark it as a new client. Reception completes the details later. |
| Website (dental landing page) | Request appears with a yellow **Requested** label | Reception taps **Confirm** (picks a slot) or **Suggest another time**. |
| WhatsApp (later, see study 53) | Same as the website | The message is parsed into a request; staff still confirm. |

Decision: **every outside or quick request needs staff confirmation**. A request does not reserve a time slot until it's confirmed. That keeps the existing single booking path, its duplicate-submit protection and the double-booking checks exactly as they are.

Open design choice: store requests as a separate `BookingRequest` record that turns into a normal appointment on Confirm, or as appointments with a requested status. A separate record is recommended, because it never touches availability or capacity logic.

### 2. Appointment day

Statuses on screen: **Requested → Unconfirmed → Confirmed → Checked in → Completed**, plus the exceptions Cancelled and No-show. This is the flow from the October feedback (WF-02), with Requested in front. Colours always come with a text label.

### 3. Visit record (at completion)

One short form on the appointment:

- **Procedure**: picked from the clinic's short list.
- **Notes**: plain text.
- **Payment**: amount and method, using the existing visit payment. No invoices.
- **Next follow-up**: type, date and note (see step 4). It's suggested and created only when the visit is saved, so staff stay in control (see the decisions below).

Not included now: full clinical charting, invoices, reconciliation, corrections and inventory use.

### 4. Follow-up

There are two kinds, and both already exist in the data model:

- **After treatment** (`TreatmentContinuation`): a check-up call a few days after a procedure. The date defaults from the procedure.
- **Routine recall** (`Recall`): six calendar months after the visit (WF-01).

Each follow-up is a single row: **client · type · due date · note**. Reception's outcome screen has only three controls:

1. **Note**: free text such as "no answer" or "call after Dashain".
2. **Book**: opens booking with the client filled in, and closes this follow-up once the booking is saved.
3. **Next follow-up**: pick a date and add a note (covers "no answer, retry" and "call later"). The **Stop** toggle closes it and stops future recalls ("not interested").

Each outcome is saved to the existing communication history, so nothing is lost.

### 5. Where follow-ups show

- **Today**: the home screen (on phone and desktop) shows today's appointments, pending requests, and follow-ups due today or overdue.
- **Follow-up table**: the most recent first, filterable by After treatment, Recall or All. One row per client, so a client with several open items appears once, showing the soonest item.
- **Client page**: the follow-up timeline, with the newest first.

## What production shows

| Keep (simplified) | Hide for now (switch per clinic) |
| --- | --- |
| Today (home) | Finance: invoices, reconciliation, corrections |
| Schedule (day list, 1–2 doctor columns) | Inventory |
| Requests | Archive center |
| Clients and client page | My schedule (the doctor filter on Schedule replaces it) |
| Follow-ups | Access-roles matrix, Platform admin (super-admin only) |
| Settings (Admin only): clinic, staff, procedures | Dashboard metrics beyond Today |

**Mobile nav:** Today · Schedule · **+** (Quick add) · Follow-ups · Clients. Settings moves to the profile menu. **Desktop:** the same five items in the sidebar.

### Simplified Schedule (1–2 doctors)

- Day view is the default, with one column per doctor and **one column on a phone**, plus a doctor switch.
- Week view stays and Month becomes a date picker only. There's no provider grid.
- Tapping a free slot opens booking; tapping an appointment opens a single sheet with the status buttons and the visit record.

### Simplified staff setup

Admin adds a person with name, phone or email, and a role (Doctor, Reception or Admin). Doctors get a working-hours row. That's the whole setup.

## How hiding works

There's already a per-clinic feature switch table (`/platform/features`), but nothing in the app uses it yet. The plan:

1. Add module keys: `finance`, `inventory`, `archive`, `my_schedule`, `access_matrix`, `booking_requests`, `automation`.
2. Both the web navigation and the routes read the clinic's switches. A hidden route redirects to Today.
3. The API refuses calls to a hidden module for that clinic, so a hidden screen isn't just invisible but actually closed.
4. Production clinics start with only the core switches on.

The code and data stay in place, so turning a switch back on restores the screen.

## Build order (each step is one small PR)

1. **Module switches** that gate navigation, routes and the API. Hide finance, inventory, archive, my schedule and the access matrix. No schema change apart from switch keys.
2. **Navigation and Today screen**: the new five-item nav and the Today home screen, built from existing data.
3. **Follow-up simplification**: two types, three-control outcome sheet, table showing one row per client.
4. **Visit record sheet**: procedure, notes, payment and next follow-up, filled in at completion.
5. **Quick add and Requests**: a `BookingRequest` record, the phone-match button and the Confirm / Suggest flow.
6. **Simplified Schedule and staff setup**: day-first views on phones, plus the three-role staff form.
7. **Website request form**: a public endpoint scoped to one clinic, with spam limits, feeding into Requests.
8. **Automation**: as recommended in study 53. WhatsApp requests feed into Requests too.

Steps 1–4 use existing data. Steps 5 and 7 add new records and need migration rehearsal plus clinic-separation tests.

## Review: gaps found and standard decisions (2026-12-09)

These decisions cross-check this study with [53](53-automation-reminders-study.md) and [54](54-notification-engine-plan.md). Where the owner hadn't answered, a standard default is used, and the owner can change any of them.

**Conflicts resolved**

1. **Staff-directed follow-ups stay.** [41](41-staff-directed-followups.md) removed automatic recalls. The visit sheet therefore *suggests* the next follow-up (after treatment: 7 days; recall: 6 calendar months), and it's only created when staff save the visit. Staff can change it or clear it.
2. **Call outcome screen.** The owner's three controls win over the four-step Call mode in 54. The screen has a Note with quick chips (**No answer · Call later · Doing well · Wants appointment · Not interested**), a **Book** button and a **Next follow-up** with Stop. Tapping "No answer" suggests tomorrow; tapping "Not interested" switches on Stop. The **Call**, **WhatsApp** and **SMS** buttons from 54 stay at the top of the card.
3. **Doctor's quick add with a time.** If the doctor picks a free time, it becomes a real **Unconfirmed** booking that holds the slot and is flagged "details needed". Otherwise the doctor could promise a time that reception then gives away. Without a time, it's a **Request**. Website and WhatsApp bookings are always Requests.

**Gaps added**

4. **Search everywhere.** One client search by name or phone, at the top on desktop and as a search icon on phones. It is the first step of booking.
5. **Duplicate clients.** Quick add and Requests match by phone first. Name-only entries show a "Possible match" list before a new client is created.
6. **Consent to messaging.** A "OK to message (WhatsApp/SMS)" switch on the client, defaulting to *yes* for clients who gave a phone number in the clinic, *no* for website requests until they tick it. It's needed before any automation.
7. **Reschedule and cancel.** These live in the appointment sheet. Cancelling requires a reason (SC-03), and rescheduling keeps the history.
8. **Ageing requests.** Unconfirmed requests older than 2 hours during opening hours go to the top of Today and the morning digest.
9. **Dates.** BS and AD side by side, as already built. The interface is in English for now.

**Open questions answered with standard defaults**

| Question | Default |
| --- | --- |
| After-treatment follow-up days | Clinic default 7 days; each procedure can override it |
| Quick add needs a phone? | A name alone can be saved, but a phone number is required before a booking is Confirmed |
| Reception edits visit notes? | View only; reception adds follow-up notes, not clinical notes |
| Starting procedure list | Consultation, Scaling & polishing, Filling, Root canal, Extraction, Crown/Bridge, Denture, Orthodontic review, Whitening, X-ray, Review check (editable in Settings) |
| Website spam protection | Hidden honeypot field plus a rate limit per phone and per IP, and a phone number is required. No CAPTCHA or OTP at first. |
| Digest recipients (54) | One clinic list to Reception at 08:00, plus each doctor's own Requests and follow-ups |
| Call list scope (54) | Overdue and due follow-ups, pending Requests, tomorrow's unconfirmed bookings. No-shows come later. |
| First urgent rules (54) | New booking request; tomorrow still unconfirmed at 16:00 |
| WhatsApp | Stage A first: buttons that open WhatsApp with a ready message; staff press send |

**Updated by owner decisions in [54](54-notification-engine-plan.md):** every client has exactly one next step; no-answer must end in Book, a next date or Stop; Stop means "not returning" only; the call list includes no-shows, retries and reminder calls from day one; children get their own records linked to a guardian. These replace the matching defaults above.

**Still for the owner later (doesn't block the screens):** whether the clinic's WhatsApp number can be moved to the API, and which staff phones need push notifications (iPhones need the app added to the Home Screen).
