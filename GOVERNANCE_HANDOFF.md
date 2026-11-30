# Governance worker handoff — PARTIAL, do not mark done or commit without completion review

## Scope and preservation
Only governance todo was implemented. All eleven planned feature files exist. PLAN.md/todos.yaml unchanged; governance remains pending. No git/graph/publish/integration/E2E/browser/visual/Compose execution. Parent verifies and commits. Prior applied migrations unchanged. 0017 is a new uncommitted migration; its trigger was corrected after a real PG failure and the task-owned disposable test database was recreated to apply the corrected migration from scratch. No application database was reset.

## Implemented
Full Procedure/Approval/Waiver/RiskAcceptance/PolicyException records, responsible user references, status, timestamps, expiry, version and immutable full history snapshots. Named Prisma repository switches, transport/schema/service separation. Protected list/create/detail/PATCH, human decisions, existing validated evidence association, risk/exception DELETE-as-withdrawal. Explicit governance grants, distinct routed humans, current-grant revalidation under serializable transaction/shared mapping lock, optimistic 409, rollback on failed association. Actual restrictive PG FKs and scope/waiver checks. Existing reviewer identity reused; seed only extends missing grants, no approvals fabricated.
Release approvals now measure distinct current authorized unexpired approved release reviewers; approved waivers match gate/release/version, preserve original measurements and are excluded from numerical mean. DB result insertion requires saved approved unexpired waiver justification. Governance writes invalidate release summaries. Waiver expiry reevaluation returns Fail; critical defects remain blockers. UI forms, review reason, evidence association, history, scope/filter/paging, conflict retention, aging, and bidirectional release links use existing Public Sans/Vital Integrity tokens and PropTypes. E2E spec is written, not executed.

## Exact verification results
- `node backend/node_modules/prisma/build/index.js generate --schema backend/prisma/schema.prisma`: exit 0, Prisma 6.19.0.
- `node backend/node_modules/typescript/bin/tsc -p backend`: final exit 0 (`governance_backend_build.log`).
- `sudo -n service postgresql start; trap 'sudo -n service postgresql stop; echo POSTGRES_STOP_EXIT=$?' EXIT; TEST_DB_NAME=eqip_governance_test node backend/node_modules/vitest/vitest.mjs run --root backend tests/governance.service.test.ts tests/governance.api.test.ts tests/releases.service.test.ts tests/releases.api.test.ts`: final exit 0; 4 files, 49 tests passed, duration 35.21s; PostgreSQL stop exit 0 (`governance_tests_verified.log`). Breakdown governance service 6, governance API 5, releases service 31, releases API 7. Database freshly created by this task, migrations through 0017 applied. Final tests reused that isolated test database with unique fixture records.
- `node frontend/node_modules/vitest/vitest.mjs run --root frontend src/features/governance/governance.test.jsx src/features/releases/releases.test.jsx`: exit 0, 2 files, 19 tests passed, 4.72s (`governance_frontend_verified.log`). Governance 4, releases 15.
- After release link addition: `node frontend/node_modules/vitest/vitest.mjs run --root frontend src/features/releases/releases.test.jsx`: exit 0, 15 passed, 5.18s (`governance_release_ui_final.log`).
- Frontend directory `node node_modules/vite/bin/vite.js build`: final exit 0, 86 modules, 2.85s; existing large-chunk warning (~803KB JS) remains (`governance_frontend_build_final.log`).
- `node --check frontend/e2e/governance.spec.js`: exit 0, syntax only.
- OpenAPI JSON parse passed; not complete OpenAPI semantic validation. Eleven planned files present; PLAN/todos hashes unchanged.
Initial checks honestly failed: PG generic trigger referenced nonexistent NEW.gate_id on non-waiver rows, corrected with nested table-specific branch; result availability label violated existing allowed vocabulary, corrected to Measured with explicit waiver evidence/reason. Initial component run timed out due to unstable mocked session; corrected stable session. No tests disabled.

