# Administration slice handoff

## Outcome: partial — parent review and completion required

Implemented the single `admin` todo's eleven owned files, additive `0036_admin` migration, Prisma models and seed policy, shared audit categorization, API mounting, frontend routing/shell/styles, OpenAPI and policy/README documentation. No git, publication, graph, E2E or cross-feature integration execution. PLAN/todos were not marked done.

`admin_manifest.json` records SHA-256 and size for 22 application/documentation/migration files (11 owned + 11 shared). Working scripts and diagnostic logs are separate handoff evidence, not files to commit blindly. Existing unrelated work was preserved. The identity service source has no material change.

## Verified results

- Prisma 6.19 client generation succeeded with the additive schema.
- Backend TypeScript: `cd backend; node node_modules/typescript/bin/tsc` — passed (`admin_backend_verified.log`).
- Actual PostgreSQL: `TEST_DB_NAME=eqip_admin_test AUTH_RATE_LIMIT=200 node node_modules/vitest/vitest.mjs run tests/admin.service.test.ts tests/admin.api.test.ts` — **36 tests passed** (`admin_pg_final.log`). PostgreSQL 16 was started and stopped with an EXIT trap in the same command. First run checked absence of eqip_admin_test; later reruns dropped only this task-created test database to test fresh migration/seed again. Final pg_lsclusters confirms stopped. Database retained for parent inspection.
- Frontend: `cd frontend; node node_modules/vitest/vitest.mjs run src/features/admin/admin.test.jsx --maxWorkers=1 --minWorkers=1` — **8 passed** (`admin_frontend_verified_tests.log`). Initial component run timed out due to a test mock returning a new session object each render; stable mock fixed it, no tests skipped.
- Frontend build: `node node_modules/vite/bin/vite.js build` — passed (`admin_frontend_verified_build.log`); preexisting ~1.15MB JS chunk warning remains.
- OpenAPI JSON syntax and all schema references checked — zero missing refs. All eleven planned owned files exist/nonempty. JSX formatted by pinned Prettier.
- Service/API tests include full safe user DTOs, assignments, invalid input/CSRF/Origin, scopes, grant revocation, stale actor session rejection, same-version concurrency, last-admin rejection, role mutation safety, read-only denial, approval/rejection/self-approval, new-identity credential validation, rollback on audit failure, retention bounds/history preservation, composite assignment FK and measured/missing/stale heartbeat health.

## Important implementation decisions

- Admin mutations serialize with advisory transaction lock 360036 and reread current session/user/grants after waiting. Delegated configuration mutations hold this lock during their owning domain service transaction.
- Access/credential/status/review/scopes changes revoke sessions; role changes revoke affected users' sessions. Current grants are reread on subsequent HTTP requests.
- Global administrator role retains admin View/Administer/Configure. Last active global admin cannot be disabled/demoted. Self privilege increases and own access approvals are rejected. Global admin intake approval is denied; use explicit User Management by a distinct administrator.
- Scoped user directory now requires every assignment to be visible and at least one assignment, preventing disclosure of partly hidden assignment metadata.
- Seed installs admin policy once using an AdminSetting marker; subsequent seed runs do not restore revoked admin grants. Existing other-feature seed grant behavior is unchanged.
- Identity/admin routes moved before intelligence's unconditional router-level requireAuth, which previously intercepted public login with 401. This minimal app-composition fix was necessary for actual HTTP tests.
- Safe audit metadata includes categorized actual actions and known authoritative entity contexts. Global/unknown-context evidence is withheld from scoped readers. No secrets/passwords or snapshots are audit payloads.

## Material gaps — do not mark todo fully complete

1. Configuration notifications currently delegates **own notification preferences**, not a global notification-template/routing policy editor. Other domain categories link their existing complete owning workflows; admin's configuration POST generally creates records, and integration POST accepts id + versioned patch. Dedicated edit commands for all delegated kinds are not supplied here.
2. Feature flags, reference-data and test-type settings are strict durable registry metadata, **not wired into runtime feature gates or replacement domain registries**. They must not be represented as operational switches. UI and docs state this.
3. Configuration API happy/negative tests do not exhaust every delegated category. Last-admin concurrency across two different administrators, mixed-scope audit permutations, approval concurrency, seed-rerun revocation, and all config-category bounds still need parent coverage. There is one same-user optimistic-concurrency test, not exhaustive last-admin race proof.
4. Real-click E2E is written (`frontend/e2e/admin.spec.js`) but **not run** as instructed. It creates a scoped reader, logs that identity into another context, removes its assignment with UI clicks, asserts backend saved scopes/audit, and asserts old-session 401. Parent should verify selectors/live journey and add explicit browser denial assertions as needed. Secondary browser context does not yet have its own console-error fixture.
5. No rendered visual, WCAG runtime, responsive screenshot or cross-feature integration validation. Source uses inherited Public Sans/Vital Integrity tokens, semantic fields, table captions and scoped headings; not an accessibility certification.
6. No Compose/Docker deployment foundations were created or executed. Measurable health uses existing WorkerHeartbeat and SELECT 1; actual worker-process heartbeat and deployed DB/worker connectivity remain parent checks. Protected health failure on unavailable database uses existing safe 500 rather than a structured degraded DB result.
7. `0036_admin` may reject a legacy database with mismatched/duplicate assignments or access review dates older than record creation; review production data before migration. Additive Prisma scalar audit/reviewer UUID columns have SQL FKs but no new Prisma relation fields. Manual rollback notes exist, not an executable destructive rollback.
8. AdminPage uses owning-service links for complex configurations, initial choice loads cap at 100 segments/applications, and form state does not expose all shared filter/sort contracts. Role/review editor selection is local, not fully URL-backed.
9. OpenAPI adds schemas and every route, but some delegated request/response unions remain broad objects and safe assignment response labels are not exhaustively modeled. Parent must complete exact delegated DTO contract documentation.
10. Existing other-feature authorization code is not globally refactored; this worker guarantees transaction rechecks in administration, not certification of every platform mutation's concurrent access revocation behavior.

## Parent next steps

Review listed gaps against ADMIN01–07/ACCESS acceptance before deciding completion. Expand config workflows/runtime consumption and missing security/concurrency tests, run approved cross-feature and clicked E2E/visual/deployment checks, verify manifest/diff, then own todo status and commit. Do not commit task scripts/logs blindly. No repository publication was performed.
