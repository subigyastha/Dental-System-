# Automation study: reminders, notifications and auto-replies

2026-12-09. Research only; no code, schema or production changes. Prices are from web searches on this date and must be confirmed with each vendor before signing up.

## 1. What exists today

- **Staff-chosen reminders.** `FollowUpTask` stores `dueAt`, `dateOnly`, status, owner, summary and next action. Staff decide every reminder; automatic recalls were deliberately removed ([41](41-staff-directed-followups.md)). Today/Overdue views already use the Nepal clinic day ([44](44-followup-ui-and-visit-payments.md), [47](47-followup-table-and-status-board.md)).
- **Contact history.** `CommunicationLog` already has `channel` (call, whatsapp, sms, email…), `direction` (inbound or outbound), `source` (`manual`, `integration`, `import`), `result`, `responseText`, `metadata` (for provider message IDs), `purpose` and links to the client, appointment and follow-up task ([43](43-followup-data-model.md)). Delivery-only rows do not count as contact, which suits automated sends.
- **Appointments.** `Appointment.communicationState` defaults to "Unconfirmed".
- **Clinic settings.** `OrganizationSetting.reminderLeadMinutes` (default 1440, one day) exists but nothing sends anything with it. Organization and location both store `timezone` (default `Asia/Kathmandu`).
- **Client contact data.** `Customer.phone`, `normalizedPhone`, `email`, plus a `ClientPhone` table.
- **Unused queue table.** `Notification` (channel SMS/WhatsApp/Email/Push, status Queued→Delivered/Failed, `templateKey`, `recipient`, `scheduledFor`, `payload`) exists in the schema but no code writes to it. See [54](54-notification-engine-plan.md).
- **Missing.** No consent or opt-out field, no preferred-channel field, no message templates, no scheduled jobs (`.github/workflows/ci.yml` has no schedule), and the service worker (`apps/web/public/sw.js`) has no push handler.

## 2. Channel options for a clinic in Nepal

| Channel | Rough cost | Setup | Rules | Reliability | Two-way |
| --- | --- | --- | --- | --- | --- |
| **Local SMS** (Sparrow, Aakash) | About NPR 0.50–1.40 per SMS, prepaid credit packs, cheaper at volume | Days. Buy credits, get API token, register a sender ID (required on Ncell) | No message pre-approval. Marketing needs consent and easy opt-out | Reaches every phone, including basic phones | Sparrow sells inbound keywords on a 5-digit short code at extra cost; international gateways do not support it in Nepal |
| **WhatsApp Business Cloud API** | Utility templates about US$0.0034 (≈ NPR 0.47) each in Nepal; marketing about US$0.073. Since Oct 2026, messages inside the 24-hour reply window are billable too (third-party reports; confirm with Meta) | 1–3 weeks. Meta Business verification, dedicated phone number, template approval | Business-initiated messages must use an approved template. Free-form replies only within 24 hours of the client's last message | Good where clients use WhatsApp; fails silently for clients without it | Yes, full replies and buttons via webhook |
| **Viber Business Messages** | About €0.0008 per transactional message, but a €115/month minimum per country plus a validation fee (reseller figures) | Days to weeks through a partner such as Sparrow | Sender approval | Viber is popular in Nepal | Yes, conversational type |
| **Email** (e.g. Resend) | Free up to 3,000/month (100/day) | Hours. Verify a domain | Opt-out link for anything non-essential | Many clients do not read email | Replies go to an inbox, not the app |
| **Web push to staff** | Free (standard Web Push) | Code only: push handler, VAPID keys, subscription table | iPhone needs iOS 16.4+ and the app added to the Home Screen; permission must come from a button tap | Good on Android; iOS only when installed | No (staff tap to open the app) |
| **In-app list** | Free | Already exists (Today/Overdue views) | None | Only seen when someone opens the app | n/a |

Nepal has no do-not-disturb registry and the regulator was probing mass-SMS misuse in January 2026, so send only service messages to consenting clients and honour STOP/RADDA.

