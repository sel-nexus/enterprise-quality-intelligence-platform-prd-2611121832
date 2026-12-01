# Capacity handoff — partial

Implemented eleven planned feature files plus additive 0034 and requested shared wiring. Todo remains pending; lead must close material gaps before verify/commit. No git, graph, publish, E2E or integration execution performed.

## Verification
24 capacity service/API tests passed against freshly recreated eqip_capacity_test, migration deploy/seed through existing setup; PostgreSQL started and stopped within same command. 3 frontend interactions passed after fixing unstable mock session identity. Backend tsc and frontend Vite build passed; Vite large-chunk warning remains.

Evidence: capacity_pg_complete.log, capacity_ui_second.log, capacity_backend_final.log, capacity_frontend_build.log. Exhaustive changed-file hash inventory and material gaps: capacity_manifest.json. Earlier failure logs retained honestly.

## Material gaps
- Not exhaustive endpoint/branch coverage: assignment success, DB rollback/outbox fault injection, reverse reference mapping, scenario incompatible period/skill and all HTTP authorization permutations need additional tests.
- E2E requires matching same-period/skill destination and a shortage-demand fixture; spec does not create these fixtures itself and is not yet a self-contained runnable journey.
- Repeated distinct provider syncs can create overlapping rate snapshots that summary adds; source precedence/supersession needs completion to avoid double-counting refreshed source capacity.
- Summary skill allocation evenly splits demand by requested skills; not a prioritized per-initiative or portfolio-specific fulfillment allocator.
- Scenario comparison shows before/after FTE but not recalculated scenario shortages/portfolio/skill metrics.
- OpenAPI includes requests/statuses but response schemas remain description-only for new endpoints; exhaustive response DTOs need completion.
- UI lacks snapshot-create and assignment editing form, typed reference dropdown filters/date controls, persisted scenario-detail URL, read-only action hiding and full conflict/empty/loading interaction coverage.
- Demand Home still uses recorded atRisk list rather than capacity-derived list; intelligence exposes capacityMetrics separately rather than full registry metric entries.
- No browser/visual runtime review, integration execution, git commit or graph update; deferred to lead.
