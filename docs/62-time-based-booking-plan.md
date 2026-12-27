# 62. Time-based booking: free choice, clear information

Date: 2026-12-20. Owner direction:

- Book by start and end time, with no hard blocking rules.
- The form shows what is already booked and suggests adjustments; the person booking decides.
- Length in − / + 5 min steps.

Status: **plan for discussion**, nothing built.

## 1. How booking works today

| Rule | Where | Effect |
|---|---|---|
| Start must be a generated free slot (working hours, breaks, slot step, buffers) | `booking-availability.service.ts` hold step | Other times refused |
| Hold needed before confirming | hold + confirmation | Timer runs while choosing the client |
| Length 15–1440 min in 15-min steps | `appointments.service.ts:816` | No 10/20/25-min visits |
| Outside working hours refused | `scheduling.service.ts:329, 1519` | Hard stop |
| Same doctor never overlaps (buffer included, active statuses) | database constraint `Appointment_provider_time_no_overlap` | Hard stop, even for two people booking at once |
| Request id makes retries safe | confirmation | No duplicate bookings from retries |

## 2. Principle

**Inform, don't block.** Staff often overlap on purpose: a quick check while a long procedure numbs, a family seen together, a doctor with an assistant. The app's job is to:

- make every overlap visible before saving;
- make fixing it one tap;
- make overlaps easy to spot afterwards.

It never refuses the booking.

The only things still refused are **data errors**:

- end before start;
- longer than 24 h;
- a missing doctor or client;
- another clinic's data.

A retry with the same request id still never creates a second copy of the same booking. That is duplicate protection, not an overlap rule.

## 3. The booking form

Order as now: client on top, fields below, one footer.

**When**

- **Fields:** date, **Start** and **End**.
  - Each has − / + (5 min) and can also be typed.
  - End fills from the procedure length; moving Start moves End and keeps the length.
  - Length is shown as text: "45 min".

**Day strip for the chosen doctor**, directly under the time fields:

- A thin timeline of that doctor's day (working hours shaded, breaks hatched) with booked visits as grey blocks labelled "M33 14:00–14:15".
- Your new booking is a blue block on top of it.
  - **Overlap:** the overlapping part turns orange and shows "overlaps 10 min".
  - **Cleanup only:** if only the cleanup time overlaps, the block goes light orange with "cleanup 5 min".
- Tapping a free gap in the strip moves your booking there and keeps the length.

**One-line status** above the footer, plus fix buttons. No pop-ups, nothing disabled.

| Situation | Status | One-tap fixes |
|---|---|---|
| Free | Green "Free · 14:05–14:50" | — |
| Overlaps the same doctor | Orange "Overlaps M33 (14:00–14:15) by 10 min" | **Start after M33 (14:15)**, **End before next (14:40)**, **Shorten to fit (25 min)**, **Dr. KC is free** |
| Starts at exactly the same time as another visit | Orange, bold: "Same time as M33" | Same fixes |
| Outside hours, break, day off | Amber "After Dr. Sharma's hours (17:00)" | **Move to 16:15**, **Next working day** |
| Client already booked elsewhere at that time | Amber "M33 is with Dr. KC 14:00–14:30" | **Open that visit** |
| Start has passed | Amber "This time has passed" | Past-booking flow (as built) |

**Book button:** always enabled. Its label states the result: **Book**, **Book with overlap** or **Book outside hours**. No extra confirmation step, so it's one click either way, but nobody books an overlap without seeing the word.

**Edit and reschedule:** the same fields and strip; the visit being edited is left out of the check.

## 4. After booking: keep overlaps visible

- **Schedule:**
  - Overlapping visits sit side by side in the doctor's column, as cancelled-and-replaced visits already do.
  - Each gets a small orange "Overlap" mark.
  - Cards are placed at their exact minutes.
- **Details drawer:** shows "Overlaps M33 14:00–14:15" with **Adjust time**.
- **Today screen:** shows a line "2 overlaps today" listing them, so reception can sort them out in the morning.
- **Two people booking at once:**
  - The second person's live check may have been green, so after saving the app re-checks.
  - If a new overlap appeared, a toast says "Heads-up: Sita booked M33 at 14:00 for Dr. Sharma just now", with **Adjust**.
  - Nothing is lost; both bookings exist.