## 3. Staff reminders (first priority)

The app knows what is due; nobody sees it unless they open the app.

1. **Daily due and overdue digest.** Once each morning (for example 08:00 Nepal time), per clinic: "Today: 6 follow-ups due, 3 overdue, 14 appointments." Counts and client first names only. No diagnosis, procedure or notes.
2. **Push to staff phones.** Add a push handler to the installed web app. Staff tap "Turn on reminders" in their profile to subscribe. The digest is sent as one push per staff member, linking to the Follow-ups Today view. Pushes before timed reminders can come later.
3. **Fallback digest by email** for owners who prefer it, or where iPhone push is unavailable.

Rules: a push goes only to active users of that clinic who can see follow-ups, and only lists tasks inside their location scope (reuse the same query and access checks as the Today view).

## 4. Client-facing automation (later)

- **Appointment confirmation** when staff book, and a **day-before reminder** using `reminderLeadMinutes`. Text example: "Namaste Sita, your appointment at [Clinic] is tomorrow at 10:30. Reply 1 to confirm, 2 to cancel. Call 01-XXXXXXX to change." No procedure, doctor speciality or clinical detail.
- **Recall due.** Only when staff have scheduled a follow-up and ticked "send reminder to client". This keeps the staff-directed rule from [41](41-staff-directed-followups.md): the system never invents recalls.
- **Keyword auto-replies.** CONFIRM/1 sets the appointment's `communicationState` to "Confirmed by client". CANCEL/2 does **not** cancel automatically; it creates a staff task "Client asked to cancel" so booking and idempotency rules stay with staff. STOP/RADDA records opt-out and sends one final acknowledgement. Anything else gets "Thanks, the clinic will call you" and appears in the staff queue.
- **Logging replies.** Each outbound send writes a `CommunicationLog` row (`source = integration`, `direction = outbound`, `purpose = appointment_reminder`, provider message ID in `metadata`, no `result`). Each reply writes an inbound row with `result = reached` and `responseText`. Match replies by the provider's conversation or message ID first, then by normalized phone **within the sending clinic only**. If one number belongs to clients in two clinics, use a separate sender per clinic or ask staff to resolve it; never guess.

## 5. Constraints and how to meet them

- **Render free plan sleeps.** Scheduled work must be triggered from outside. Options:
  - **Supabase pg_cron + pg_net** calling a protected API endpoint: runs inside the existing database, minute-level schedules, free. Recommended. Note that pg_net does not retry, so the endpoint must be safe to call twice.
  - **GitHub Actions schedule**: free, but runs can be late and are switched off after 60 days without repository activity on public repos.
  - **Vercel cron (Hobby)**: once per day only, with up to an hour of drift. Fine for a morning digest, not for timed reminders.
  - Render may take 30–60 seconds to wake, so allow a long timeout or one retry.
- **Tenant scope.** The job loops clinic by clinic, using each clinic's timezone and settings. Every query filters by `organizationId` and location. Each send stores an idempotency key (`clinic + appointment + purpose + date`) first, so a repeated trigger never double-sends.
- **Consent and opt-out.** Add per-client fields: consent for service messages (yes/no, date, who recorded it), preferred channel, and opted-out date. Default is no consent. Opt-out by reply or by staff is immediate and permanent until staff record new consent.
- **No clinical details.** Fixed, reviewed templates only: name, clinic, date, time, clinic phone. No free-text from notes or medical fields is ever placed in a message.
- **Staff switch it on.** Every automation is off by default per clinic, with a separate switch for each type (staff digest, confirmations, day-before reminders, recalls). Only Owner/Admin can change them, and changes are audited.

## 6. Recommended phases

