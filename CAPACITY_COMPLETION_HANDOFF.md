# Capacity completion handoff — partial, parent review required

Todo cf76bb29873a; root workspace. No git, graph, publish, E2E, integration or unrelated feature execution. Existing 0034 was read and left unchanged. Additive 0035_capacity_authority applied successfully by fresh targeted test bootstrap.

## Implemented
- Versioned provider cohort metadata; latest source observation wins overlapping half-open subperiods without double counting. Fully superseded rows hidden from inventory; immutable historical FTE retained. Delayed older jobs do not displace newer observations. Workday/Fieldglass independent cohorts. Sync conversion, staged status, audit and outbox remain atomic. Integration source periods now stable UTC months.
- Scenarios freeze demand inputs and actual snapshots, recalculate before/after global, portfolio, skill, utilization and risk metrics, conserve authoritative FTE and leave actuals unchanged. Recheck all frozen scope permissions. Legacy scenarios require recreation.
- Actual snapshot creation UI with typed reference choices, application mapping, decimal/date validation and editable pre-submit assignment rows; all scope/date/skill filters; permission-aware creation/evaluation; saved scenario URL and conflict recovery. Existing Vital Integrity design preserved.
- Demand Home full-record at-risk list uses capacity-derived reasons; capacity metrics render through shared component. Four persisted intelligence registry definitions consume capacity pairs in matching dashboard/current/prior windows.
- Expanded negative service/API/math/overlap/rollback tests; self-contained E2E sync/scenario/shortage fixtures and cross-feature backend assertions written, not run. OpenAPI request/response schemas expanded and nullable scope corrected; policies document authority, calculations, legacy compatibility and rollback.

## Verified current results
- Backend capacity service/API: **39/39 passed**, freshly recreated `eqip_capacity_completion_test`; PostgreSQL started and stopped with EXIT trap in same command. Confirmed cluster down afterward. `capacity_completion_pg_final.log`.
- Frontend capacity + demand components: **39/39 passed** (7 capacity, 32 demand). `capacity_completion_ui_verified.log`.
- Backend TypeScript build passed: `capacity_completion_backend_final.log`.
- Frontend Vite build passed: `capacity_completion_frontend_verified_build.log`; existing >500KB chunk warning remains.
- Prisma schema validate passed. OpenAPI JSON parsed, all schema references resolve, nullable capacity application scope checked. E2E JavaScript syntax check passed; no browser execution.
- Earlier failed logs retained honestly. Initial backend sync fixture collision fixed by completing fixture jobs; scenario refresh selection fixed; Demand Home duplicate reason removed after component regression.

## Remaining material limits — do not mark todo complete yet
See `capacity_completion_manifest.json` for exhaustive scoped file hashes and material limits. In particular:
1. Coverage is targeted, not exhaustive endpoint/branch/security-permutation instrumentation. No proof of every negative branch, outbox-specific fault rollback, reverse mapping or database-concurrent overlapping insert combination.
2. Registry/Demand Home cross-feature backend assertions are written in `backend/tests/integration/capacity-demand-intelligence.test.ts` but unrun. Parent must review and execute. No integration run disguised as targeted checks.
3. E2E at `frontend/e2e/capacity.spec.js` is self-contained for matching destination and shortage demand but unrun; requires seeded admin/Workday/reference portfolio and running worker. Parent must review browser selectors, runtime and accessibility/visual behavior.
4. Scenario URL selection uses first paginated list, not independent detail fetch; deep links beyond first page remain incomplete. Full DTO explicit service/HTTP projections also remain incomplete despite enumerated OpenAPI schemas. Review legacy array baseline OpenAPI compatibility.
5. Source mapping still chooses first configured portfolio/active squad; no integration-specific mapping configuration. Partial authority transfers may be rejected by conservation instead of automatically split.
6. Assignment editing is pre-submit new ledger only; persisted actual assignments intentionally immutable. Skill FTE remains portfolio-local equal split, not prioritized initiative allocation.

Parent owns verify/commit/todo closure. This assignment is partial rather than claiming exhaustive completion.
