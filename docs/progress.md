# Current progress

Updated: 2026-12-10. Latest release [PR #9](https://github.com/subigyastha/Dental-System-/pull/9), e60f3c1. Local main and Render/Vercel production match e60f3c1. Free plans retained.

## Current slice

Core workflow focus: production narrows to booking → client → visit record → follow-up on mobile and desktop. Finance, inventory, archive and my schedule to be hidden via per-clinic module switches; requests need staff confirmation. Plan and build order: [workflow study](55-core-workflow-study.md). Automation: [channels](53-automation-reminders-study.md), [notification engine](54-notification-engine-plan.md). Design references: [canvas](https://claude.ai/artifact/TmKFWJey743tCuKPz1rufC) (v4 = current shell) and [UI requirements](56-ui-requirements-and-styles.md).

Owner chose to improve the current UI in place. [Current UI audit](57-current-ui-audit.md) lists text-size and structure fixes per workflow in four batches: shared sizes → navigation → screen tidy → visit/follow-up behaviour. Batch 1 done: root font restored from 14px to 16px; small text, buttons, inputs and status colours raised. Then applied a monochrome [design system](58-design-system.md): greys for structure, blue only for actions, colour kept for status, alerts and doctors; Schedule toolbar simplified. [UX interaction study](59-ux-interaction-study.md) walked every workflow at 1280/390px: top problems are one doctor visible in desktop Schedule, 144 empty-slot cards on phone Schedule, one-click Complete with no visit record or next step, a follow-up log with no note or next step, tall follow-up rows, and Follow-ups/Clients buried under More on phone. Phone redesign boards (M5) on canvas. Then, per owner (no new flows, only fonts and clutter): follow-up log reduced to Answered/No answer with note, next date and preset buttons in one save (API `log` accepts the next date; no-answer note kept as staff note); follow-up rows compacted; booking and appointment panel decluttered ([study §7](59-ux-interaction-study.md)). API v1 172 tests passed; save checked in local clinic. Nothing committed. Schedule fixed ([study §8](59-ux-interaction-study.md)). Then per owner: colour back for selection/warnings (soft blue, amber, red; no black), Soulful tables (framed, 56px rows, ⋯ row menu, one-line toolbar), drawers fixed at 520px ([design §6](58-design-system.md)); booking form simplified and Save-and-book from follow-ups ([study §9](59-ux-interaction-study.md)). Web tests, typecheck, lint, build exit 0. Planned: multi-procedure booking and booking closing the follow-up (server). Round 2 ([plan](60-next-round-plan.md)) S3 done: search on its own line, top-bar client search (/ or Ctrl+K), Book on follow-up rows, phone bar Schedule·Book·Follow-ups·Clients·More. Next: visit record.

Earlier releases are in docs [41](41-staff-directed-followups.md)–[52](52-mobile-schedule-scroll.md) and the [developer handbook](workflow-system-developer-handbook.html).

## Verified

- [Release CI](https://github.com/subigyastha/Dental-System-/actions/runs/38935475067): 436 passed, zero failures/skips. PR #9 CI 441 passed.
- Backend review (2026-11-15): 256 API tests passed, four skipped without disposable PostgreSQL. Open: stale schedule settings after in-flight invalidation; confirm last-visit regression and chart-version race. [Logs](../.codex-temp/).
- Production migration 28 applied; hosting matched the merge SHA; public probes 200, protected endpoints 401. [Evidence](50-free-plan-performance-release.md).

## Remaining

1. Signed-in production clinic acceptance and physical iOS/Android checks. Browser has no clinic session; no synthetic production bookings/payments were created.
2. Render idle sleep still applies. Benchmark authenticated page latency and investigate remaining sequential database work; regions remain Singapore/Tokyo.
3. Staff review historical recalls/clients without completed visits; optional method/client-feedback inputs, messaging, broadcasts, reviews and provider notifications.

Local eye-test database workflow_eye_test_20261009 (PostgreSQL 5432); API 4102/web 3102 via `.codex-temp/eye-test-servers.cjs api|web` (API runs from `dist`: rebuild after API edits).