| Phase | What | Rough monthly cost |
| --- | --- | --- |
| **1. Staff digest (smallest useful step)** | Morning push + optional email digest of today's due/overdue follow-ups and appointment count. pg_cron triggers one API endpoint. Clinic switch, default off. | NPR 0 (free tiers) |
| **2. Consent and day-before SMS** | Consent/opt-out fields, two fixed templates (confirmation, day-before), outbound log rows, local SMS gateway. One-way, "call to change". | ~300 messages × NPR 0.5–1.4 ≈ **NPR 150–420**, plus the vendor's minimum credit pack |
| **3. Replies and auto-replies** | Keyword replies (1/2/STOP) via Sparrow short code **or** WhatsApp Cloud API webhook; inbound logging; "Client asked to cancel" tasks. | SMS short code: vendor quote. WhatsApp: ~NPR 150–300 for 300–600 utility messages, plus setup time |
| **4. Optional recall reminders** | Client message for staff-scheduled follow-ups where staff ticked "notify client". | Same per-message rates |

Viber's €115/month minimum is too high at this size.

## Open questions for the clinic owner

1. Do staff want a morning digest, a push before each timed follow-up, or both? What time of day?
2. Which staff phones are iPhones, and will they install the app to the Home Screen?
3. For clients: SMS, WhatsApp or both? Do most clients use WhatsApp?
4. How will consent be collected (verbal at the desk, a tick on the registration form)? Who records it?
5. What should the message say, in Nepali, English or both? Nepali text costs more SMS credits per message.
6. Should a "cancel" reply free the slot automatically, or always go to staff? (Recommendation: staff.)
7. Which clinic name and phone number should appear as the sender?
8. Monthly budget ceiling for messages?

## Sources

- SMS pricing and Nepal market rates: [Sparrow bulk SMS](https://sparrowsms.com/services/bulk-sms), [Sparrow pricing blog](https://sparrowsms.com/blog/bulk-sms-service-pricing/), [sent.dm Nepal SMS pricing](https://www.sent.dm/en/resources/sms-pricing/nepal-sms-pricing), [Aakash SMS API](https://aakashsms.com/?p=2951)
- Two-way SMS: [Sparrow two-way messaging](https://sparrowsms.com/blog/two-way-messaging-sparrow-sms), [Sparrow short codes](https://sparrowsms.com/services/sms-short-codes/), [Twilio Nepal guidelines](https://www.twilio.com/en-us/guidelines/np/sms)
- SMS rules and sender IDs: [Vonage Nepal SMS](https://api.support.vonage.com/hc/en-us/articles/204975828-Nepal-SMS-Features-and-Restrictions), [D7 Networks Nepal regulations](https://d7networks.com/sms/nepal/sms-regulations/), [sent.dm Nepal compliance](https://sent.dm/en/resources/sms-compliance/np-sms-guidance), [Kathmandu Post, Jan 2026](https://kathmandupost.com/national/2026/01/14/bulk-sms-calling-for-royalist-protests-sparks-privacy-concerns)
- WhatsApp: [Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), [Meta service messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages), [Nepal rate card (third-party)](https://www.useinvent.com/whatsapp-pricing/nepal), [Wati: Oct 2026 pricing change](https://support.wati.io/en/articles/16954666-whatsapp-business-platform-api-pricing-changes-service-messages-and-click-to-message-ads)
- Viber: [SMSBat Nepal pricing](https://smsbat.com/pricing/viber-business-messages/nepal/), [Infobip Viber pricing](https://infobip.com/viber-business/pricing)
- Email: [Resend pricing](https://resend.com/pricing), [Resend free tier](https://resend.com/blog/new-free-tier.md)
- Web push: [WebKit: Web Push on iOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), [Apple developer docs](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)
- Schedulers: [Supabase scheduling functions](https://supabase.com/docs/guides/functions/schedule-functions), [Supabase pg_net](https://supabase.com/docs/guides/database/extensions/pg_net), [GitHub Actions limits](https://docs.github.com/en/actions/reference/usage-limits-billing-and-administration), [Vercel cron usage](https://vercel.com/docs/cron-jobs/usage-and-pricing)
