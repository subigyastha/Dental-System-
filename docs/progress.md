# Current progress

Updated: 2026-12-10. Latest release [PR #9](https://github.com/subigyastha/Dental-System-/pull/9), e60f3c1. Local main and Render/Vercel production match e60f3c1. 

## Current slice

Core workflow focus: production narrows to booking → client → visit record → follow-up on mobile and desktop. Finance, inventory, archive and my schedule to be hidden via per-clinic module switches; requests need staff confirmation. Plan and build order: [workflow study](55-core-workflow-study.md). Automation: [channels](53-automation-reminders-study.md), [notification engine](54-notification-engine-plan.md). Design references: [canvas](https://claude.ai/artifact/TmKFWJey743tCuKPz1rufC) (v4 = current shell) and [UI requirements](56-ui-requirements-and-styles.md).

UI improved in place ([audit](57-current-ui-audit.md), [design system](58-design-system.md), [UX study](59-ux-interaction-study.md)). Done on branch `codex/ui-refresh` (local, not pushed): 16px type, soft-blue selection with amber/red warnings, Soulful tables, 520px drawers, follow-up log as Answered/No answer with note and next date, Save and book, schedule fits both doctors. Round 2 ([plan 60](60-next-round-plan.md), merged from four parallel sessions): duration − / + only; edit and reschedule pick from free times; schedule rows grow and long visits show as one block; search on its own line, top-bar client search, follow-up Book button, phone bar with Follow-ups/Clients; server can list past free times and log past appointments (`POST /v1/booking/past-appointments`). Form designs and flows: [doc 61](61-form-designs-and-flows.md) and canvas "Forms round". Owner decisions: 60-day booking limit, same-day follow-ups (In 2 hours, 17:00), booking closes the open follow-up and the visit sets the next one ([plan §3b](60-next-round-plan.md)).

Round 3, merged into `codex/ui-refresh`: forms build (appointment details in `appointment-detail-drawer.tsx`: Complete → required next follow-up, 10 s Undo, Cancel/No-show → What next; past booking in amber with confirm, outcome and "Logged later"; time-first and client-first booking, upcoming-booking strip, 60-day limit; same-day follow-up presets; booking closes the open follow-up). Module switches (study 55 step 1): finance, inventory, archive, my_schedule, access_matrix, booking_requests, automation; API refuses switched-off modules (403 `MODULE_DISABLED`), web hides them; `/platform` Clinic modules panel.

Round 3 browser walk passed. Fixed: edit/reschedule listed past times as available. Not built yet: Form 2 edit-form redesign (still old selects), confirm page still shows Priority. Open: "Move that one here" needs the appointment id; schedule reads don't show "Logged later" yet; past empty slots on the Day grid.

W4 staff setup (branch `claude/staff-setup-9791c4`, unmerged): staff table with ⋯ menu; drawer with name, phone or email, role Doctor/Reception/Admin (= `Provider`/`Receptionist`/`Admin`, see `staff-setup.ts`), doctors' weekly hours. Phone-only staff: hidden `@no-email.invalid` address, no password. Advanced roles need `access_matrix`.

Earlier releases: docs [41](41-staff-directed-followups.md)–[52](52-mobile-schedule-scroll.md), [developer handbook](workflow-system-developer-handbook.html).

## Verified

- [Release CI](https://github.com/subigyastha/Dental-System-/actions/runs/38935475067): 436 passed, zero failures/skips. PR #9 CI 441 passed.
- Backend review (2026-11-15): 256 API tests passed, four skipped (no disposable PostgreSQL). Open: stale schedule settings after invalidation; last-visit regression; chart-version race.
- Production migration 28 applied; public probes 200, protected 401. [Evidence](50-free-plan-performance-release.md).

## Remaining

1. Signed-in production clinic acceptance and physical iOS/Android checks.
2. Render idle sleep still applies. Benchmark authenticated page latency and investigate remaining sequential database work; regions remain Singapore/Tokyo.
3. Staff review historical recalls/clients without completed visits; optional method/client-feedback inputs, messaging, broadcasts, reviews and provider notifications.

Local eye-test database workflow_eye_test_20261009 (PostgreSQL 5432); API 4102/web 3102 via `.codex-temp/eye-test-servers.cjs api|web` (API runs from `dist`: rebuild after API edits).
