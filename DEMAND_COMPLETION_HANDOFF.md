# Demand completion handoff — parent verification and commit

Continued the SAME demand todo against the supplied after6948db98dda2 baseline. Read DEMAND_HANDOFF.md, PLAN demand/capacity/profile scope and current source before changes. No git, graph, publishing, E2E, integration or Compose execution. Todo status unchanged.

## Implemented
- Demand Home/Insights SVG donut weighted by actual FTE, accessible image name and complete textual legend (stage, count, FTE, percentage). Empty denominator explicitly unavailable. Existing Vital Integrity tokens retained.
- All thirteen named URL views remain accessible. Portfolio grouping and recorded-target-month roadmap/initiative forecast now have dedicated grouped presentations; groups cover current page and say so. Other queues retain real server view predicates; explicit filters override defaults.
- Actual application/owner/type/risk/source/sort/direction selectors; non-page filter changes reset pagination, segment changes clear dependent scope selections.
- Owner catalog now includes only active persisted users with current demand View+Edit in overlapping authorized contexts, returned as explicit segment/application context pairs. Start-work UI restricts choices to the selected row context, requires funding, squad, owner and valid positive commitment within estimate. Server independently rechecks assignment.
- Detail returns current canEdit/canReview/allowedTransitions, suppressing reader mutation and self-review. Routing skips inactive reviewer identities. Approval application rejects mismatched reviewer/requester and unsupported decisions.
- Scope/detail fetch failure clears previously visible demand data rather than retaining stale authorized payloads. Successful mutation supplies live-region feedback and persisted reread.
- Application list/detail returns related demand projection under independent demand View, with demandAccess and contextual list/detail links. Application segment moves with related demand fail closed.
- NEW 0033_demand_completion reverse-reference mapping triggers prevent application/portfolio/squad moves invalidating retained demand. Applied 0032 is byte-identical to entry baseline. No Prisma model change required.
- OpenAPI now specifies list/detail/summary response schemas, nested portfolio/team/person/approval/history/choice/context projections, all query enum/UUID/date/page bounds and request restrictions. Policies and README explain current behavior, next-slice boundaries and additive rollback procedure.
- Added endpoint-specific session, input, CSRF/origin, reader/scope, stale/missing-resource tests; approval rejected/expired/changed route/current role/disabled reviewer, real uniqueness-failure rollback, simultaneous expected-version writes, owner contexts and decimal boundary tests.
- Frontend coverage now includes all named views, lifecycle variants, request/reject/approve, reader/self suppression, populated/empty donut, and stale-scope clearing. E2E now has three written journeys: full lifecycle, pipeline/contextual reloads, reader read-only detail.

## Exhaustive changed application/document source manifest
See demand_completion_manifest.json for before/after SHA-256, exact paths and results. Changed:
1. backend/src/features/demand/service.ts
2. backend/src/features/demand/repository.ts
3. backend/src/features/applications/service.ts
4. backend/src/features/applications/repository.ts
5. backend/tests/demand.service.test.ts
6. backend/tests/demand.api.test.ts
7. frontend/src/features/demand/DemandPage.jsx
8. frontend/src/features/demand/client.js
9. frontend/src/features/demand/demand.test.jsx
10. frontend/src/features/applications/ApplicationsPage.jsx
11. frontend/e2e/demand.spec.js
12. backend/prisma/migrations/0033_demand_completion/migration.sql (new)
13. backend/docs/openapi.yaml
14. backend/docs/policies.md
15. README.md

Unchanged: applied 0032, Prisma schema, demand schema/routes/controller, governance implementation, seed, app/router/Shell/styles and all unrelated source. Root demand_completion_*.py and logs plus baseline/manifest/handoff are task diagnostics, not application source; do not rerun generators over finished code.

## Verification evidence
- Backend: fresh eqip_demand_completion_test, `TEST_DB_NAME=eqip_demand_completion_test node node_modules/vitest/vitest.mjs run tests/demand.service.test.ts tests/demand.api.test.ts` (backend cwd). **79 passed: 43 service + 36 API**. demand_completion_pg_final.log.
- PG start, task-specific drop/recreate and stop were inside SAME bash command using EXIT trap. pg_lsclusters independently confirms main down. No application or other task database dropped.
- First backend run: 69 passed/9 failed because new fixtures used invalid session lifetime, unsupported Inactive user enum, and changed global admin role while retaining administrator scope grants. Fixed fixture inputs without weakening assertions; second 78 passed; final after additive migration test 79 passed.
- Frontend: `node node_modules/vitest/vitest.mjs run src/features/demand/demand.test.jsx` (frontend cwd): **32 passed**. demand_completion_ui_final.log.
- Backend build: `node backend/node_modules/typescript/bin/tsc -p backend/tsconfig.json`: passed; demand_completion_backend_build_final.log. Initial unused import error corrected.
- Frontend build: `node node_modules/vite/bin/vite.js build` (frontend cwd): passed; demand_completion_frontend_build_final.log. Existing large bundle warning retained; React Router future-flag/CJS Vite warnings are not test failures.
- OpenAPI parses as JSON (valid YAML subset); all local schema references resolve. E2E `node --check frontend/e2e/demand.spec.js` syntax passed, **not executed**.
- Source manifest hashes checked; 0032 unchanged verified.

## Explicit remaining limits — not full acceptance certification
- Capacity utilization, shortage, skill coverage, predictive/rolling 12-month forecast remain unavailable until capacity slice. Recorded-target-date grouping is not prediction.
- Persisted bookmarks remain profile next slice; no fake save button/browser record store added.
- Dependencies/skill/environment/data arrays remain descriptive metadata, not catalog-FK linkage.
- Owner catalog resolves current actors per active user and contexts per authorized application; large-portfolio performance is not certified. Demand list still loads full filtered scoped rows before page slicing; grouped views represent only current page.
- No dedicated frontend HTTP-client transport tests or full single-test component intake-to-closure chain were added; action/lifecycle variants are covered individually, and real full lifecycle is backend-tested plus written E2E.
- Application related-demand seam has positive API list/detail tests; independent-grant concealment and application-section frontend rendering need dedicated parent verification beyond source review.
- Reverse application/portfolio guards are directly tested; squad reverse-move and concurrent direct-SQL reference races are not separately tested. Trigger protects ordinary reference updates; this is not concurrency certification for arbitrary SQL writers.
- Notification tests prove transactional outbox capture/rollback, not actual worker delivery, retries or external notifications.
- OpenAPI nested history snapshot remains documented JSON object rather than an exhaustive recursive snapshot schema. Runtime demand service still returns Prisma joined rows with safe person selects, not a new standalone explicit DTO projection function. Do not claim full exact DTO contract certification from JSON/ref checks alone.
- E2E, integration, live browser/accessibility/mobile/visual, full regression and Compose checks intentionally not run. Three E2E journeys await parent execution; rejected review is component/service-tested, not a separate written rejected lifecycle browser journey.

Ready for parent source review, remaining acceptance-gap decision, verification and commit. Do not mark the entire demand todo fully accepted solely from these targeted checks.