## Material gaps / required follow-up
1. Summary framework/tool/team metrics are unavailable even where further domain work might derive measurements. EQE score aliases procedure adherence as an inferred definition, not complete weighted compliance. Noncompliant application/release counts derive procedure failures only; segment/team drilldown metrics are not comprehensive. Quality-gate metric uses current snapshots but does not independently revalidate all live gate inputs.
2. Procedure applicability is stored fully but applicable test types/complianceRule/framework/tool semantics are not fully evaluated. Summary currently requires evidence+approval regardless of complianceRule. Procedure approvals are not bound to a procedure configuration version; later procedure edits may leave previous approvals appearing valid. Summary approval compliance does not revalidate current reviewer authority, unlike release measurement.
3. Authorization is reloaded in transaction for users/grants, but session expiry/revocation is only middleware-checked, not reloaded inside mutation. Requester Create is unnecessarily required during edit/decision reference revalidation. Procedure evidence action lacks Configure enforcement. Client evidence controls are not permission-gated; server denies unauthorized writes.
4. PG validates child scope at writes but not all parent remaps after creation; history uses entity UUID+kind rather than an FK to each entity. Direct SQL review status writes are not fully governed by database routing/authority/version/history checks. Migration retains legacy evidence.governance_id NULL protection and uses new GovernanceEvidence associations instead. No successful evidence association/crossscope attachment/parent-remap regression test yet.
5. Coverage is not exhaustive: missing waiver HTTP workflow tests; evidence endpoint happy path; crossscope list/detail/summary leakage tests; independent grant revocation/no-routing tests; duplicate reviewer counts; exact expiry boundary; rollback specifically on audit write; risk/exception positive approval and endpoint negative matrices. Existing touched release tests were run but not amended as requested. Release schema unchanged.
6. UI uses UUID fields and raw enum text fields rather than full choice controls, reviewer lookup, and detailed per-field length/enum validation. Review queue does not show approve buttons inline. History expansion is not URL-backed. Error/empty tests are limited, no full procedure creation/edit, evidence or risk/exception component workflow coverage. No visual/keyboard/runtime proof. Forms are modular in-file components but feature page remains large.
7. E2E is written, not executed, and must be inspected/fixed before parent runs: gate-editor locator assumes heading semantics not proven by browser; gate save response timing needs a wait before reread. Journey covers waiver approval and saved history/evaluation, but not separate release approval/evidence workflow. It requires seeded release/apps on running development backend. No live console/visual evidence.
8. OpenAPI endpoint documentation added but list query parameters, response schema references and all 201/204 responses need complete semantic contract validation. README/policies preserve historical prior-slice statements that are superseded by the new governance section; reconcile contradictory unavailable-provider prose before release.

## Full changed code/docs manifest
- `backend/docs/openapi.yaml` (modified)
- `backend/docs/policies.md` (modified)
- `backend/src/app.ts` (modified)
- `backend/prisma/schema.prisma` (modified)
- `backend/prisma/seed.ts` (modified)
- `backend/tests/governance.service.test.ts` (new)
- `backend/tests/governance.api.test.ts` (new)
- `backend/src/features/releases/repository.ts` (modified)
- `backend/src/features/releases/service.ts` (modified)
- `backend/src/features/governance/routes.ts` (new)
- `backend/src/features/governance/schema.ts` (new)
- `backend/src/features/governance/repository.ts` (new)
- `backend/src/features/governance/service.ts` (new)
- `backend/src/features/governance/controller.ts` (new)
- `backend/prisma/migrations/0017_governance/migration.sql` (new)
- `frontend/e2e/governance.spec.js` (new)
- `frontend/src/App.jsx` (modified)
- `frontend/src/styles/index.css` (modified)
- `frontend/src/layout/Shell.jsx` (modified)
- `frontend/src/features/releases/ReleasesPage.jsx` (modified)
- `frontend/src/features/governance/governance.test.jsx` (new)
- `frontend/src/features/governance/client.js` (new)
- `frontend/src/features/governance/GovernancePage.jsx` (new)
- `README.md` (modified)

Exact SHA256s are in governance_manifest.json. Root diagnostics/handoff artifacts produced: governance_baseline.json, governance_manifest.json, GOVERNANCE_HANDOFF.md, governance_build_initial.log, governance_backend_build.log, governance_tests_initial.log, governance_tests_second.log, governance_tests_final.log, governance_tests_verified.log, governance_frontend_tests.log, governance_frontend_second.log, governance_frontend_third.log, governance_frontend_verified.log, governance_release_ui_final.log, governance_frontend_build.log, governance_frontend_build_final.log. Build output directories and generated Prisma node_modules were updated by normal checks and excluded from code manifest.
