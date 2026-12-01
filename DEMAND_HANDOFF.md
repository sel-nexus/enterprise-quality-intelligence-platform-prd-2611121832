# Demand slice handoff — parent verification required

Implemented the demand todo only; did not modify todo status or run git/publishing/graph/integration/E2E. Source baseline supplied by lead: HEAD 5c515ea, first 16 todos done (not independently checked via git).

## Delivered
- All 11 planned feature files: backend routes/controller/schema/service/repository, two PostgreSQL tests, frontend DemandPage/client/component tests, and written E2E spec.
- 0032_demand migration: demand portfolio/squad/routing references, all demand fields, decimal FTE, restrictive foreign keys, effort/date/status/assignment constraints, same-scope mapping trigger, immutable history.
- Shared Prisma schema and idempotent synthetic demand seed, app route, governance atomic approval seam, outbox status trigger, frontend App/Shell/styles and contextual application-list demand link.
- Policies/OpenAPI additions plus manual destructive rollback documentation.
- Real cookie/CSRF routes: GET/POST /demands, GET/PATCH /demands/:id, POST /demands/:id/transition, POST /demands/:id/request-approval, GET /demand/summary. Governance /approvals/:id/decision drives distinct reviewed approval inside the same transaction.

## Verified
- Fresh isolated `eqip_demand_test`: `TEST_DB_NAME=eqip_demand_test node node_modules/vitest/vitest.mjs run tests/demand.service.test.ts tests/demand.api.test.ts` (backend cwd): **40 passed** (31 service + 9 API). Evidence: demand_pg_verified.log.
- PostgreSQL started with sudo pg_ctlcluster 16 main start and stopped via EXIT trap in the SAME command. Fresh DB recreated only for this task-specific test name. pg_lsclusters afterwards: down.
- Frontend `node node_modules/vitest/vitest.mjs run src/features/demand/demand.test.jsx`: **7 passed**. Evidence: demand_ui_verified.log.
- Backend `node backend/node_modules/typescript/bin/tsc -p backend/tsconfig.json`: passed. Frontend `node node_modules/vite/bin/vite.js build`: passed; pre-existing large-bundle warning remains.
- E2E written with real clicked intake, triage, separate reviewer login, approve, funded assignment, deliver/close, backend reread/history assertions and shared browser-error fixture. **NOT RUN**, per assignment. Default password corrected to .env.example value; environment override supported.

## Remaining acceptance gaps / limits — do not mark full scope complete
- Home pipeline is a textual FTE breakdown, not the requested donut chart. Capacity gauge, rolling forecast and capacity-derived insights are explicitly unavailable pending capacity slice (intended boundary).
- No persisted saved-view bookmarks: profile slice owns that later feature; demand URLs preserve filters/detail/view. No bookmark stub added.
- Owner choices currently expose self to non-admins, all active user names to admins; service validates every selected owner with current scoped Edit authority. A full scoped assignable-owner catalog still needs refinement.
- Application seam is contextual navigation from application list cards rather than a new demand association section in application detail.
- Descriptive dependency/skill/environment/data requirement arrays are persisted but not FK-linked catalogs; no unrelated catalog feature added.
- All named contextual nav views exist, but roadmap/forecast and insights reuse scoped tables/aggregates rather than distinct timeline visualizations.
- API tests cover each endpoint in happy lifecycle and selected invalid/security cases, not a full every-endpoint matrix of invalid/denied/scoped/stale cases. Service coverage includes all legal graph edges and invalid transition from each status, self approval, missing route, stale review rollback, revocation, reader denial, decimal boundaries, mapped FK constraints and immutable history. Further test depth required for route-role changes, rejected/expired approval, transaction failure injection and notification delivery outcomes.
- OpenAPI request schemas and routes are added; detailed list/summary response projections and all enum/date filter restrictions are not exhaustive yet.
- No browser/visual verification, integration tests, Compose verification, graph refresh, git or publication performed. Parent owns these and final acceptance/commit decision.

## Source files for parent commit review
See demand_manifest.json for exact owned/shared source inventory. Root demand_*.py scripts and demand_*.log are task diagnostics, not application source. Existing unrelated files were preserved. Do not run generator scripts again over finished files.
