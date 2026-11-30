# SAME intelligence todo — final backend handoff

## Assignment result
Implemented and verified the requested backend consistency fixes. Parent owns UI completion, final broader verification and commit. Do not infer UI completion from this handoff. No UI/E2E/integration/git/publish/graph commands ran. No agents/demand provider, financial ledger, or source stubs were added. Existing unrelated files were preserved.

## Exact changed application/document manifest (9 files)
1. backend/src/features/intelligence/schema.ts — typed MetricProvenance calculation/source/filter evidence.
2. backend/src/features/intelligence/service.ts — application/segment/global selection, nonpooled application partitions sharing the same transaction, previous effective partitions, rich calculation provenance, session/current-permission reloads and final session check using governance Serializable mapping-lock transaction, bounded list-intent capture.
3. backend/src/features/intelligence/repository.ts — pooled governance obligation weights, provider provenance, explicit historical/live restrictions, transitive readiness source authorization/current owner checks, existing governance session/transaction reuse.
4. backend/prisma/schema.prisma — UsageReadIntent and IntelligenceUsageOutbox models (no financial models).
5. backend/prisma/migrations/0026_intelligence_consistency/migration.sql — NEW migration, definition identity/scope guard, history snapshot/version/effective/config agreement, retroactive-history rejection, observation scope guard, bounded read-intent storage, actual source-write outbox and existing same-transaction audit attribution.
6. backend/tests/intelligence.service.test.ts — 40 real PostgreSQL tests; populated result literals/calculation, weighted multiapp, mixed variant, previous partitions, live readiness happy/degraded/current owner/three independent source denials, malformed/retroactive history, revoked session and persisted Configure revocation, transactional source outbox rollback.
7. backend/tests/intelligence.api.test.ts — 14 real PostgreSQL HTTP tests; bounded list intent, actual capture constraint failure (500, no durable success event), previous effective partitions, weighted multiapp/scoped values over HTTP.
8. backend/docs/policies.md — appended superseding 0026 semantics, limitations and rollback preservation.
9. backend/docs/openapi.yaml — typed provenance/metric/effective partition/recursive scope partition schemas and dashboard response references; JSON format preserved.
SHA-256/line inventory: intelligence_final_manifest.json. Baseline: intelligence_final_baseline.json. Both applied 0024 and 0025 hashes verified unchanged. Governance source seam was reused, not edited.

## Verified results and commands
- Prisma generation: `node node_modules/prisma/build/index.js generate` in backend; exit 0, intelligence_final_generate.log (Prisma 6.19.0).
- Backend final source build: `npm run build` in backend; exit 0, intelligence_final_build_verified.log. Subsequent changes were test fixtures only (tests excluded from this backend build).
- Affected four-file verification: `TEST_DB_NAME=eqip_intelligence_final_test node node_modules/vitest/vitest.mjs run tests/intelligence.service.test.ts tests/intelligence.api.test.ts tests/governance.service.test.ts tests/governance.api.test.ts`; **85 passed**, intelligence_final_verified.log (39 intelligence service + 13 intelligence API + 22 governance service + 11 governance API). This followed final application-source changes.
- Subsequently added two tests and corrected fixture isolation: latest `TEST_DB_NAME=eqip_intelligence_final_test node node_modules/vitest/vitest.mjs run tests/intelligence.service.test.ts tests/intelligence.api.test.ts`; **54 passed / 0 failed** (40 service, 14 API), intelligence_final_expanded_verified.log. Governance source and application source unchanged since the 33 governance tests passed.
- Every PostgreSQL command started 16/main and installed `trap 'sudo pg_ctlcluster 16 main stop; pg_lsclusters' EXIT` in the SAME command. Latest cluster status verified **down**.
- New named DB created by guarded existing bootstrap and migration deploy on initial run; later runs retained append-only fixtures. No DB reset/drop was performed.
- OpenAPI parsed as JSON and every local component schema reference resolved. This is syntax/reference validation, not full OpenAPI semantic certification.
- Formatter ran on five changed TypeScript files before final source build/four-file verification; intelligence_final_format.log.

## Numerical evidence
Populated six actual execution results: PASSED, PASSED(flaky), FAILED, ERROR, NOT_EXECUTED, NOT_EXECUTED. Pass rate=2/4=50%; completion=4/6=66.666667%; automation stability=1/4=25%; failed count=2; average execution duration=90 seconds. BLOCKED is not accepted by the existing DB status contract; blocked count from that source=0, not an invented workflow/status.
Weighted two-app governance obligations with scores 100 and 0, weights 1 and 9 produce 100/10=10%, not 50%. Exact numerator/denominator provenance checked. Broad preexisting policies correctly add obligations; numerical tests use newly isolated segments to specify an exact denominator.
Scoped measured app values 3 and 7 return null top-level, NotPooled, two separately evaluated values, through service and actual HTTP API. Previous config partitions retain measured 0.1 and 2 rather than invent an aggregate.
Readiness happy=1/1=100%; degraded and inactive responsible owner=0%; independent source-denial=null. Live previous/delta=null.

