# Changelog

## Deployment verification handoff

- Preserved the existing Express TypeScript API, Node worker, React/Vite JavaScript UI, Prisma/PostgreSQL persistence, cookie/CSRF controls and Docker Compose topology.
- Updated README.md with fresh-checkout configuration prerequisites, verified service/API/component/diagnostics counts and unresolved release inputs for DevOps.
- Created ignored local backend/.env and frontend/.env from committed examples for isolated sandbox verification. Initialized the absent sandbox PostgreSQL 16 cluster; no production data was accessed.
- Created the stage plan and worklist; refreshed the repository code graph. Final test report and publication metadata are produced after runtime verification and confirmed push.
- Added runner environment-validation regression tests in frontend/tests/e2e-diagnostics.test.js for invalid URLs/hosts/protocols, port disagreement, production rejection, valid loopback configuration and environment restoration.
- Initial backend setup and frontend diagnostics failures resolved by supplying existing configuration; no application source, existing test assertions, package versions or applied migrations changed; additional harness regression cases were added.

### Authorized verification repairs
- `frontend/src/styles/index.css`: allow grid-stack children to shrink, correcting mobile overview clipping while preserving desktop layout and existing tokens.
- `frontend/e2e/graph.spec.js`: discover an actual relational fixture with real session Origin/CSRF headers instead of assuming the first application has linked tests/releases; all journey assertions retained.
- `backend/src/features/reporting/repository.ts` and `service.ts`: report reads use a repeatable snapshot and bounded whole-transaction retries without the global mapping advisory lock. Session/grant/expiry checks remain, and export mutations are unchanged.
- `backend/tests/reporting.read-transaction.test.ts`: sixteen PostgreSQL concurrency, snapshot, revocation and retry regressions, including observed database blocking proof.

### Breaking changes and migration notes
None. Continue using existing additive migrations through 0043 and the existing bootstrap process. Preserve database and private export volumes; do not reset data for deployment. Local credentials are synthetic and must not be used in a shared/production environment.

### Release limitations
Dependency installation reports high/critical advisories in both tiers; none were silently upgraded or declared resolved. Production hosting, TLS/secrets, release authority, operational targets, backup and rollback arrangements remain code-owner/DevOps decisions. Sandbox verification is not proof of production deployment or live third-party integrations; simulated functionality remains simulated.
