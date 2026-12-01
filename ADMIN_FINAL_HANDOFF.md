# SAME admin final handoff

## Outcome: partial — one out-of-scope application database blocker

Continued the SAME admin todo in the root workspace. No git, commits, publish, graph execution, E2E, integration-suite execution, deployment, or unrelated feature changes. PLAN/todos untouched. Parent owns review/commits and todo closure.

## Implemented and checked

- Added authenticated GET `/api/v1/configuration/:kind/:id` for all eleven configuration categories. Identity lookup is independent of search and pagination; settings must match kind, unknown/missing identities fail, current global admin Configure and owning resource visibility remain required. Delegated applications/segments/procedures/integrations use owning detail contracts; gates/schedules return the record without the joined release/application object.
- Admin UI now fetches configuration detail via that endpoint, resets stale selection on loads, and clears identity on category changes. Off-page settings/templates retain their exact stored optimistic version and enabled state when submitted. Existing Vital Integrity/Public Sans styles unchanged.
- Role catalog now returns current mutationPolicy: global Platform Administrator plus exact admin Administer, held global resource/class pairs, own primary/scoped role IDs. Matrix defaults disabled without policy; admin readers cannot toggle/save; only exact held pairs are enabled; own roles cannot gain pairs; Auditor/Read Only targets allow View/Export only; protected global administration grants cannot be removed. Busy controls remain disabled. Server grant checks unchanged.
- Added one shared canonical `assertTestPolicy` in admin repository. Existing repository consumers reuse it. Agent accepted-draft and production-feedback creation call it inside their own test/history transaction before insertion. Unknown enum spellings reject rather than benefiting from default-enabled absent policies; disabled canonical types/classifications reject new writes, history remains intact.
- Added positive version/audit/edit tests for all six delegated categories, stale-version and revoked-owning-grant assertions, independent detail checks, owned setting/template missing/denied/cross-kind checks, alternate consumer disabled/re-enabled/history tests and noncanonical negatives, and matrix/off-page component tests.
- OpenAPI documents detail GET unions and the explicit role catalog/mutationPolicy contract. Policies document the exact behavior. JSON parse and all local references pass; no external semantic validator was run.

## Exhaustive application changed manifest (13 files)

`admin_final_manifest.json` contains each file's new/modified status, byte size, final SHA-256 and prior SHA-256 against `admin_final_baseline.json`.

1. backend/src/features/admin/routes.ts — configuration detail route.
2. backend/src/features/admin/controller.ts — detail transport dispatch.
3. backend/src/features/admin/service.ts — current role mutationPolicy and authorized identity detail.
4. backend/src/features/admin/repository.ts — shared canonical/enabled runtime test policy.
5. backend/src/features/repository/service.ts — reuse canonical policy only; other repository behavior preserved.
6. backend/src/features/agents/repository.ts — policy before accepted draft creation only.
7. backend/src/features/production/repository.ts — policy before feedback test creation only.
8. backend/tests/admin.api.test.ts — delegated edit/version/audit/source-grant and detail acceptance tests.
9. backend/tests/admin.runtime.test.ts — NEW real-PostgreSQL alternate creation policy tests.
10. frontend/src/features/admin/AdminPage.jsx — independent config detail and exact disabled role controls.
11. frontend/src/features/admin/admin.test.jsx — visible behavior tests.
12. backend/docs/openapi.yaml — typed detail and role catalog contracts.
13. backend/docs/policies.md — exact final scope/boundaries.

All existing migrations, including applied 0036_admin and 0037_admin_runtime, are byte-identical to this run's initial SHA-256 baseline. Prisma schema unchanged. No new migrations or dependencies.

## Final verification results

- Backend `cd backend; node node_modules/typescript/bin/tsc`: PASS, final source, `admin_final_backend_build.log`.
- Frontend `cd frontend; node node_modules/vitest/vitest.mjs run src/features/admin/admin.test.jsx --maxWorkers=1 --minWorkers=1`: **16 passed**, `admin_final_frontend_tests.log`.
- Frontend `node node_modules/vite/bin/vite.js build`: PASS, `admin_final_frontend_build.log`; existing 1,166.15 kB JS chunk warning persists. React Router future warnings persist in component tests.
- Backend `TEST_DB_NAME=eqip_admin_final_test AUTH_RATE_LIMIT=500 node node_modules/vitest/vitest.mjs run tests/admin.service.test.ts tests/admin.api.test.ts tests/admin.runtime.test.ts`: **73 passed, 1 failed, 74 total, no skipped tests in final run**, `admin_final_pg_final.log`. Service and runtime files pass; API file has application mutation failure only.
- PostgreSQL 16 was started and STOPPED in each same shell command using EXIT trap. Final `pg_lsclusters` is **down**. Final DB was freshly recreated by dropping only this run-created `eqip_admin_final_test` (ownership marker `admin_final_db_owned`) before bootstrap/migrations/seed. DB retained for parent inspection.
- OpenAPI JSON parsing/all local references: PASS. All migration hashes unchanged: PASS.

## Blocker requiring lead action — do not close acceptance

The new application positive edit test reaches owning `applications.patchApplication` and returns HTTP 500 before mutation succeeds. A focused service diagnostic identified Prisma/PostgreSQL failure at `backend/src/features/applications/service.ts:483`, `tx.application.update`: **`The column new does not exist in the current database.`** See `admin_final_diagnostic.log`. The same application failure remains on fresh final DB. Application services and applied database triggers/migrations are outside this task's allowed changes (only repository/agents/production test-creation consumers were additionally permitted), so they were not edited. Do not weaken/remove the positive assertion. Parent must authorize and repair the application DB trigger/function issue through an appropriate reviewed fix, preserve applied migration history, then rerun the full targeted final command. This failure prevents reaching that test's stale/source-grant assertions; those assertions exist but application-specific verification remains pending.

Other five delegated edit/version/audit/revoked-source-grant tests pass. All six alternate consumer/canonical tests pass. The prior diagnostic name-filter run skipped nonmatching tests solely for diagnosis; final full run does not skip any test.

## Evidence/recovery details

Initial PG invocation without sudo could not start the cluster, made no DB changes, and cluster remained down. Verified sandbox sudo before corrected invocation. First test run exposed missing standalone suite/agent fixtures (66 passed/8 failed). Second fixtures run passed 71/74, revealing completed-agent critic guard and the application DB failure. Fixtures now create explicit isolated entities and respect the existing separate immutable critic-run guard; no production guard/trigger was relaxed. Focused diagnostic proves the application underlying error and corrected agent runtime tests. Final source retains full HTTP positive test, not diagnostic early return.

Task evidence (not application files to commit blindly): `admin_final_changes.py`, `admin_final_tests.py`, `admin_final_fixtures.py`, `admin_final_docs.py`, `admin_final_baseline.json`, `admin_final_manifest.json`, `admin_final_db_owned`, `admin_final_format.log`, `admin_final_backend_build.log`, `admin_final_frontend_tests.log`, `admin_final_frontend_build.log`, `admin_final_pg_initial.log`, `admin_final_pg_second.log`, `admin_final_diagnostic.log`, `admin_final_pg_final.log`, and this handoff. Builds refreshed backend/dist and frontend/dist generated output; manifest excludes generated builds/node_modules/cache.

No browser/visual/WCAG certification, E2E, integration suite, deployment, production external transmission, retention purge, semantic OpenAPI validator, or exhaustive concurrency/audit permutations were executed or claimed. Existing predecessor handoffs remain historical evidence. Complex delegated inline forms remain linked to owning workflows, as allowed by the assigned concrete scope.
