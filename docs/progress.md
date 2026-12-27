# Current progress

Updated: 2026-12-27. Latest release [PR #9](https://github.com/subigyastha/Dental-System-/pull/9), e60f3c1 (production). Start with the [handoff](63-handoff.md): owner decisions, branches and next work.

## Current slice

UI improved in place on local branches (not pushed). Design: [58 design system](58-design-system.md), [61 forms](61-form-designs-and-flows.md). Rounds 1–3, wave 4, WhatsApp Stage A and time-based booking are merged on `codex/ui-refresh`.

**Wave 4 integration** (branch `claude/frontend-integration-328230`): merged W1 edit/reschedule (Form 2, Priority removed, "Move that one here"), W2 visit sheet at Complete (procedure, note, payment, follow-up, Undo), W3 Today screen and five-item nav, W4 staff setup (Doctor/Reception/Admin drawer, doctor hours, phone-only staff with a hidden `@no-email.invalid` address), and WhatsApp Stage A (pre-filled message, sent log, reply record).

- Note: an unlayered `button { font: inherit }` rule overrides Tailwind text sizes set on buttons. Put text sizes on an inner span.

**Time-based booking UI** (branch `claude/frontend-time-booking-9e7404`, merged with backend `claude/backend-time-booking-842880`; migration 29 applied on the eye-test DB only): Start/End fields (5-min steps, typing, 24-hour), day strip, live `booking/check` with one-tap fixes, Book / Book with overlap / Book outside hours, past start to past booking. Edit uses `adjust-time`; reschedule sends `endsAtIso`. Schedule cards sit at exact minutes, overlaps side by side with an Overlap mark; the drawer shows "Overlaps …" with fixes; heads-up toast after saving; "Overlaps today" on Today; tap an empty spot to book. Statuses are Booked → Confirmed → Completed. Small fixes from wave 4 done (follow-up title, Today name opens visit, readable success date, 24-hour staff hours).

## Verified

- Time booking checks (2026-12-27, [logs](../.codex-temp/tb/)): typecheck, source eslint, calendar 12, pwa 8, workspace-boundary 72, api-client 35, phase-two 116, web build (webpack). API unchanged since 2026-12-21: v1 226, auth 54, scheduling 26. Zero failures.
- Browser walk at 1280px: free booking, outside hours with "Move to 17:30", overlap with a fix button, Book with overlap, schedule Overlap marks, tap empty spot, drawer one-tap fix.
- Browser walk (2026-12-27): edit save keeps the same visit, Complete from Booked, past time, two tabs booking one time with heads-up; 375px Today, Schedule, details, edit, complete and booking forms have no sideways overflow.

## Remaining

1. Fixed 2026-12-27: `api-client.ts` CSRF retry now reads the v1 error envelope. The 67f1831 version read only a top-level `message`, so a second tab still signed the first one out.
2. To decide: follow-up default is 1 week in Complete but 1 month in past booking; overlap messages show the client code (ET-033), not the name; past booking accepts saved clients only.
3. Signed-in production acceptance and physical iOS/Android checks; Render idle sleep.

Local eye-test database `workflow_eye_test_20261009` runs in PostgreSQL inside WSL Ubuntu (starts with Ubuntu, stops with it). Servers: 3122/4122 via `.codex-temp/tb/servers.cjs` in the time-booking worktree. The API runs from `dist`, so rebuild after API edits. Root `.env` points at production Supabase.
