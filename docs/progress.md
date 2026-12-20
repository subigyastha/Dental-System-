# Current progress

Updated: 2026-12-20. Latest release [PR #9](https://github.com/subigyastha/Dental-System-/pull/9), e60f3c1 (production). Start with the [handoff](63-handoff.md): owner decisions, branches and next work.

## Current slice

UI improved in place on local branches (not pushed). Design: [58 design system](58-design-system.md), [61 forms](61-form-designs-and-flows.md). Rounds 1–3 are on `codex/ui-refresh`.

**Wave 4 integration** (branch `claude/frontend-integration-328230`): merged W1 edit/reschedule (Form 2, Priority removed, "Move that one here"), W2 visit sheet at Complete (procedure, note, payment, follow-up, Undo), W3 Today screen and five-item nav, W4 staff setup (Doctor/Reception/Admin drawer, doctor hours, phone-only staff with a hidden `@no-email.invalid` address), and WhatsApp Stage A (pre-filled message, sent log, reply record).

- Note: an unlayered `button { font: inherit }` rule overrides Tailwind text sizes set on buttons. Put text sizes on an inner span.

**Time-based booking UI** (branch `claude/frontend-time-booking-9e7404`, merged with backend `claude/backend-time-booking-842880`; migration 29 applied on the eye-test DB only): Start/End fields (5-min steps, typing, 24-hour), day strip, live `booking/check` with one-tap fixes, Book / Book with overlap / Book outside hours, past start to past booking. Edit uses `adjust-time`; reschedule sends `endsAtIso`. Schedule cards sit at exact minutes, overlaps side by side with an Overlap mark; the drawer shows "Overlaps …" with fixes; heads-up toast after saving; "Overlaps today" on Today; tap an empty spot to book. Statuses are Booked → Confirmed → Completed. Small fixes from wave 4 done (follow-up title, Today name opens visit, readable success date, 24-hour staff hours).

## Verified

- Time booking checks (2026-12-21, [logs](../.codex-temp/tb/)): web typecheck, eslint, calendar 12, pwa 8, workspace-boundary 72, api-client 34, phase-two 116, extra 12; API typecheck, v1 226, auth 54, scheduling 26; API and web builds. All zero failures. Phase-two and builds re-ran at 4dffe7a; typecheck, eslint and api-client after 67f1831.
- Browser walk at 1280px: free booking, outside hours with "Move to 17:30", overlap with a fix button, Book with overlap, schedule Overlap marks, tap empty spot, drawer one-tap fix.

## Remaining

1. Not walked: 375px, edit save, past time, Complete from Booked, two-tab heads-up toast (pane signed out; needs a user sign-in). Cleanup-only overlap can't occur with seeded services.
2. Fixed in 67f1831: Edit header shows Booked; a procedure change on an existing visit now uses the reschedule command (reason "Procedure changed"; PATCH refuses it); follow-up times are 24-hour; a CSRF token made stale by another tab is refreshed once and the save retried (the guard rejects before any handler; expired sessions still sign out).
3. Signed-in production acceptance and physical iOS/Android checks; Render idle sleep.

Local eye-test database `workflow_eye_test_20261009`: main servers on 3102/4102 via `.codex-temp/eye-test-servers.cjs`; the API runs from `dist`, so rebuild after API edits.
