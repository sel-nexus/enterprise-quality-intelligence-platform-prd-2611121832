# EQIP — identity and application context

Sessions, scoped identity, pending access requests, application inventory and segment CRUD are implemented here, not the full Release 1–7 application. SSO is simulated; PostgreSQL session, audit, and intake operations are real.

## Run locally

Use Node 22+ and PostgreSQL 16+. Preserve existing databases. Each tier has a committed .env.example and ignored runnable .env. Copy examples on a fresh checkout. Backend DATABASE_URL addresses the maintenance database; DB_NAME and TEST_DB_NAME select separate databases.

1. In both tiers: `npm ci --no-bin-links`.
2. In backend: `node node_modules/prisma/build/index.js generate`.
3. In backend: `node node_modules/typescript/bin/tsc`, then `node dist/index.js`.
4. In frontend: `node node_modules/vite/bin/vite.js`.
5. Open http://127.0.0.1:5173 (or your configured frontend port).

Startup non-destructively provisions the env-named database if missing, deploys committed Prisma migrations, and invokes a separate idempotent synthetic seeder when enabled. Use `npm run bootstrap` for manual migration provisioning. Do not run raw Prisma migrations with the maintenance URL: bootstrap composes the target URL. Production provisioning and migration privileges should be separated.

Synthetic identities: reader@eqip.example (Jordan Lee), admin@eqip.example (Alex Morgan), reviewer@eqip.example (Synthetic Repository Reviewer, Release Manager assigned to Insurance with repository View/Approve and application/segment View); password EqipDemo!2026. Existing passwords are intentionally not overwritten by seed. Changing DEV_PASSWORD before the first seed requires changing local UI hints. Five segment references and all 25 roles are seeded; application inventory starts empty (no fabricated seeded records); asset catalogs start empty and are created through authorized workflows.

## API and UI

POST /api/v1/auth/login; GET /api/v1/auth/me; POST /api/v1/auth/logout; POST /api/v1/access-requests. Unsafe calls require trusted Origin; authenticated mutations also require CSRF. Pending intake never grants privileges. GET /api/health is dependency-free liveness. See backend/docs/openapi.yaml and backend/docs/policies.md.

The single-router client provides entry, login, pending intake, and protected access overview, Public Sans self-hosting, semantic forms and Vital Integrity CSS/Tailwind tokens. Application Master navigation opens /applications with Applications, Application Map, Inventory Insights, Lifecycle and Quality Attributes views. Filters, sort, page and detail are URL-backed and use authorized server queries. Full-field create/edit is persisted; concurrent edits show conflicts.

## Application context

GET/POST /api/v1/segments; GET/PATCH /api/v1/segments/:id; GET/POST /api/v1/applications; GET/PATCH/DELETE /api/v1/applications/:id. PATCH and DELETE require version. Application creation includes all documented APP fields, with null unknown measurements and empty unavailable references. Owners are active scoped user IDs; dependency IDs are same-segment authorized application IDs. Production/assigned/connected records must be retired rather than deleted. Database changes are additive in 0002_applications; applied 0001_platform is unchanged.

Environment references, integration/environment KPI totals, historical change indicators and controlled export are explicitly unavailable rather than simulated links. The map shows persisted application ownership/dependency context.

## Tests and builds

In backend:
- `sudo service postgresql start && node node_modules/vitest/vitest.mjs run tests/applications.service.test.ts tests/applications.api.test.ts`
- `node node_modules/vitest/vitest.mjs run tests/identity.service.test.ts`
- `node node_modules/vitest/vitest.mjs run tests/identity.api.test.ts`
- `node node_modules/typescript/bin/tsc`

In frontend:
- `node node_modules/vitest/vitest.mjs run src/features/applications/applications.test.jsx`
- `node node_modules/vitest/vitest.mjs run src/features/identity/identity.test.jsx`
- `node node_modules/vite/bin/vite.js build`

Backend suites use real PostgreSQL through Prisma, with TEST_DB_NAME distinct from DB_NAME and ending in _test. Tests migrate/seed only that database; append-only audit test records remain there. Parent owns browser execution: runner exactly @playwright/test 1.64.1, channel chromium, real backend/frontend started by parent and matching cache selected per runbook. No E2E API mocks.

## Limits

Worker, readiness, Compose deployment, other features, integration tests, graph, git, and publishing are parent-owned and intentionally absent. No fake jobs or dangling imports exist. Dependency advisories require review. Local development is not production security or availability certification: TLS, secrets injection, least-privilege DB users, live SSO policy, and operations decisions remain necessary. See IDENTITY_HANDOFF.md for actual verification and every created file.


