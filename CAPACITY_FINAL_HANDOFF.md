# Capacity final gaps handoff — ready for parent verification

Todo report327a357bf417. Latest predecessor: CAPACITY_COMPLETION_HANDOFF.md. Scoped changed-file SHA256 inventory: capacity_final_manifest.json (13 files). No applied 0034/0035 migration edits, new feature, git, graph, publishing, E2E execution or integration-suite execution.

## Completed gaps
- Real session-protected GET `/api/v1/capacity/scenarios/:id`, independent of inventory pagination and filters. Missing/outer-scope hidden records return 404; frozen capacity/demand scope loss returns 403 with no scenario fields. Scenario lists exclude inaccessible frozen scopes before totals/pagination.
- Frontend `scenarioId` URL loads detail independently, clears stale content, handles loading/404/403/retry, and cancels stale effect updates. Added bookmarked-outside-list and client URL/credential/error tests. Preserve-mode Vital Integrity enterprise UI; no styling redesign.
- Every capacity HTTP response passes recursive explicit Zod DTO allowlists. Scenario ORM baseline never crosses HTTP; nested portfolio/squad references contain only public fields, evaluation summaries are recursively projected. Actual inventory assignments are intersected with independently visible demand IDs. Internal frozen baselines remain available to evaluation.
- Source mapping now uses clearly scoped resource partition matching, not a first-row heuristic: an active squad named exactly `resourceType` (Employee/Contractor) must be unique within the staged segment across portfolios. Without a name match, only a single active squad in the entire segment is accepted. Missing/ambiguous mappings fail atomically. Portfolio/squad IDs partition provider authority; source-key retry idempotence remains. This intentionally uses the task-authorized partition-matching alternative, not new integration configuration fields.
- OpenAPI adds detail semantics, removes public baseline and permits null unevaluated scenarios. Policies document partition matching and safe transport boundaries.
- Registry/Demand Home HTTP assertions added to `backend/tests/integration/capacity-demand-intelligence.test.ts`, written only for parent execution. Correct route `/demand/summary` and metric six-decimal string contract reviewed from source.

## Executed checks
- Fresh `eqip_capacity_final_test`: **121/121 passed**, four capacity/Demand service/API files. `capacity_final_pg_verified.log`. Command starts PostgreSQL and installs EXIT stop trap, drops only this named test DB, runs `NODE_ENV=test TEST_DB_NAME=eqip_capacity_final_test AUTH_RATE_LIMIT=10000 npm test -- tests/capacity.service.test.ts tests/capacity.api.test.ts tests/demand.service.test.ts tests/demand.api.test.ts`. Confirmed cluster down afterward.
- Frontend capacity components/client plus demand: **45/45 passed**, three files. `capacity_final_frontend_complete.log`. Actual client test renamed to `.test.jsx` to match existing discovery; earlier 42-test logs did not include it.
- Backend TypeScript build passed: `capacity_final_backend_build_verified.log`.
- Frontend Vite build passed: `capacity_final_frontend_build.log`; inherited >500KB chunk warning remains.
- OpenAPI JSON parsed and all 1,210 local references resolved.
- First PG run: 120 passed/1 fixture failure (duplicate sync_record_id/skill). Fixed fixture skill partition and reran fresh DB; failed evidence retained in `capacity_final_pg_initial.log`. Initial DTO compilation issue (boolean enum) fixed to literal; null evaluation handled before successful builds.

## Parent-owned limits
Integration assertions and existing E2E remain unrun by explicit assignment restriction. No browser/visual/accessibility runtime certification, exhaustive branch/security instrumentation or concurrent mapping-change stress proof. No commit/todo closure performed. Public scenario baseline removal is deliberate security/contract tightening; consumers needing baseline must not rely on raw ORM JSON. Source partitions need unique resource-type squad naming when a segment has multiple active squads; ambiguous existing configuration now fails instead of silently misallocating. Parent owns broader verification and closure.
