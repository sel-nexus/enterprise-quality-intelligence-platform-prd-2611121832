# Governance completion handoff — PARTIAL; parent review required

## Scope
Continued the same governance todo. Root codebase, not uploads. Read GOVERNANCE_HANDOFF.md, PLAN governance requirements, canonical PRD REL06–09, governance source/transport, release governance seam, Prisma schema/migration and relevant tests/policies. No git, graph, publish, UI, E2E, integration or Compose commands. PLAN/todos and applied 0017 SHA256 unchanged. Only 10 source/test/docs files changed, listed with exact before/after SHA256 in governance_completion_manifest.json. Generated Prisma client and backend dist updated by normal checks, not source deliverables.

## Implemented and tested
- Typed policy allowlist: Evidence ignores approval; Approval ignores evidence; EvidenceAndApproval honors requiredApproval; Framework measures exact scoped non-retired test framework membership and optional approval. Unknown persisted rule fails closed. Test type applicability uses real tests/executions. Exact procedure release target controls release-type applicability.
- Separate Procedure.configVersion and Approval.procedureVersion. Creation captures current configuration; config edits invalidate approvals in summary and reject decisions on old pending configuration. Evidence-only mutation advances record version, not configVersion. Legacy approval provenance remains null, never fabricated.
- Summary current approval checks reuse release reviewer policy: current active grants/scopes, distinct requester/reviewer, justified decision, inclusive expiry boundary, current procedure configuration.
- Session ID/user/CSRF binding, expiry and revocation reload inside governance transactions. Reference users remain active responsible parties, not required to have sessions. Requester Create no longer required for valid Edit/decision. Procedure evidence requires Configure plus Edit.
- Framework numerator/denominator and record provenance measured. Tool/team missing authoritative inputs explicitly reported null/Unavailable, not inferred from browser, trigger type, technology label or squad. Artifact denominator conditional on policy. Noncompliant app/release counts union procedure failure and current-version persisted Fail/Warning gate snapshots. Pending age uses creation; procedure failure age uses updatedAt, explicitly not first failure.
- NEW 0018 adds deferred parent/evidence association scope checks, config columns/checks, immutable routing/version binding, direct SQL Pending-to-decision authorization/expiry/version/reason checks, matching decision history requirement in same transaction. Database cannot prove HTTP session identity: source transaction enforces it; no custom setting pretends to be trusted session identity.
- Added actual PG service/API tests for waiver HTTP happy/self/stale-gate, evidence HTTP happy/duplicate/cross-application rollback, persisted foreign procedure list/detail/summary exclusion, configuration invalidation, session revocation/expiry, Create-grant removal with valid Edit/decision, Configure absence, scope revocation, unaudited direct SQL rejection, audit insert rollback, framework membership/applicability, risk/exception approve/self/blank/repeat, inclusive expiry, release duplicate reviewer/current-grant measurement. Original assertions preserved; no explicit skips added.

## Exact verification
1. Prisma generate: `node backend/node_modules/prisma/build/index.js generate --schema backend/prisma/schema.prisma`, generated client 6.19.0 (governance_completion_generate.log).
2. Final build: `node backend/node_modules/typescript/bin/tsc -p backend`, exit 0, governance_completion_build_verified.log. Initial build exposed union typing errors, corrected; earlier build passes not substituted for final.
3. Final tests command:
   `set -o pipefail; sudo -n service postgresql start; trap 'sudo -n service postgresql stop; echo POSTGRES_STOP_EXIT=$?' EXIT; TEST_DB_NAME=eqip_governance_completion_test node backend/node_modules/vitest/vitest.mjs run --root backend tests/governance.service.test.ts tests/governance.api.test.ts tests/releases.service.test.ts tests/releases.api.test.ts 2>&1 | tee governance_completion_verified.log`
   Exit 0. 4 files, 64 tests passed, 45.59 seconds. Governance service 17; governance API 8; releases service 32; releases API 7. PostgreSQL STOP exit 0. Fresh dedicated DB originally created during this run; first migration failed syntax, transaction rolled back. Inspected original PG error, corrected only new 0018, then inspected/dropped only task-owned eqip_governance_completion_test and recreated fresh through migrations. Later runs reused this dedicated DB with independent fixtures; no application DB reset.
