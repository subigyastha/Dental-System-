# Current progress

Updated: 2026-12-10. Latest release [PR #9](https://github.com/subigyastha/Dental-System-/pull/9), e60f3c1. Local main and Render/Vercel production match e60f3c1. 

## Current slice

Core workflow focus: production narrows to booking → client → visit record → follow-up on mobile and desktop. Finance, inventory, archive and my schedule to be hidden via per-clinic module switches; requests need staff confirmation. Plan and build order: [workflow study](55-core-workflow-study.md). Automation: [channels](53-automation-reminders-study.md), [notification engine](54-notification-engine-plan.md). Design references: [canvas](https://claude.ai/artifact/TmKFWJey743tCuKPz1rufC) (v4 = current shell) and [UI requirements](56-ui-requirements-and-styles.md).

Owner chose to improve the current UI in place ([audit](57-current-ui-audit.md), [design system](58-design-system.md)). Rounds 1–3 are merged into `codex/ui-refresh` (local, not pushed); wave 4 branches, owner decisions and next work are in the [handoff, doc 63](63-handoff.md).

Time-based booking backend (branch `claude/backend-time-booking-842880`, [doc 64](64-time-booking-data-model.md)): staff book by start/end in 5-min steps; overlaps and outside hours are saved and reported, never refused; `POST /v1/booking/check`; in-place `POST /appointments/:id/adjust-time`; database overlap constraint dropped (migration 29); statuses Booked → Confirmed → Completed. Web still to adopt the contract.

Earlier releases are described in docs [41](41-staff-directed-followups.md)–[52](52-mobile-schedule-scroll.md) and the [developer handbook](workflow-system-developer-handbook.html).

## Verified

- Time-based booking (2026-12-20): API typecheck and build pass; `test:v1` 214, `test:auth` 54, `test:scheduling` 26 passed, 0 failed. Migration 29 dry-run (rolled back) on the eye-test database. Postgres integration spec updated, not run. [Logs](../.codex-temp/) `tb-*.log`.
- [Release CI](https://github.com/subigyastha/Dental-System-/actions/runs/38935475067): 436 passed, zero failures/skips. PR #9 CI 441 passed.
- Backend review (2026-11-15): 256 API tests passed, four skipped without disposable PostgreSQL. Open: stale schedule settings after in-flight invalidation; confirm last-visit regression and chart-version race. [Logs](../.codex-temp/).
- Production migration 28 applied; hosting matched the merge SHA; public probes 200, protected endpoints 401. [Evidence](50-free-plan-performance-release.md).

## Remaining

1. Signed-in production clinic acceptance and physical iOS/Android checks. Browser has no clinic session; no synthetic production bookings/payments were created.
2. Render idle sleep still applies. Benchmark authenticated page latency and investigate remaining sequential database work; regions remain Singapore/Tokyo.
3. Staff review historical recalls/clients without completed visits; optional method/client-feedback inputs, messaging, broadcasts, reviews and provider notifications.

Local eye-test database workflow_eye_test_20261009 (PostgreSQL 5432); API 4102/web 3102 via `.codex-temp/eye-test-servers.cjs api|web` (API runs from `dist`: rebuild after API edits).
