# EQIP — identity slice

Only sessions, scoped identity, and pending access requests are implemented here, not the full Release 1–7 application. SSO is simulated; PostgreSQL session, audit, and intake operations are real.

## Run locally

Use Node 22+ and PostgreSQL 16+. Preserve existing databases. Each tier has a committed .env.example and ignored runnable .env. Copy examples on a fresh checkout. Backend DATABASE_URL addresses the maintenance database; DB_NAME and TEST_DB_NAME select separate databases.

1. In both tiers: `npm ci --no-bin-links`.
2. In backend: `node node_modules/prisma/build/index.js generate`.
3. In backend: `node node_modules/typescript/bin/tsc`, then `node dist/index.js`.
4. In frontend: `node node_modules/vite/bin/vite.js`.
5. Open http://127.0.0.1:5173 (or your configured frontend port).

Startup non-destructively provisions the env-named database if missing, deploys committed Prisma migrations, and invokes a separate idempotent synthetic seeder when enabled. Use `npm run bootstrap` for manual migration provisioning. Do not run raw Prisma migrations with the maintenance URL: bootstrap composes the target URL. Production provisioning and migration privileges should be separated.

Synthetic identities: reader@eqip.example (Jordan Lee), admin@eqip.example (Alex Morgan); password EqipDemo!2026. Existing passwords are intentionally not overwritten by seed. Changing DEV_PASSWORD before the first seed requires changing local UI hints. Five segment references and all 25 roles are seeded; no application inventory is implemented.

## API and UI

POST /api/v1/auth/login; GET /api/v1/auth/me; POST /api/v1/auth/logout; POST /api/v1/access-requests. Unsafe calls require trusted Origin; authenticated mutations also require CSRF. Pending intake never grants privileges. GET /api/health is dependency-free liveness. See backend/docs/openapi.yaml and backend/docs/policies.md.

The single-router client provides entry, login, pending intake, and protected access overview, Public Sans self-hosting, semantic forms and Vital Integrity CSS/Tailwind tokens. Only working identity controls are included in the minimal shell.

## Tests and builds

In backend:
- `node node_modules/vitest/vitest.mjs run tests/identity.service.test.ts`
- `node node_modules/vitest/vitest.mjs run tests/identity.api.test.ts`
- `node node_modules/typescript/bin/tsc`

In frontend:
- `node node_modules/vitest/vitest.mjs run src/features/identity/identity.test.jsx`
- `node node_modules/vite/bin/vite.js build`

Backend suites use real PostgreSQL through Prisma, with TEST_DB_NAME distinct from DB_NAME and ending in _test. Tests migrate/seed only that database; append-only audit test records remain there. Parent owns browser execution: runner exactly @playwright/test 1.64.1, channel chromium, real backend/frontend started by parent and matching cache selected per runbook. No E2E API mocks.

## Limits

Worker, readiness, Compose deployment, other features, integration tests, graph, git, and publishing are parent-owned and intentionally absent. No fake jobs or dangling imports exist. Dependency advisories require review. Local development is not production security or availability certification: TLS, secrets injection, least-privilege DB users, live SSO policy, and operations decisions remain necessary. See IDENTITY_HANDOFF.md for actual verification and every created file.
