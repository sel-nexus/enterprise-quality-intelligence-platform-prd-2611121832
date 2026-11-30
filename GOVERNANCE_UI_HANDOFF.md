# Same governance UI/docs handoff — parent verification required

## Scope and manifest
Continued only the governance todo after backend follow-up. Read GOVERNANCE_HANDOFF and GOVERNANCE_COMPLETION_HANDOFF, actual current schema/service/repository/controller/routes, frontend page/client/tests, release link seam, execution/repository APIs and console fixture. Current backend includes cohorts, weighted EQE and migration 0019 beyond the older handoffs; documentation reconciled against current source rather than repeating obsolete limitations.

13 source/test/docs files changed; exact before/after SHA256 in governance_ui_manifest.json:
- frontend/src/features/governance/GovernancePage.jsx
- frontend/src/features/governance/client.js
- frontend/src/features/governance/governance.test.jsx
- frontend/e2e/governance.spec.js
- frontend/src/features/releases/ReleasesPage.jsx (governance link scope; formatter also expanded existing JSX)
- frontend/src/features/releases/releases.test.jsx (link regression only)
- backend/docs/openapi.yaml
- backend/docs/policies.md
- README.md
- backend/src/features/governance/routes.ts
- backend/src/features/governance/controller.ts
- backend/src/features/governance/repository.ts
- backend/tests/governance.api.test.ts

PLAN.md/todos.yaml hashes unchanged. No migration, Prisma schema, backend governance policy service, shared HTTP client, CSS, font, router, seed or unrelated feature changes. No git/graph/publish/Compose/integration/browser/E2E execution. Normal frontend dist/backend dist build output updated, excluded from source manifest.

## Delivered
- Native allowlisted complianceRule/status/riskRating/component selects; numeric weight and gate-version conversion; complete weight/component/provenance procedure fields.
- Bounded per-field narratives/text, arrays (100 unique entries), UUID/evidence UUID lists, positive integer versions, weight (0,100], explicit-offset future expiry, release/application association checks. Backend field errors are displayed inline; failed editor drafts remain intact.
- Scoped responsible-party lookup added (disclosed backend extension): GET /api/v1/governance/reviewers. Strict segment/application/permission/q/page/pageSize input; caller current View+Create, existing segment/active matching app; candidate current active scoped View+requested View/Approve/Waive; excludes self for reviewer choices; safe id/name only, eligibility before totals/pagination. Owner choices use View. Name search narrows bounded 100-choice UI; overflow is explicitly reported.
- Procedure evidence requires View+Edit+Configure in UI. Request evidence/edit/withdrawal require requester ownership and Pending plus View+Edit. Decision controls require current projected View+Approve/Waive and distinct exact reviewer routing. Server remains authority and rechecks session/grants/expiry/configuration.
- Inline list review decisions, human evidence/withdrawal reasons, trimmed bounded decision reasons. Existing failed detail/queue/evidence input is retained during reload. Selected detail clears when navigated away. Successful withdrawal removes selected URL ID and handles intentional empty 204 with governance-local credentialed transport (shared JSON transport otherwise rejects 204).
- URL workflow/status/sort/direction/page-size/filter/history snapshot state, page reset on filter changes. Presentation history key never sent to backend. History shows retained ID-addressed snapshots, no fabricated earlier history.
- Summary excludes complex cohort/gate arrays from percentage cards. Existing Vital Integrity/Public Sans classes retained; modular in-file Choice/Decision/EvidenceAction/Editor/Review with PropTypes.
- Release link opens approvals with exact release/application/segment scope; reverse readiness link retained.
- OpenAPI exact governance scalar row vs effective-status list/create vs full detail/history schemas, evidence metadata and associations, responsible projections, per-entity history FK fields, patch required version/minProperties, create 201, withdrawal empty 204, safe error content, actual sessionCookie security scheme and mutation CSRF header. Strict list/summary/lookup queries; complete summary obligation/provenance/gate metric shapes. Removed mutation PATCH defaults (partial patch must not reset omitted fields). Replaced obsolete release Unavailable approval/waiver schemas with actual Measured saved reviews/reviewer/valid history shapes, keeping legacy schema names for references.
- README/policies obsolete approval/waiver absence and cohort/EQE claims reconciled in place. Tool/team/scanner/monitoring limits remain explicit.
- E2E written only: unique release created from actual authorized active application, reviewer account verified against scoped lookup, clicked waiver configuration (actual h3 editor heading), awaited PATCH save before current-version reread, clicked request/review and persisted waiver/evaluation checks. Separate clicked release approval journey queues actual same-app release execution, polls Passed, attaches actual worker-produced validated evidence, reviews as distinct human, evaluates and asserts saved approval measurement/history. Uses existing strict automatic page/console fixture, no mock routing. Actual same-app executable suite and worker required; no guessed seed release/code/evidence IDs.

