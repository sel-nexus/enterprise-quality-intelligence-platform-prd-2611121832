# Integrations handoff — one todo, no commit

## Verified
- Backend TypeScript build: exit 0 (`node backend/node_modules/typescript/bin/tsc --project backend/tsconfig.json`).
- Real PostgreSQL service/API: 18 passed (14 service, 4 API), `TEST_DB_NAME=eqip_integrations_test node node_modules/vitest/vitest.mjs run tests/integrations.service.test.ts tests/integrations.api.test.ts` from backend. Test-owned database recreated fresh before each verification. PG started and stopped through EXIT trap in the same command; final cluster status down.
- Frontend interactions: 5 passed, `node node_modules/vitest/vitest.mjs run src/features/integrations/integrations.test.jsx` from frontend.
- Frontend build: exit 0, `node node_modules/vite/bin/vite.js build`; 843.60 kB JS chunk warning remains.
- OpenAPI JSON parsed and internal schema refs resolved. Migration 0020 creates additive tables; preexisting schedule_notifications mapped without recreating it.
- Initial backend test assertion used rejects for synchronous schema validation; corrected to toThrow. Initial frontend timeout traced to unstable object effect dependency; corrected dependency to session user ID. Subsequent final checks green.

## Material limits / lead review
- E2E spec written with strict console fixture; NOT RUN by assignment. Browser visual, mobile, keyboard, live server/worker wiring and cross-feature integration tests deferred to lead. No git, graph, publish, Compose or E2E execution.
- PRD enumerates 22 named integrations. Email is the documented 23rd catalog entry, drawn from required modeled channels; lead should confirm this interpretation.
- Tests cover all nine HTTP operations and important service branches, but do NOT establish exhaustive branch/per-endpoint negative coverage required by the brief. Audit rollback tests use real failing FK inserts in transactions rather than fault injection through every public service path. Additional owning workflow trigger tests are needed.
- Worker workflow collection scans persisted terminal/current rows and deduplicates events; it is eventual, unbounded and not a production-scalable cursor/outbox. Delivery transactions fan out over all active users. Notification list scope filtering precedes totals but is applied to fetched rows in service memory, not wholly SQL predicates.
- Some Prisma persistence remains in service functions alongside the named repository boundary. Lead review should decide whether moving those writes into repository is required before acceptance.
- Workflow trigger interpretation: rejected approval maps to Governance Non Compliance; release Ready mapping uses exact recommendation Ready. Review authoritative workflow literals. Environment Unavailable comes from current unavailable state; refresh trigger requires action refresh. Future production/AI/demand/capacity triggers are preference vocabulary only, not fabricated events.
- Channels are persisted modeled deliveries; InApp read state is real, external delivery is simulated and is not SMTP/webhook connectivity. Workday/Fieldglass snapshots are synthetic FTE metadata with Staged status, not future resource CRUD.
- UI preference triggers currently use a labeled multiline input validated by strict backend enum, rather than an allowlisted checkbox selector. Several filters lack dedicated sort/direction widgets, though API and URL support them. Forms preserve conflict drafts; no browser accessibility certification is implied.
- Existing migration and test files preserved. PLAN/todos unchanged; parent verifies acceptance and commits/marks done.

## Exact changed application/docs files
- `README.md`
- `backend/docs/openapi.yaml`
- `backend/docs/policies.md`
- `backend/prisma/migrations/0020_integrations/migration.sql`
- `backend/prisma/schema.prisma`
- `backend/prisma/seed.ts`
- `backend/src/app.ts`
- `backend/src/features/integrations/controller.ts`
- `backend/src/features/integrations/repository.ts`
- `backend/src/features/integrations/routes.ts`
- `backend/src/features/integrations/schema.ts`
- `backend/src/features/integrations/service.ts`
- `backend/src/platform/jobs.ts`
- `backend/src/worker.ts`
- `backend/tests/integrations.api.test.ts`
- `backend/tests/integrations.service.test.ts`
- `frontend/e2e/integrations.spec.js`
- `frontend/src/App.jsx`
- `frontend/src/features/integrations/IntegrationsPage.jsx`
- `frontend/src/features/integrations/client.js`
- `frontend/src/features/integrations/integrations.test.jsx`
- `frontend/src/layout/Shell.jsx`
- `frontend/src/styles/index.css`

## Evidence files
- integrations_backend_final.log
- integrations_frontend_final.log
- integrations_backend_build.log
- integrations_frontend_build.log
- integrations_baseline.json
- integrations_manifest.json