## Durable usage contract
Actual source INSERT/UPDATE/DELETE on applications, test_cases, test_suites, executions and execution_results create transaction-owned outbox evidence. An existing audit on that entity in the same transaction attaches actor/audit/request identifiers whether audit precedes or follows the change. Unmatched writes remain explicitly unattributed (not fabricated actor counts). Rollback removes the write and outbox. Outbox is durable capture, not an implemented delivery/consumer workflow; no past rows are backfilled. Child writes without their own matching audit remain unattributed. Existing GET detail/scoped intents retain usage_events semantics. Unscoped list captures ONE usage_read_intents row with up to 100 returned-item observations and authorized application IDs; item view is explicitly not measured. These list observations are not inserted into per-item usage/adoption counts. No post-response writes or client-receipt claim.

## Failures encountered and fixed
- Initial compiler recursion inference fixed with explicit DashboardResult/MetricPartition/DashboardMetric interfaces; final build passed.
- Initial tests 36/38: conservative presented grant gate restored before reload; live governance test populated an actual policy on fresh DB.
- Expanded tests 49/52: source DB rejects BLOCKED; fixture uses actual source statuses. Inactive user fixture corrected to Disabled enum. Client X-Request-Id is not trusted by app; failure test instead installs/removes an actual test-DB constraint and checks 500/no event.
- Four-file tests passed 85/85. Later expansion initially 51/54: retained broad governance policies increased denominator (correct behavior); isolate segments for exact numerical fixture. RolePermission uses composite key, not id; fixed actual permission deletion/restoration. Latest 54/54 passed.

## Parent UI obligations and remaining review limits
- Consume scopePartitions/pooling, current partitions and trend.partitions, null historical trends and explicit unavailable/filter reasons; do not graph null as zero or chart live recomputations as history.
- Update configuration/measurement UI for scoped variant IDs/applicationId/segmentId, history/version choice, units, conflict reload and provenance, thresholdRisk advisory states. Avoid recommending scalar ROI/reduction inputs where source is absent.
- Render real numerator/denominator/configVersion/source/obligation provenance and ListAccessIntent/outbox semantics without per-item-view or client receipt claims.
- Preserve current design/accessibility and complete browser/keyboard/mobile/error/empty/filter journeys; UI component, E2E and cross-feature integration execution were explicitly deferred.
- No approved pooling rule across distinct definitions: even apparently compatible formulas/units remain NotPooled conservatively. Effective partitions within a selected variant are implemented; variant initialization still inherits the global historical baseline as in preceding implementation (review whether product requires activation-only scope histories).
- Live/mutable inventory and prior execution result providers are suppressed rather than inventing historic state. Other earlier source providers (e.g. production averages, release snapshot grouping) retain their documented existing contracts; not every historical mutation/authorization branch was exhaustively certified here.
- Readiness validates transitive mapped environments before calling existing recursive provider; exhaustive nested test-data mapping edge-case review and expanded dependency fixtures remain advisable.
- Scope partition recursion evaluates complete app dashboards; correctness uses one transaction snapshot, but large cohort performance remains unbenchmarked. No UI or broad production performance claim.
- SQL protects new insertion identity/config/scope/effective agreement and retained observations; migration does not retrofit/validate every old history snapshot, rewrite evidence, or assert database identity proves HTTP actor identity.
- OpenAPI provenance details retains a typed JSON object for provider-specific evidence; not every metric-definition/history response field was exhaustively tightened.
- Keep SAME todo pending until parent UI and final required checks/commit are complete.

## New run artifacts (exhaustive)
intelligence_final_baseline.json, intelligence_final_manifest.json; intelligence_final_edit.py, intelligence_final_migration.py, intelligence_final_tests.py, intelligence_final_docs.py (task-owned diagnostic/edit scripts; DO NOT rerun against already edited source); intelligence_final_generate.log, intelligence_final_build_initial.log, intelligence_final_build_second.log, intelligence_final_build_third.log, intelligence_final_build_verified.log, intelligence_final_format.log, intelligence_final_initial.log, intelligence_final_second.log, intelligence_final_third.log, intelligence_final_verified.log, intelligence_final_expanded.log, intelligence_final_expanded_verified.log; INTELLIGENCE_FINAL_HANDOFF.md.
Generated backend dist/client outputs were regenerated by normal build/generate tooling; no source files outside the exact 9-file manifest were deliberately edited.