## Verification (actual results)
1. Final frontend targeted/release command:
   `node frontend/node_modules/vitest/vitest.mjs run --root frontend src/features/governance/governance.test.jsx src/features/releases/releases.test.jsx`
   Exit 0: 2 files, 35 passed (governance 19, releases 16), 6.53 seconds. governance_ui_verified_final.log. Covers existing approvals/waiver conflict tests plus policy create/edit/selects, numeric/array/timezone boundaries, permission gating, evidence error/reload retention, risk/exception request rejection retention and inline decisions, withdrawal reasons/URL and actual mocked-fetch 204/error transport, URL history/filter, load failure and missing review grant.
2. Final API command:
   `set -o pipefail; sudo -n service postgresql start; trap 'sudo -n service postgresql stop; echo POSTGRES_STOP_EXIT=$?' EXIT; TEST_DB_NAME=eqip_governance_ui_test node backend/node_modules/vitest/vitest.mjs run --root backend tests/governance.api.test.ts 2>&1 | tee governance_ui_api_final.log`
   Exit 0: 1 file, 11 passed, 24.67 seconds. PostgreSQL stop exit 0 observed in command output. Fresh DB was positively absent (`FRESH_DB_EXISTED=0`) before first bootstrap and migrated through 0019; final run reused only this task-owned isolated database. No application DB reset. Existing API matrix preserved and new scoped lookup security/projection/inactive/invalid query tests added.
3. Backend final `node backend/node_modules/typescript/bin/tsc -p backend`: exit 0; governance_ui_backend_build_final.log (empty successful output).
4. Frontend FINAL build from frontend cwd: `node node_modules/vite/bin/vite.js build`: exit 0, 86 modules, 4.17 seconds, governance_ui_frontend_build_verified.log. Existing >500kB warning remains; JS 813.12kB (177.86kB gzip). Public Sans assets retained.
5. `node --check frontend/e2e/governance.spec.js`: exit 0, syntax only, no browser execution.
6. OpenAPI JSON parsed; 913 local references resolved; governance response-content/status and security scheme checks passed. Full independent OpenAPI semantic certification NOT performed. Source/API response shapes manually inspected against current implementation.
7. Manifest confirms PLAN/todos unchanged; source edits bounded to the 13 files above.

## Honest failed intermediate checks
- First fresh API run: 9 passed/2 failed. Existing procedure test expected a zero adherence numerator without any application cohort on a fresh DB; added a real active application fixture while preserving original zero assertion. New lookup test used invalid UserStatus Inactive; corrected to actual Disabled enum. No source permission policy weakened, tests skipped or assertions removed. PostgreSQL stopped exit 0 even on failure.
- First Vite CLI attempt used unsupported --root; build did not run. Later root-cwd positional build missed tier Tailwind config, failed CSS. Correct tier-cwd build then passed; no CSS/token modifications made to mask invocation errors.
- Earlier component runs passed 19/30/31/34 before further tests/source changes. Only final 35 result is final-source evidence.

## Remaining limits / lead work
- Browser, responsive visual, mobile/keyboard, integration and Compose checks intentionally not executed. Lead must run written journeys and inspect screenshots before final acceptance/commit. E2E assertions are source-grounded but runtime-unverified; actual executable suite/worker and auth fixture accounts must exist. Lookup validates grants rather than assuming them.
- No claim of exhaustive workflow/error/conflict matrix: component tests do not cover every successful risk/exception edit/evidence/review/withdraw combination, lookup paging/network permutations or every session/scoped-role transition. Backend existing matrix and new lookup tests pass, but no newly expanded whole governance service suite was run by this UI worker.
- Explicit UUID inputs remain for scope/application/release/procedure/gate/evidence; responsible parties and backend enum fields now use choices. No unrelated lookup models/endpoints added.
- Responsible-party lookup follows existing currentActor eligibility and enumerates matching active users internally before paging (N+1 eligibility reconstruction); not load/performance certified. Safe output remains bounded and scope-authorized.
- GovernancePage remains a large feature file, modularized in-file to honor bounded file inventory. No stylesheet/theme redesign.
- Full independent OpenAPI semantic validator and exhaustive live DTO matching not run. Historical release schema names retained, but their contents now describe actual Measured governance results.
- Tool/team inputs absent; non-governance gate metrics remain snapshots and are not live external certification. Production DB least privilege/direct SQL identity assurance remains deployment-owned; no backend integrity expansion performed here.
- Parent owns final review/verification/commit and single governance todo completion; worker did not mark todo done or publish.

## Diagnostic artifacts
Baseline/manifest: governance_ui_baseline.json, governance_ui_manifest.json.
Logs: governance_ui_initial.log, governance_ui_second.log, governance_ui_final_frontend.log, governance_ui_verified.log, governance_ui_verified_final.log, governance_ui_api.log, governance_ui_api_final.log, governance_ui_backend_build.log, governance_ui_backend_build_final.log, governance_ui_frontend_build.log, governance_ui_frontend_build_final.log (failed root-cwd invocation), governance_ui_frontend_build_verified.log (final passing tier-cwd build).
Task-owned documentation maintenance script: governance_ui_docs.py. This handoff: GOVERNANCE_UI_HANDOFF.md.
