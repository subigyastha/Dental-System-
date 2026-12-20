# Current progress

Updated: 2026-12-20. Latest release [PR #9](https://github.com/subigyastha/Dental-System-/pull/9), e60f3c1 (production). Start with the [handoff](63-handoff.md): owner decisions, branches and next work.

## Current slice

UI improved in place on local branches (not pushed). Design: [58 design system](58-design-system.md), [61 forms](61-form-designs-and-flows.md). Rounds 1–3 are on `codex/ui-refresh`.

**Wave 4 integration** (branch `claude/frontend-integration-328230`): merged W1 edit/reschedule (Form 2, Priority removed, "Move that one here"), W2 visit sheet at Complete (procedure, note, payment, follow-up, Undo), W3 Today screen and five-item nav, W4 staff setup (Doctor/Reception/Admin drawer, doctor hours, phone-only staff with a hidden `@no-email.invalid` address), and WhatsApp Stage A (pre-filled message, sent log, reply record).

Fixes made while integrating:
- WhatsApp branch was based on e60f3c1; its follow-up table changes were re-applied onto the new table. WhatsApp is an icon button in table rows, a full button on the status board and client pages; rows wrap on phones.
- Phone (375px): clinic name no longer runs into the top-bar icons; the AD/BS toggle is narrower; bottom-bar labels are 13px and fit in full.
- Appointment drawer footer (Complete, Cancel, No-show) now stays on screen on phones; it was pushed below the fold.
- Note: an unlayered `button { font: inherit }` rule overrides Tailwind text sizes set on buttons. Put text sizes on an inner span.

Next: time-based booking UI ([plan 62](62-time-based-booking-plan.md) §3–4) once the backend contract (doc 64) is ready.

## Verified

- Wave 4 checks (2026-12-20, [logs](../.codex-temp/w5/)): web typecheck, eslint, calendar 12, pwa 8, workspace-boundary 66, api-client 32, phase-two 111, extra tests 13 (duration-stepper, duration-choices, forms-round-edit, forms-round-visit); API typecheck, v1 197, auth 54; API and web builds pass. All zero failures.
- Browser walk on the eye-test database at 1280 and 375px: Today and nav; booking without Priority; Complete visit sheet with Undo (payment saved once, follow-up set); Cancel with reason and "Call later"; staff setup with a phone-only doctor and hours; module switches (finance and access matrix hidden, then restored); WhatsApp drawer (not sent).
- [Release CI](https://github.com/subigyastha/Dental-System-/actions/runs/38935475067): 436 passed. Production migration 28 applied ([evidence](50-free-plan-performance-release.md)).

## Remaining

1. Not walked: No-show (shares the Cancel sheet), W1 edit/reschedule and "Move that one here", WhatsApp reply record.
2. Small issues: a follow-up made by Cancel → Call later is titled "Check-in: …"; Today rows open only from their button; the booking success shows a raw date; the follow-up table is tight at 1280px.
3. Signed-in production acceptance and physical iOS/Android checks; Render idle sleep.

Local eye-test database `workflow_eye_test_20261009`: main servers on 3102/4102 via `.codex-temp/eye-test-servers.cjs`; the API runs from `dist`, so rebuild after API edits.