- **Audit:** the booking records "booked with overlap" or "booked outside hours", with who made it.

## 5. Server changes

1. **Remove the hard overlap constraint for staff bookings.** A migration drops `Appointment_provider_time_no_overlap`.
   - Normal indexes keep schedule reads fast.
   - This changes a core booking invariant ("never double-book"), so it needs the owner's explicit yes (D1).
2. **Check endpoint** `POST /v1/booking/check`, read-only.
   - **Input:** doctor, location, start, end, client, and the appointment being edited.
   - **Output:**
     - `overlaps[]` (who, times, minutes, cleanup-only flag);
     - `warnings[]` (outside hours, break, day off, clinic closed, client busy elsewhere);
     - `suggestions[]` (start after, end before, shorten to fit, next working time, other doctors free);
     - `dayBlocks[]` (working hours, breaks and booked visits, for the strip).
3. **Staff booking without a hold:**
   - takes start + end;
   - always saves, unless there are data errors;
   - returns the same overlap and warning info, so the toast in §4 can be shown;
   - keeps request-id duplicate protection.
4. **Length rule:** 5–1440 min in 5-min steps.
5. **Online and website requests keep the strict rules.** Slot list, hold and no overlap stay in place for public booking, where nobody is judging (D2).
6. **Phone free-time cards and suggestions** use real gaps between visits, so overlaps don't create negative gaps.
7. **Tests:**
   - overlap saved and reported;
   - cleanup-only overlap;
   - back-to-back (end = next start) is not an overlap;
   - cancelled, no-show or completed visits don't count;
   - edit excludes itself;
   - two simultaneous bookings both save and both report;
   - outside hours saved and flagged;
   - 5-min lengths;
   - replay safety;
   - public booking still refuses overlaps;
   - cross-tenant refused;
   - existing conflict tests rewritten to expect "saved with overlap".

## 6. Edge cases

- **Times:**
  - End before start, or over 24 h → inline error.
  - No crossing midnight.
- **Day strip:**
  - Many visits in one hour → the strip groups them as "3 visits 14:00–15:00"; tap to expand.
  - Very short visits (5–10 min) → minimum card height, time-only text.
- **Changing the booking:**
  - Changing the doctor redraws the strip; the times stay.
  - Moving a visit that others overlapped clears or updates their Overlap marks.
- **Same time:**
  - Same client, same doctor, same time → strong orange "This looks like a duplicate of M33 14:00", with **Open it**. It is still not blocked, but it's the one case worth an extra glance.
  - Same client at overlapping times with two doctors → amber, allowed.
- **Statuses:**
  - Check-in, Complete and No-show work as now.
  - The no-show timing rule uses each visit's own end time.
- **Other parts of the app:** reports, follow-ups, past booking and Undo are unaffected.

## 7. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| D1 | Remove the "never double-book" database rule for staff bookings | **Yes**, replaced by the visible warnings above |
| D2 | Online/website requests keep strict rules | **Yes** |
| D3 | Book button wording ("Book with overlap") instead of an extra confirm | **Yes**, one click |
| D4 | "Overlaps today" line on Today and Overlap marks on the schedule | **Yes** |
| D5 | Length: Start/End with − / + 5 min, length as text | **Yes** (owner agreed) |

## 8. Build plan (after the decisions)

1. **Server session:** §5 with tests. Server files and the migration only.
2. **Web session**, after the server contract:
   - Start/End fields, day strip, status line and fix buttons in booking, edit and reschedule;
   - exact-minute cards with Overlap marks;
   - the toast after saving;
   - "Overlaps today" on Today (after W3 merges).
3. **Check here:** browser walk of overlap, cleanup-only overlap, outside hours, two tabs booking the same time, edit, duplicate, past time, and phone.

This work replaces the free-time list in W1's edit form. Merge W1 first; the web session then swaps the list for Start/End.