## Connected assets

Open /application-assets from Application Master or an application detail's connected tabs. APIs/services, technologies/frameworks, dependencies and ownership/contacts support full-field create/edit/detail/delete and URL-backed search/scope/filters/paging. API endpoints are plainly labeled simulation references. Application detail joins persisted asset records. Integer version controls edits/deletion; technology releaseVersion stores its technology version label. Unlink mappings/references before catalog deletion. 0003_assets adds real FK-backed tables and extends existing dependency edges without editing applied migrations. Seed remains idempotent and preserves policy: assets reuse the applications grants already seeded.

Backend verification: `sudo service postgresql start && node node_modules/vitest/vitest.mjs run tests/assets.service.test.ts tests/assets.api.test.ts` (backend directory).
Frontend verification: `node node_modules/vitest/vitest.mjs run src/features/assets/assets.test.jsx` (frontend directory).
The assets E2E spec is written against real clicks/backend responses and the shared console-error fixture; execution, independent critic review, integration checks and commit remain parent-owned.

## Test repository

Open `/repository` from workspace navigation. Tests and suites have scoped inventories/detail, full-field create/edit, expected versions, independent approval, clone, retirement, JSON atomic import and version history. Column selection, density and URL search/filter controls are available. Active inventory includes all four disposition counts/percentages, manual/automation and smoke/regression comparison toggles, type counts by application, ranked manual percentages and application shares with bars and complete text/table alternatives. Toggles change visual comparisons only; filters constrain all backend metrics before pagination. Export is explicitly deferred to controlled reporting. Requirement/story links are real nullable scoped FKs; release links and execution outputs remain unavailable. Suite memberships and application suite mappings are real PostgreSQL FKs; application detail renders connected suite links and the application form accepts real suite reference IDs (same application only). Suite approval is derived: Approved requires at least one non-retired included test and all non-retired included tests approved; it is not a separate suite approval snapshot.

Migration `0004_repository` is additive. Development seed adds synthetic repository pairs only to positively identified existing seed-owned applications, never creates applications or overwrites fixtures.

Backend feature check (backend directory): `sudo service postgresql start; trap 'sudo service postgresql stop' EXIT; TEST_DB_NAME=eqip_repo_completion_test node node_modules/vitest/vitest.mjs run tests/repository.service.test.ts tests/repository.api.test.ts`
Frontend feature check: `node node_modules/vitest/vitest.mjs run src/features/repository/repository.test.jsx`.
Repository E2E is delivered but not executed by the worker; the parent must provision a real Insurance application; the independent reviewer is seeded as reviewer@eqip.example using the same DEV_PASSWORD, run the critic/browser/integration checks and commit.

## In-sprint quality
Open `/sprint` for portfolio/project/squad/sprint filters, Stories/Jira Tickets, Tests In Sprint/Automation/Jira Trends, health categories and squad defect totals. Create/edit requirements, stories and defects through real APIs; repository forms accept linked requirement/story IDs. All records retain scope, owner, PI, status, version and audit. Acher IDs can be supplied during defect triage. Six PI lines and table are current persisted cohorts, not live Jira/historical snapshots. Missing denominators display Unavailable. Synthetic seed touches only positively identified owned demo apps and never changes users/grants or existing fixture edits. SprintSnapshot persistence exists but no read-generated snapshots are invented.

Migration `0005_sprint` adds tables/checks/indexes and real scoped FKs; applied migrations are unchanged. Backend check (in backend): `sudo service postgresql start && { TEST_DB_NAME=eqip_sprint_test node node_modules/vitest/vitest.mjs run tests/sprint.service.test.ts tests/sprint.api.test.ts tests/repository.service.test.ts tests/repository.api.test.ts; result=$?; sudo service postgresql stop; exit "$result"; }`. Frontend check (in frontend): `node node_modules/vitest/vitest.mjs run src/features/sprint/sprint.test.jsx src/features/repository/repository.test.jsx`; build with `node node_modules/vite/bin/vite.js build`.

Sprint E2E is written with clicked CRUD/linkage and backend-response assertions using the existing console-error fixture. It is intentionally not run here; browser/integration/critic/git/graph/publishing remain parent-owned. Parent must supply a real editable application and E2E_PASSWORD matching DEV_PASSWORD.
