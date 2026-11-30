# Same releases todo — UI/contract completion

Ready for parent verification and commit on the supplied ee7512a workspace with existing uncommitted release integrity work preserved. No git/graph/publish, integration, browser/E2E, migration editing or other-feature implementation commands were run. PLAN/todos and the two prior handoffs are unchanged.

## Delivered
- Await current release reread after gate create/edit and release configuration/suite-link writes before permitting reevaluation. Failed reread removes actionable stale detail, surfaces error and supports Reload. Version-conflict inputs remain retained.
- Explicit invalidated current summary/result labels; old components never substitute for current measurements. Historical views identify immutable evaluation ID, capture time/source version and historical recommendation. Current cached evaluations explicitly are not live monitoring.
- Standalone Create gate and gate inventory within ReleasesPage, using existing POST /gates, fixed paired name/rule registry, full configuration, threshold/UUID/provenance validation and retained duplicate conflicts. Normal releases already have sixteen baseline gates; this flow adds only missing gates and does not replace history.
- Separate strict configured gate filter contract: q, release/application/segment IDs, fixed name/rule/component, literal true/false mandatory/applicable/waiverEligible, paging/sort/direction. Status and irrelevant release filters reject with 422. Scope and filters precede SQL count/paging; deterministic id tie-break. Inventory includes config history.
- Release inventory sort/direction/page-size and scope/recommendation controls remain URL-backed. API presentation keys are excluded. Nested captured stories/requirements, tests/suites/results, full inert evidence metadata, resources/findings/data issues, captured gate definitions/results and database-named configuration history are recursively inspectable with URL-backed expansion. Null and empty histories have meaningful unavailable/non-completion labels.
- Exact nested release OpenAPI schemas for measured signals/components/summary/risks/drilldowns, captured scalar story/requirement/defect/suite/evidence records, test relationships, result evidence, resources/findings/data/pipeline, governance-unavailable contracts and database-named gate snapshots. Known nested objects are typed, not generic. Release response suiteIds corrected to actual relation DTO; application/owners included. Both inventory query contracts documented.
- README/policies correct application-wide conservative coverage, recursive resource/current-owner readiness and release relationship seams. Governance/waiver approval, unit/scanners, deployment/monitoring and AI remain explicitly unavailable until owning features. Confidence remains inferred weighted mean, not authorization/calibrated forecasting.
- Real E2E now clicks gate configuration then evaluation, asserts persisted invalidation/config history, request current version, captured definition and database HTTP reread, historical navigation and concurrent stale conflict. Shared error fixture unchanged. Written, not executed.

## Exhaustive source/document manifest for this run
1. frontend/src/features/releases/ReleasesPage.jsx
2. frontend/src/features/releases/client.js
3. frontend/src/features/releases/releases.test.jsx
4. frontend/e2e/releases.spec.js
5. backend/src/features/releases/schema.ts
6. backend/src/features/releases/service.ts (gate filter parser only)
7. backend/src/features/releases/repository.ts (list filtering/history/sort only)
8. backend/tests/releases.api.test.ts (list-filter/sort contract cases only)
9. backend/docs/openapi.yaml
10. backend/docs/policies.md
11. README.md

`releases_ui_manifest.json` contains before/after hashes for all eleven files and unchanged hashes for all 19 protected Prisma files (schema, migrations including applied 0015/0016, seed). No dependency manifest changed.

## Actual verification
- Backend final `node node_modules/typescript/bin/tsc`: exit 0.
- Fresh real PostgreSQL API: 7 passed, 0 failed, 1 file, 7.80s. Named database was absent before bootstrap. Command in backend:
  `set -e; sudo pg_ctlcluster 16 main start; trap 'sudo pg_ctlcluster 16 main stop; pg_lsclusters' EXIT; existing=$(sudo -u postgres psql -Atc "SELECT datname FROM pg_database WHERE datname='eqip_releases_ui_test'"); test -z "$existing"; TEST_DB_NAME=eqip_releases_ui_test node node_modules/vitest/vitest.mjs run tests/releases.api.test.ts 2>&1 | tee releases_ui_api.log; test ${PIPESTATUS[0]} -eq 0`
  Final cluster 16/main down. No existing database reset or dropped.
- Frontend final `node node_modules/vitest/vitest.mjs run src/features/releases/releases.test.jsx`: 15 passed, 0 failed, 1 file, 4.47s. Nine added tests cover complete creation, gate validation/create/conflicts, refreshed gate/link versions, configured URL filters, nested visible history, failed refresh recovery and evaluation conflict retention. Existing six cases retained.
- Frontend `node node_modules/vite/bin/vite.js build`: exit 0, 84 modules, 2.72s. Existing large chunk warning remains (774.21 kB JS / 171.53 kB gzip); no warning limit weakened.
- Prettier formatted only scoped source/tests; backend service unchanged by formatting. Final E2E `node --check` passed syntax only.
- OpenAPI JSON parsed; recursively checked 26 referenced release schemas for resolved references and explicit known object fields; checked captured scalar fields against read-only current Prisma models. All protected Prisma hashes unchanged.

## Failure/fix record
Initial frontend run: 10 passed/3 failed. A scripted heading replacement had not matched the current source; corrected actual current/historical heading and invalidation labels, retaining assertions. Second: 12 passed/1 failed; expanding nested detail refetched on presentation URL changes and closed native details. Restricted fetch dependency to inventory/detail request state, preserving URL expansion; third: 13 passed. Added failed-refresh and evaluation-conflict cases and final suite: 15 passed. No skipped tests or weakened expectations. Backend first API run passed. Existing backend Vite CJS deprecation warning persists.

## Evidence artifacts
- releases_ui_baseline.json
- releases_ui_manifest.json
- releases_ui_frontend_second.log
- releases_ui_frontend_third.log
- releases_ui_frontend_final.log
- releases_ui_build.log
- releases_ui_backend_build.log
- backend/releases_ui_api.log
- RELEASES_UI_COMPLETION_HANDOFF.md

## Parent-owned verification
Browser/E2E/visual accessibility and integration execution are explicitly deferred by assignment, not passes. Run delivered E2E against real seeded editable release, backend and frontend with matching credentials; strict inherited console fixture can surface expected HTTP 409 resource errors, not suppressed here. No production, live scanner/deployment/governance, continuous invalidation or arbitrary legacy-history certification is claimed. Complete bounded requested implementation is ready for parent verification/commit; unavailable providers are deliberate documented ownership boundaries, not stubbed implementations.
