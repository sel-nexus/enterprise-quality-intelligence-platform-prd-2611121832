# Same releases todo completion after 978d860df2d1

## Delivered backend integrity/calculation work
- Planned tests include authoritative ReleaseSuite memberships and explicitly linked tests without double counting. Suite-side release links now feed the same relation used by release planning.
- Coverage counts distinct covered stories and requirements, not traceable tests. Active planned tests cover their story and its parent requirement or direct requirement. Denominator includes uncovered application stories/requirements. **Conservative application scope:** no release backlog mapping provider exists; exact release-specific story selection is not fabricated. Captured drilldowns include denominator records.
- Environment scoring invokes existing recursiveFindings in the evaluation transaction, including refresh dates, incidents, maintenance, capacity, dependencies and current-owner data readiness. Historical Ready validation does not independently pass a release. Dataset scoring reuses owned, issues and exact matches, checking current active ownership/application scope.
- NEW 0016_release_integrity reconciles existing suite compatibility arrays FROM authoritative ReleaseSuite rows. Suite array edits and relation insert/update/delete synchronize both directions, including old/new parents. Removed suite links invalidate the removed release summary. Deferred same-application/segment and current-release environment retention checks protect parent moves and mapping deletions, using existing advisory lock 9009. Release scope is immutable. Application service rejects moves when releases are retained.
- GateResult.releaseId participates in restrictive composite foreign keys to BOTH evaluation and gate; same-application cross-release corruption is rejected.
- Gate config insert/edit produces immutable complete DB configuration history, even before evaluation. Existing gates backfill only their currently retained configuration version. Gate edits increment release version, reject stale evaluation and clear every cached score/count/status until reevaluation. Release configuration and suite-link edits also clear summaries; immutable historical evaluation snapshots remain available. Gate history snapshots use DB column names, documented in OpenAPI.
- Waived direct writes are rejected pending approved governance. No governance approval/waiver, scanner, unit measurement, deployment, monitoring or AI provider fabricated. Existing unavailable measured providers and recommendation matrix preserved.

## Exhaustive changed source/document manifest (this run only)
1. backend/prisma/schema.prisma
2. backend/prisma/migrations/0016_release_integrity/migration.sql (NEW)
3. backend/src/features/releases/service.ts
4. backend/src/features/releases/repository.ts
5. backend/src/features/repository/service.ts (suite seam)
6. backend/src/features/repository/repository.ts (suite relation projection)
7. backend/src/features/testdata/service.ts (export existing current-owner read predicate only)
8. backend/src/features/applications/service.ts (release retention on segment moves only)
9. backend/tests/releases.service.test.ts
10. backend/tests/releases.api.test.ts
11. backend/docs/policies.md
12. backend/docs/openapi.yaml

No other application source changed. All 15 prior migrations, including applied 0015, verified byte-for-byte unchanged against this run's baseline. PLAN/todos and original RELEASES_HANDOFF.md unchanged; lead owns acceptance/status/commit.

## Results and exact checks
- Prisma generate: passed (6.19.0).
- Initial root Prisma validate lacked DATABASE_URL; rerun from backend with existing runtime environment passed. Final `node node_modules/prisma/build/index.js validate`: passed.
- Final backend `node node_modules/typescript/bin/tsc`: passed.
- Initial release test run: 24 passed, 4 failed from nested Prisma composite relation write shape. Fixed by connecting gate with composite key; no tests weakened.
- Second release run: 33 passed, 1 failed from new dataset fixture lacking required digest. Corrected fixture digest and explicit Active owner, keeping existing dataset_values check unchanged.
- First touched backend run: 177 passed across 10 files.
- Final fresh replay after last migration fix and additional tests: **179 passed, 0 failed, 10 files**, 94.14 seconds.

Final command from backend:
`set -e; node node_modules/prisma/build/index.js validate; node node_modules/typescript/bin/tsc; sudo pg_ctlcluster 16 main start; trap 'sudo pg_ctlcluster 16 main stop' EXIT; sudo -u postgres psql -Atc "SELECT datname FROM pg_database WHERE datname='eqip_release_completion_test'"; sudo -u postgres dropdb eqip_release_completion_test; TEST_DB_NAME=eqip_release_completion_test node node_modules/vitest/vitest.mjs run tests/releases.service.test.ts tests/releases.api.test.ts tests/repository.service.test.ts tests/repository.api.test.ts tests/applications.service.test.ts tests/applications.api.test.ts tests/environments.service.test.ts tests/environments.api.test.ts tests/testdata.service.test.ts tests/testdata.api.test.ts`

Only the task-created eqip_release_completion_test was reset for final fresh migration replay. All PostgreSQL starts had stop traps in the same command. Final pg_lsclusters: PostgreSQL 16 main **down**. Original databases untouched.

Final per-file results:
- releases.service: 31 passed (24 existing + 7 added).
- releases.api: 5 passed (4 existing + 1 added).
- repository.service: 11 passed; repository.api: 8 passed.
- applications.service: 21 passed; applications.api: 32 passed.
- environments.service: 15 passed; environments.api: 29 passed.
- testdata.service: 22 passed; testdata.api: 5 passed.

Added real-PG checks cover uncovered coverage denominator and dedup/category state, suite-side planning, relation insert/delete/old-new remaps, foreign links and parent retention, cross-release composite corruption, immutable evaluation/results/config history, unevaluated config edits, stale evaluation via service and HTTP, current-owner scope revocation and dependency incidents, suite service synchronization and removed-summary invalidation, current-release mapping deletion and service/direct-DB application moves. Existing check suites passed unchanged. OpenAPI JSON parses; GateConfigHistory and composite release key documented. Existing Vite CJS deprecation warning remains.

## Evidence artifacts
- release_completion_baseline.json: source/migration hashes before changes.
- release_completion_manifest.json: exhaustive source manifest and unchanged prior migration list.
- release_completion_initial.log: initial failure diagnostics.
- release_completion_second.log: fixture failure diagnostics.
- release_completion_touched.log: first 177-test pass.
- release_completion_final.log: final fresh 179-test pass.
- RELEASES_COMPLETION_HANDOFF.md: this report.

## Remaining UI/docs/provider gaps (not changed by this bounded task)
- UI not changed, rendered or browser-tested. Gate editing now changes release version; UI must reload current release before reevaluation. Lead should verify client refresh/version behavior and stale-summary presentation.
- Standalone gate-create inventory flow, gate list filtering beyond release/scope, UI sort controls, complete create interaction coverage, deep nested story/feature/evidence inspection and historical-vs-current summary heading issues from original handoff remain.
- OpenAPI adds config history, cache invalidation and composite key/compatibility-link contracts; comprehensive typed nested evaluation drilldowns still remain partly generic.
- Coverage is explicitly conservative application-wide until an actual release story/requirement backlog provider exists. No new backlog feature added. Prior unavailable gate-edit versions cannot be reconstructed; migration backfills only current retained configurations.
- Unit/scanner/governance/monitoring/deployment providers remain unavailable honestly. Waived awaits approved-governance next slice. Deployment confidence remains an inferred weighted mean, not calibrated evidence.
- Full immutable evaluation history is not continuous live monitoring: dependency/data changes are rechecked at reevaluation, not asynchronously refreshing cached observations. No new background invalidation feature introduced.
- E2E, integration, frontend/build/visual, git, graph, publish and deployment commands were NOT run by explicit task restriction. No production or upgrade-with-arbitrary-legacy-corruption certification claimed; contradictory existing GateResult scope makes migration fail rather than erase history.
