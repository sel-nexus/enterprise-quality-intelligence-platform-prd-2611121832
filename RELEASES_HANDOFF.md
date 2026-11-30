# Releases slice handoff (partial acceptance)

Implemented only releases todo. No git, publish, graph, E2E or integration commands executed. PLAN/todos status left unchanged for lead review/commit. Codebase at workspace root. Existing migrations untouched; only new 0015 changed during pre-commit verification.

## Verified results
- Prisma validate/generate: pass.
- Backend tsc: pass after final source changes.
- Initial releases service/API: 26 passed.
- Touched backend service/API (10 files): 175 passed, 1 failed due to loss of unrelated environment capacity check while replacing pending-release check. Fixed NEW 0015 to retain complete environment checks; reset only task-owned eqip_releases_test for fresh migration verification.
- Fresh database final release service/API + environment service: 42 passed. Expanded final release service persisted recommendation matrix: 24 passed. Release API 4 passed in fresh run.
- Frontend releases/repository/execution components: 29 passed (6/11/12). Initial UI timeout came from test session mock changing identity each render; fixed stable mock. Subsequent conflict test failure came from incomplete owner fixture; fixed valid fixture, did not weaken validation.
- Frontend production build passed; 763 kB JS chunk warning remains. Backend Vite CJS deprecation warning remains.
- PostgreSQL 16 main started and stopped in same command with exit trap every run; pg_lsclusters confirmed down. TEST_DB_NAME eqip_releases_test; original DB untouched.
- OpenAPI JSON parsed; all eleven owned feature files exist and hold behavior. E2E written and formatted, NOT run; no rendered/visual verification.

## Implemented behavior
Persisted full Release component fields, GateDefinition, GateResult, Evaluation and ReleaseSuite models. Sixteen fixed named measured rules, ordered configurable weights/thresholds/component grouping/applicability/mandatory/waiver eligibility/provenance. No expression evaluation. All five recommendations exercised through persisted reevaluations; unavailable mandatory data blocks. Actual release test/execution/evidence/environment FKs, same-app tests/executions composite FK, release-suite and evidence/gate scope triggers. Serializable audit+evaluation snapshots and DB immutable evaluation/result history. Distinct Configure/Execute/View checks. UI inventory/create/edit/detail/evaluate/gates/history/captured drilldowns, URL filtering/pagination, errors/conflict edit retention, PropTypes, inherited tokens/Public Sans. Seed only unevaluated releases under positively identified owned demo apps/suites/environments; no approvals fabricated. Application release projection gated by release View.

## Material limits requiring lead review (do not mark complete without addressing)
- No measured release-scoped unit coverage, SonarQube/CAST/Checkmarx, deployment, monitoring or governance provider exists; these are explicitly Unavailable, not fabricated. Defaults therefore remain Blocked. Gate applicability may explicitly exclude non-applicable unavailable checks; no waiver/approval workflow implemented. Waived is accepted persisted vocabulary but never generated without governance.
- Test coverage denominator currently planned linked tests, not all linked stories/features requiring coverage; resource readiness uses current environment checks and validation but does not recursively reuse dependency/incident readiness. Dataset current-owner assignment is not rechecked in release score. Additional hardening is needed to fully satisfy exhaustive readiness requirements.
- TestSuite.linkedReleaseIds legacy array now validates via service but lacks DB array-to-ReleaseSuite synchronization/FK enforcement; explicit release-owned ReleaseSuite rows are real FKs. Suite-side links are not yet included in release planned denominator. No suite arrays rewritten/migrations altered.
- New migration needs additional application/segment move and mapping-retention guards for releases. Current release environment trigger checks writes, not later deletion of mappings. GateResult evaluation/gate cross-release integrity is service-controlled, not composite-FK constrained.
- Gate configuration audit records event and versions, but full prior configuration snapshots exist only when evaluated (no independent immutable gate-edit history). Gate changes do not invalidate cached release summary until next evaluation. Release patches similarly retain prior measured summary.
- UI gate form configures existing sixteen gates; no standalone create-gate inventory flow (POST gates normally conflicts with automatic baseline). Backend Gate list currently applies releaseId/scope, not all accepted filter fields. UI sort controls, full create interaction test, and deep nested story/feature/evidence inspection require enhancement; history summaries display current summary heading while captured drilldowns are historical.
- OpenAPI release schema documents main fields but nested drilldowns remain partially generic; shared release-link docs are not fully updated. Deployment confidence is documented inferred weighted mean, not calibrated evidence.
- Foreign-scope service/API and direct DB relationship tests are present but exhaustive measured pass/fail branch fixtures across resource/evidence/test categories are not complete. No integration/E2E/browser/visual checks ran by explicit assignment.

## Every changed source/document file
- backend/prisma/schema.prisma
- backend/prisma/migrations/0015_releases/migration.sql
- backend/prisma/seed.ts
- backend/src/app.ts
- backend/src/features/releases/routes.ts
- backend/src/features/releases/controller.ts
- backend/src/features/releases/schema.ts
- backend/src/features/releases/service.ts
- backend/src/features/releases/repository.ts
- backend/tests/releases.service.test.ts
- backend/tests/releases.api.test.ts
- backend/src/features/execution/schema.ts
- backend/src/features/execution/service.ts
- backend/src/features/execution/repository.ts
- backend/src/features/repository/schema.ts
- backend/src/features/repository/service.ts
- backend/src/features/repository/repository.ts
- backend/src/features/environments/schema.ts
- backend/src/features/environments/service.ts
- backend/src/features/environments/repository.ts
- backend/src/features/applications/service.ts
- backend/src/features/applications/repository.ts
- frontend/src/features/releases/ReleasesPage.jsx
- frontend/src/features/releases/client.js
- frontend/src/features/releases/releases.test.jsx
- frontend/e2e/releases.spec.js
- frontend/src/App.jsx
- frontend/src/layout/Shell.jsx
- frontend/src/features/repository/RepositoryPage.jsx
- frontend/src/features/execution/ExecutionPage.jsx
- backend/docs/openapi.yaml
- backend/docs/policies.md
- README.md

Additional report: RELEASES_HANDOFF.md. No other feature implemented.