4. Initial migration failure caused setup-aborted runner skips, not deliberately disabled tests. Initial expanded run: 4 failed, 56 passed, due to new fixture enum, session lifetime fixture and synchronous Zod assertion errors; fixed without changing original assertions. Subsequent final has zero failures/skips.
5. OpenAPI JSON syntax and 631 local references resolved. Not full OpenAPI semantic validation. Added record config/procedure version properties, policy description and governance list query parameter contracts.
6. Hash preservation verified: applied 0017, PLAN and todos unchanged. No explicit skip constructs in changed tests. Manifest covers this worker's changed source files, not all previous workers or all requirements.

## Remaining backend gaps — do NOT mark exhaustive completion
- Broad-scope procedures with applicableReleaseTypes but no exact release target are excluded rather than expanded per applicable release cohort. Procedure adherence remains procedure-record cohort, not complete per-application/per-release applicability denominator. This needs a defined cohort policy and tests.
- Gate summary uses current-version persisted snapshots; does not independently remeasure live inputs/grant changes/expiry for every gate. Counts can lag live authority changes absent reevaluation; provenance explicitly states snapshot semantics.
- EQE score remains explicitly inferred alias of procedure adherence, not weighted full enterprise compliance.
- Tool and team measurement unavailable with explicit provenance because domain lacks authoritative input/ownership model. No generic unrelated model was added.
- History still uses kind/entity UUID with FK to actor, not per-entity restrictive FK. Direct SQL matching-history check binds status/version/actor/reason but does not compare every snapshot field with full current row; insert/delete/version-only edits do not all require automatic history. Procedure configVersion advance is source-enforced, not DB automatically detected for arbitrary direct SQL policy edits.
- Direct SQL session authentication cannot be inferred from shared DB role; source transactions enforce it. Application DB role/least-privilege production setup remains parent deployment responsibility.
- Deferred parent checks scan governance graph; not performance certified. Parent graph scope protections tested for application moves and evidence invalid associations, not every parent/remap permutation. Evidence validation may be revoked without deleting association, intentionally stops counting proof.
- Coverage not exhaustive: no genuine second authorized-but-unrouted reviewer test (scope revocation tested), no mutation-time mid-transaction session revocation race fixture, no actual PG exact timestamp equality decision test (pure inclusive boundary and expired session tested), no full risk/exception HTTP positive/negative matrix (service positives, inherited HTTP rejects), no direct-SQL positive audited decision test or complete directDB authority matrix. Approval summary ratio counts requests, whereas release denominator distinct reviewer requirements; this is documented but may need a shared required-approval denominator.
- OpenAPI response/list/history schemas and all HTTP status response contracts still require full semantic review. Historical policies sections retained as slice history; new section states which approval/waiver absence claims are superseded. README unchanged by scope.

## Remaining UI/docs gaps for parent
UI unchanged. Original handoff items remain: UUID/raw enum inputs instead of choice/reviewer lookup, field validation gaps, evidence controls not permission-gated, review queue inline decisions, URL-backed governance history, limited form/error/empty coverage, modularization, keyboard/mobile/visual/runtime proof. Existing governance E2E written previously but not inspected/executed here; parent must correct suspected heading locator/save-response timing and add separate release approval/evidence journey. No browser/visual/E2E assurance claimed. Parent owns completion review, UI/docs reconciliation, broad acceptance checks and any later commit/publish.

## Source manifest
- backend/src/features/governance/schema.ts
- backend/src/features/governance/service.ts
- backend/src/features/governance/repository.ts
- backend/tests/governance.service.test.ts
- backend/tests/governance.api.test.ts
- backend/tests/releases.service.test.ts (only governance seam regression added)
- backend/prisma/schema.prisma
- backend/prisma/migrations/0018_governance_integrity/migration.sql
- backend/docs/policies.md
- backend/docs/openapi.yaml

Governance controller/routes and releases service/repository/API tests were inspected or checked but unchanged. Diagnostics: governance_completion_baseline.json, governance_completion_manifest.json, governance_completion_generate.log, governance_completion_build_initial.log, governance_completion_build.log, governance_completion_build_final.log, governance_completion_build_verified.log, governance_completion_initial.log, governance_completion_second.log, governance_completion_third.log, governance_completion_fourth.log, governance_completion_fifth.log, governance_completion_verified.log, this handoff.
