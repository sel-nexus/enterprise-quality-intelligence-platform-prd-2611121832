# Environment completion handoff

## Scope and decisions
Completed the same environment todo; no next-feature implementation, git, graph, publication, integration-suite execution or E2E execution. Existing Vital Integrity UI preserved. Source read: PLAN environment/execution/scheduling sections, PRD resource requirements, current resource/execution/scheduling/application persistence and tests. PostgreSQL 16 main was installed and down. Provided backend local postgres credentials worked unchanged. No existing database/cluster was dropped and backend .env was not changed.

## Changed files and reasons
- `backend/src/features/environments/schema.ts` — Strict separate reservation status/date/environment/application/owner/paging query contract; reject irrelevant inventory filters.
- `backend/src/features/environments/service.ts` — Recursive readiness with 1000-node visited/active-path cycle guard, dataset Unavailable annotation, execution-time persisted actor/resource/reservation validation, preserve 422 invalid execution reference assertion.
- `backend/src/features/environments/repository.ts` — Apply reservation filters and deterministic order; all-scoped health inputs in caller transaction instead of first page.
- `backend/src/features/execution/service.ts` — Optional reservation parsing/persistence/rerun retention; revalidate actual environment at start and completion; all-scoped HTH health rows.
- `backend/src/features/applications/service.ts` — Actual distinct mapped environment KPI across filtered authorized rows, not null or legacy arrays.
- `backend/src/features/applications/repository.ts` — Include scoped application IDs and actual environment mappings among full KPI inputs.
- `backend/prisma/schema.prisma` — Optional execution reservation FK/index/inverse relation; document existing Reserved active literal and exclusion migration.
- `frontend/src/features/environments/EnvironmentsPage.jsx` — URL-backed inventory columns/density and separate reservation filters/page/pageSize controls; UI-only keys never reach strict backend filters. Reuse existing repository compact CSS.
- `frontend/src/features/environments/environments.test.jsx` — Add density/column visibility and URL-restored independent reservation pagination/filter tests; original assertions preserved.
- `frontend/e2e/environments.spec.js` — Replace API-only conflict with real clicked duplicate submit, server 409/code and rendered conflict assertion, retained input, reload and clicked adjacent retry. Inherited fixture unchanged.
- `backend/tests/environments.service.test.ts` — Direct DB overlapping insert/update/reactivation rejection, adjacent/cancelled acceptance; transitive unreadiness and direct DB cycle protection.
- `backend/tests/environments.api.test.ts` — Strict irrelevant/invalid filters plus persisted status/date/application/owner/page query behavior.
- `backend/tests/execution.service.test.ts` — Queue->degraded negative, optional environment happy path, reservation time/owner checks, all 101 resources, real DB trigger changes health between runner start/completion and proves no success/evidence commit.
- `backend/tests/applications.service.test.ts` — Actual mapping KPI and denied resource-grant tests; original assertions preserved.
- `backend/docs/policies.md` — Exclusion policy, migration rollback guidance, recursive limits, actual runner-time checks, mapping KPI and deferred E2E limitations.
- `backend/docs/openapi.yaml` — Reservation-only strict parameters/date semantics and optional execution reservation contract.
- `backend/prisma/migrations/0011_environment_integrity/migration.sql` — NEW additive btree_gist partial exclusion for Reserved [start,end) windows; optional execution reservation FK/check/index. Applied 0009/0010 untouched.
- `backend/tests/execution.api.test.ts` — Preserve original assertions; add optional reservation validation and degraded queued resource HTTP reread.
- `backend/tests/applications.api.test.ts` — Actual environment mapping KPI HTTP test.

## Exact verification commands and results
1. `node backend/node_modules/prisma/build/index.js generate --schema backend/prisma/schema.prisma` — passed, Prisma 6.19.0 client generated. Initial backend build caught a dependency-projection type mismatch; fixed without weakening behavior; final build passed.
2. From root: `set -e; trap 'sudo pg_ctlcluster 16 main stop; pg_lsclusters' EXIT; sudo pg_ctlcluster 16 main start; PGPASSWORD=postgres psql -h 127.0.0.1 -U postgres -d postgres -Atc "SELECT version(); SELECT datname FROM pg_database WHERE datname='eqip_env_completion_test';"; cd backend; TEST_DB_NAME=eqip_env_completion_test node node_modules/vitest/vitest.mjs run tests/environments.service.test.ts tests/environments.api.test.ts tests/execution.service.test.ts tests/applications.service.test.ts` — PostgreSQL 16.15; fresh DB absent before test bootstrap; 90/91 passed. New denial fixture accidentally retained scoped grants; corrected fixture to remove both grant sources, keeping assertion.
3. From root: `cd frontend && node node_modules/vitest/vitest.mjs run src/features/environments/environments.test.jsx && npm run build; cd ../backend && npm run build` — 8/8 component tests passed; frontend and backend builds passed. Vite bundle-size warning (696.43 kB main JS) remains; no unrelated code splitting.
4. From root: `set -e; trap 'sudo pg_ctlcluster 16 main stop; pg_lsclusters' EXIT; sudo pg_ctlcluster 16 main start; cd backend; DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/postgres?schema=completion_recheck' TEST_DB_NAME=eqip_env_completion_test node node_modules/vitest/vitest.mjs run tests/environments.service.test.ts tests/environments.api.test.ts tests/execution.service.test.ts tests/execution.api.test.ts tests/applications.service.test.ts tests/applications.api.test.ts` — 129/130 passed. Original execution API assertion required 422 for invalid environment reference; implementation now preserves 422 rather than weakening assertion.
5. FINAL from root: `set -e; trap 'sudo pg_ctlcluster 16 main stop; pg_lsclusters' EXIT; sudo pg_ctlcluster 16 main start; cd backend; DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:5432/postgres?schema=completion_final' TEST_DB_NAME=eqip_env_completion_test node node_modules/vitest/vitest.mjs run tests/environments.service.test.ts tests/environments.api.test.ts tests/execution.service.test.ts tests/execution.api.test.ts tests/applications.service.test.ts tests/applications.api.test.ts; npm run build` — 6 files / 130 tests PASSED, 58.27s; backend build passed. Every DB command used same-command EXIT trap and reported PG16 main down afterward. Fresh schemas for rechecks preserve prior retained test data/seed assertions without dropping anything. All schemas are within requested eqip_env_completion_test.
6. Source/contract inspection parsed OpenAPI JSON, asserted exact eight reservation query keys and optional ExecutionSubmission reservationId, verified API-only conflict POST removed from E2E and inherited error capture retained.

## Remaining limits
- E2E and visual browser checks intentionally NOT RUN under lead restriction. Clicked 409 may generate Chromium failed-resource console error; inherited strict fixture will expose it. No error filtering or assertion weakening was introduced.
- No integration suite, full-suite regression, deployment/rollback rehearsal, git/graph/publish actions executed.
- No mandatory reservation invented for optional environment; Reserved is active status, not a new Active enum.
- Dataset/release readiness remains unavailable pending its authorized slice.
- Migration deployed successfully through test bootstrap in fresh public/completion_recheck/completion_final schemas. Existing conflicting production rows would fail exclusion installation, not be deleted.
- Diagnostic `environment_completion_baseline.json` lists pre-edit hashes for scoped originals; this handoff lists final changes. Lead may omit diagnostics from any later commit.
