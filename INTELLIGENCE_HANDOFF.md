# Intelligence slice handoff — partial

## Implemented
- Eleven planned files plus additive migration `0024_intelligence`; exact paths and SHA-256 values in `intelligence_manifest.json`.
- Prisma MetricDefinition, MetricConfigHistory, MetricObservation and UsageEvent, FKs/indexes/decimal columns, transactional migration.
- Six dashboard GET views, definitions GET, version-fenced configuration PATCH, attributable measured observation POST, existing cookie/origin/CSRF guards.
- Closed sum/ratio/weighted registry, normalized allowlisted weights, decimal calculations, null denominators, effective history, observation config version, audit transactions, duplicate/stale conflicts.
- Scoped application cohorts before counts, equivalent prior windows, provenance/freshness, rule-based recommendations explicitly not AI inference.
- Existing execution/result, repository coverage, immutable release evaluation summaries/gates, production event/deployment and some governance aggregates. Missing providers remain unavailable with measured-input workflow.
- Named server usage capture in intelligence service mounted in app; successful authenticated application/test/execution/detail or application-filtered requests resolve actual resources before persisting user/application references. No browser counters or seeded usage.
- Role landing /overview now renders intelligence; /intelligence has six URL views, grouped metrics, two-point trend charts, filter controls, definition/provenance/history, observation/configuration forms, loading/empty/error/retry/409 feedback. Existing Public Sans/Vital Integrity CSS retained.
- OpenAPI/policies/README additions; real clicked E2E spec using existing console fixture, written only.

## Verification actually run
- `TEST_DB_NAME=eqip_intelligence_test node node_modules/vitest/vitest.mjs run tests/intelligence.service.test.ts tests/intelligence.api.test.ts` in backend: latest **26 passed**, 17 service + 9 API. Real PostgreSQL, migrated/seeding fresh dedicated database on first run.
- PostgreSQL started/stopped inside each command with EXIT trap. Final `pg_lsclusters`: 16/main **down**.
- First test attempt failed due extracted migration losing closing table clauses. Inspected target: no intelligence tables existed. Corrected migration and marked failed 0024 rolled back in test database only, then deployed successfully. No prior migration modified.
- Frontend `node node_modules/vitest/vitest.mjs run src/features/intelligence/intelligence.test.jsx`: latest **5 passed**. Initial fixture recreated session on every render and retriggered effect; made fixture stable, all interactions passed.
- Backend `npm run build`: passed (`intelligence_backend_build_verified.log`).
- Frontend `npm run build`: passed (`intelligence_frontend_build_verified.log`), existing large bundle warning (~909 kB JS).
- OpenAPI JSON syntax parsed; file inventory has no missing planned files.
- E2E, integration, Compose, browser/mobile/visual, git/graph/publish **not run**, expressly deferred by assignment.

## Material gaps — do not mark todo done yet
1. Internal provider coverage is incomplete. Procedure adherence/framework/EQE compliance and full resource readiness are not wired to the existing governance/resource service; many named score/business metrics use configured measured inputs only. Financial inputs are never fabricated.
2. Full automation growth/ROI/debt, reduction baseline formulas, segment adoption denominator, exact rolling MAU semantics and production stability composites need domain-specific registry providers. Several unavailable metrics currently use generic scalar input definitions. Aliases (MTTD versus Mean Time to Detect, High Risk Applications versus Applications at Risk, etc.) need consistent presentation.
3. Metrics configuration is global and platform-only; scoped configuration grants and per-scope definition variants are not implemented. Thresholds persist/display but do not drive complete contextual rule policies. Weighted UI edits existing component weights but cannot select another allowlisted component.
4. Read-time cohorts use effective configuration at window end; do not yet partition windows spanning configuration changes. Histories are immutable by application API but no new append-only database triggers protect intelligence history/observations from direct SQL updates.
5. Usage capture is best-effort after HTTP finish and logs persistence failures; not transactional with source operations. List calls without an explicit application do not produce per-resource events. Repository resource label, execution resource label and adopted feature coverage require expansion. No usage-event HTTP read endpoint exists; adoption exposes aggregates.
6. Intelligence grant scopes apply before aggregate counts; independent source-feature permissions and contextual nested ownership/reference projections require further security review. All eight filters exist but environment/release interactions are not uniformly propagated to every provider.
7. UI uses UUID/ISO text filter inputs rather than scoped selectors/date pickers. Most views still render many grouped cards; application context lacks complete consolidated resource/governance/history drilldown. Two-point charts are not a multi-bucket time series. Explicit field error associations and browser accessibility/mobile review remain outstanding.
8. Backend tests cover meaningful boundary/persistence paths but not every provider/formula/filter branch, effective-time transition or source-precedence permutation. Frontend tests cover five interactions, not all roles/configurations/errors. No comprehensive all-branches claim is warranted.
9. E2E spec is unexecuted; its test ledger explicitly describes synthetic input in provenance but synthetic boolean is not yet surfaced in observation UI. Repeated global definition effective-time edits need isolated E2E fixtures and cleanup before lead execution.
10. OpenAPI response schemas describe several objects generically; full field projections and response documentation need tightening.

## Parent action
Review manifest and source, resolve these gaps within this one intelligence todo, run proportionate slice verification and authorized later browser/integration checks, then decide status/commit. `todos.yaml` remains pending and no git operations were performed. Preserve all unrelated existing content.

## Evidence
- `intelligence_manifest.json`, `intelligence_baseline.json`
- `intelligence_backend_tests_final.log`
- `intelligence_frontend_tests_verified.log`
- `intelligence_backend_build_verified.log`
- `intelligence_frontend_build_verified.log`
- Earlier failure logs retained for diagnosis.
