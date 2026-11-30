# EQIP — identity and application context

Sessions, scoped identity, pending access requests, application inventory and segment CRUD are implemented here, not the full Release 1–7 application. SSO is simulated; PostgreSQL session, audit, and intake operations are real.

## Run locally

Use Node 22+ and PostgreSQL 16+. Preserve existing databases. Each tier has a committed .env.example and ignored runnable .env. Copy examples on a fresh checkout. Backend DATABASE_URL addresses the maintenance database; DB_NAME and TEST_DB_NAME select separate databases.

1. In both tiers: `npm ci --no-bin-links`.
2. In backend: `node node_modules/prisma/build/index.js generate`.
3. In backend: `node node_modules/typescript/bin/tsc`, then `node dist/index.js`.
4. In frontend: `node node_modules/vite/bin/vite.js`.
5. Open http://127.0.0.1:5173 (or your configured frontend port).

Startup non-destructively provisions the env-named database if missing, deploys committed Prisma migrations, and invokes a separate idempotent synthetic seeder when enabled. Use `npm run bootstrap` for manual migration provisioning. Do not run raw Prisma migrations with the maintenance URL: bootstrap composes the target URL. Production provisioning and migration privileges should be separated.

Synthetic identities: reader@eqip.example (Jordan Lee), admin@eqip.example (Alex Morgan), reviewer@eqip.example (Synthetic Repository Reviewer, Release Manager assigned to Insurance with repository View/Approve and application/segment View); password EqipDemo!2026. Existing passwords are intentionally not overwritten by seed. Changing DEV_PASSWORD before the first seed requires changing local UI hints. Five segment references and all 25 roles are seeded; application inventory starts empty (no fabricated seeded records); asset catalogs start empty and are created through authorized workflows.

## API and UI

POST /api/v1/auth/login; GET /api/v1/auth/me; POST /api/v1/auth/logout; POST /api/v1/access-requests. Unsafe calls require trusted Origin; authenticated mutations also require CSRF. Pending intake never grants privileges. GET /api/health is dependency-free liveness. See backend/docs/openapi.yaml and backend/docs/policies.md.

The single-router client provides entry, login, pending intake, and protected access overview, Public Sans self-hosting, semantic forms and Vital Integrity CSS/Tailwind tokens. Application Master navigation opens /applications with Applications, Application Map, Inventory Insights, Lifecycle and Quality Attributes views. Filters, sort, page and detail are URL-backed and use authorized server queries. Full-field create/edit is persisted; concurrent edits show conflicts.

## Application context

GET/POST /api/v1/segments; GET/PATCH /api/v1/segments/:id; GET/POST /api/v1/applications; GET/PATCH/DELETE /api/v1/applications/:id. PATCH and DELETE require version. Application creation includes all documented APP fields, with null unknown measurements and empty unavailable references. Owners are active scoped user IDs; dependency IDs are same-segment authorized application IDs. Production/assigned/connected records must be retired rather than deleted. Database changes are additive in 0002_applications; applied 0001_platform is unchanged.

Environment references, integration/environment KPI totals, historical change indicators and controlled export are explicitly unavailable rather than simulated links. The map shows persisted application ownership/dependency context.

## Tests and builds

In backend:
- `sudo service postgresql start && node node_modules/vitest/vitest.mjs run tests/applications.service.test.ts tests/applications.api.test.ts`
- `node node_modules/vitest/vitest.mjs run tests/identity.service.test.ts`
- `node node_modules/vitest/vitest.mjs run tests/identity.api.test.ts`
- `node node_modules/typescript/bin/tsc`

In frontend:
- `node node_modules/vitest/vitest.mjs run src/features/applications/applications.test.jsx`
- `node node_modules/vitest/vitest.mjs run src/features/identity/identity.test.jsx`
- `node node_modules/vite/bin/vite.js build`

Backend suites use real PostgreSQL through Prisma, with TEST_DB_NAME distinct from DB_NAME and ending in _test. Tests migrate/seed only that database; append-only audit test records remain there. Parent owns browser execution: runner exactly @playwright/test 1.64.1, channel chromium, real backend/frontend started by parent and matching cache selected per runbook. No E2E API mocks.

## Limits

Worker, readiness, Compose deployment, other features, integration tests, graph, git, and publishing are parent-owned and intentionally absent. No fake jobs or dangling imports exist. Dependency advisories require review. Local development is not production security or availability certification: TLS, secrets injection, least-privilege DB users, live SSO policy, and operations decisions remain necessary. See IDENTITY_HANDOFF.md for actual verification and every created file.


## Connected assets

Open /application-assets from Application Master or an application detail's connected tabs. APIs/services, technologies/frameworks, dependencies and ownership/contacts support full-field create/edit/detail/delete and URL-backed search/scope/filters/paging. API endpoints are plainly labeled simulation references. Application detail joins persisted asset records. Integer version controls edits/deletion; technology releaseVersion stores its technology version label. Unlink mappings/references before catalog deletion. 0003_assets adds real FK-backed tables and extends existing dependency edges without editing applied migrations. Seed remains idempotent and preserves policy: assets reuse the applications grants already seeded.

Backend verification: `sudo service postgresql start && node node_modules/vitest/vitest.mjs run tests/assets.service.test.ts tests/assets.api.test.ts` (backend directory).
Frontend verification: `node node_modules/vitest/vitest.mjs run src/features/assets/assets.test.jsx` (frontend directory).
The assets E2E spec is written against real clicks/backend responses and the shared console-error fixture; execution, independent critic review, integration checks and commit remain parent-owned.

## Test repository

Open `/repository` from workspace navigation. Tests and suites have scoped inventories/detail, full-field create/edit, expected versions, independent approval, clone, retirement, JSON atomic import and version history. Column selection, density and URL search/filter controls are available. Active inventory includes all four disposition counts/percentages, manual/automation and smoke/regression comparison toggles, type counts by application, ranked manual percentages and application shares with bars and complete text/table alternatives. Toggles change visual comparisons only; filters constrain all backend metrics before pagination. Export is explicitly deferred to controlled reporting. Requirement/story links are real nullable scoped FKs; release links and execution outputs remain unavailable. Suite memberships and application suite mappings are real PostgreSQL FKs; application detail renders connected suite links and the application form accepts real suite reference IDs (same application only). Suite approval is derived: Approved requires at least one non-retired included test and all non-retired included tests approved; it is not a separate suite approval snapshot.

Migration `0004_repository` is additive. Development seed adds synthetic repository pairs only to positively identified existing seed-owned applications, never creates applications or overwrites fixtures.

Backend feature check (backend directory): `sudo service postgresql start; trap 'sudo service postgresql stop' EXIT; TEST_DB_NAME=eqip_repo_completion_test node node_modules/vitest/vitest.mjs run tests/repository.service.test.ts tests/repository.api.test.ts`
Frontend feature check: `node node_modules/vitest/vitest.mjs run src/features/repository/repository.test.jsx`.
Repository E2E is delivered but not executed by the worker; the parent must provision a real Insurance application; the independent reviewer is seeded as reviewer@eqip.example using the same DEV_PASSWORD, run the critic/browser/integration checks and commit.

## In-sprint quality
Open `/sprint` for portfolio/project/squad/sprint filters, Stories/Jira Tickets, Tests In Sprint/Automation/Jira Trends, health categories and squad defect totals. Create/edit requirements, stories and defects through real APIs; repository forms accept linked requirement/story IDs. All records retain scope, owner, PI, status, version and audit. Acher IDs can be supplied during defect triage. Six PI lines and table are current persisted cohorts, not live Jira/historical snapshots. Missing denominators display Unavailable. Synthetic seed touches only positively identified owned demo apps and never changes users/grants or existing fixture edits. SprintSnapshot persistence exists but no read-generated snapshots are invented.

Migration `0005_sprint` adds tables/checks/indexes and real scoped FKs; applied migrations are unchanged. Backend check (in backend): `sudo service postgresql start && { TEST_DB_NAME=eqip_sprint_test node node_modules/vitest/vitest.mjs run tests/sprint.service.test.ts tests/sprint.api.test.ts tests/repository.service.test.ts tests/repository.api.test.ts; result=$?; sudo service postgresql stop; exit "$result"; }`. Frontend check (in frontend): `node node_modules/vitest/vitest.mjs run src/features/sprint/sprint.test.jsx src/features/repository/repository.test.jsx`; build with `node node_modules/vite/bin/vite.js build`.

Sprint E2E is written with clicked CRUD/linkage and backend-response assertions using the existing console-error fixture. It is intentionally not run here; browser/integration/critic/git/graph/publishing remain parent-owned. Parent must supply a real editable application and E2E_PASSWORD matching DEV_PASSWORD.

## Durable HTH execution
Open `/executions`; API paths include GET /hth/summary, GET/POST /executions, GET /executions/:id, POST /executions/:id/rerun, PATCH /executions/:id/results/:resultId, GET/POST /evidence, POST /executions/:id/favorite. Build backend and start a separate worker with `npm run worker` (node dist/worker.js), alongside node dist/index.js. Worker provisions/migrates the env-named database, polls durable PostgreSQL jobs, records heartbeat and awaits active work on SIGTERM/SIGINT. Configuration is in backend/.env.example. No in-memory queue or live runner calls. Simulation scenarios are deterministic; outcomes and metadata persist. Required evidence references are inert validated metadata, not uploaded artifacts or verified external existence. See execution policy for exact calculation/security contracts.

Migration 0006_execution is additive; prior applied migrations unchanged. Release/environment/gate/governance references remain null until their owning slices. Deployments/environment health and controlled export remain Unavailable. Personal favorites persist; email opens a local mail client only. UI preserves Public Sans and Vital Integrity. The worker/readiness foundation is no longer absent: worker heartbeat is persisted; production readiness/Compose remain parent work.

Feature checks (backend): `sudo service postgresql start && { trap 'sudo service postgresql stop' EXIT; TEST_DB_NAME=eqip_execution_test node node_modules/vitest/vitest.mjs run tests/execution.service.test.ts tests/execution.api.test.ts tests/repository.service.test.ts tests/repository.api.test.ts; }`.
Frontend: `node node_modules/vitest/vitest.mjs run src/features/execution/execution.test.jsx`; `node node_modules/vite/bin/vite.js build`.
E2E execution.spec.js is delivered for parent-owned live API+worker+frontend testing, NOT run here. Parent must provide a runnable active suite and real application before browser testing. Integration/E2E/graph/git/publication not executed by this worker.

### Execution completion checks
The additive `0007_execution_integrity` migration now enforces same-application execution/test/defect result links in PostgreSQL; 0006 remains unchanged. OpenAPI describes execution/result/evidence/summary DTOs, action requests and all filters. Dashboard KPI sparklines and absolute prior-window deltas use persisted seven UTC-day cohorts, not fabricated historical measurements. Result-grid filters and display settings survive URL reloads. Development-only synthetic builds are ownership-gated and fixed to January 2026; set endDate to 2026-01-14 to inspect their trends. Seed creates no applications, live artifacts or queued jobs and preserves existing records.

Completion verification uses only execution service/API/component tests and tier builds. Backend command (in backend): `sudo service postgresql start && { trap 'sudo service postgresql stop' EXIT; TEST_DB_NAME=eqip_execution_completion_test node node_modules/vitest/vitest.mjs run tests/execution.service.test.ts tests/execution.api.test.ts; }`. Standalone worker process/signal smoke, browser/visual accessibility, integration and Compose remain lead-owned and are not claimed by these tests. Evidence is explicitly SIMULATED inert reference/checksum metadata, never an uploaded artifact or live external verification.


## Scheduling and automation intelligence
Open `/scheduling` from workspace navigation for real schedule CRUD, pause/resume/disable/run, next-occurrence calendar, retained execution/result history, scoped automation metrics/charts, filters and definition drilldowns. Run the existing separate worker (`node dist/worker.js`) to scan due schedules. Additive migration `0008_scheduling` installs schedules, occurrence uniqueness, retry controls, modeled notifications and integrity checks; applied 0006/0007 remain unchanged. Environment is a descriptive label; no reservation validation or live outbound delivery is implied. Financial ROI and historical automation growth remain explicitly Unavailable because their measured inputs do not exist; debt/candidates are defined manual backlog, not fabricated financial value.

Backend feature verification (backend directory): `sudo -n pg_ctlcluster 16 main start; start=$?; if [ $start -eq 0 ]; then TEST_DB_NAME=eqip_scheduling_test node node_modules/vitest/vitest.mjs run tests/scheduling.service.test.ts tests/scheduling.api.test.ts; result=$?; else result=$start; fi; sudo -n pg_ctlcluster 16 main stop; stop=$?; echo TEST_EXIT=$result POSTGRES_STOP_EXIT=$stop; exit $result`.
Frontend: `node node_modules/vitest/vitest.mjs run src/features/scheduling/scheduling.test.jsx`; build each tier with its existing build command. Scheduling E2E contains real clicked creation/edit/pause/resume/worker history plus real invalid-time response fixture, delivered but NOT executed by this worker. Parent must supply a runnable real suite/application and run live browser/integration checks before commit. No git, graph or publishing performed here.

## Environments
Open `/environments` for full-field inventory, scoped health/capacity KPIs, URL filters, detail, create/edit, persisted readiness, reservation and cancellation. UTC instants include offsets. Reservations are exclusive half-open windows and reject overlap, maintenance, unavailable resources, exhausted capacity, stale versions and unauthorized owners. Application forms accept real environment UUID references; execution and schedules accept nullable mapped environment UUIDs and validate current readiness. Existing schedule labels and legacy execution UUID metadata are preserved by additive `0009_environments`; no applied migration is edited. Monitoring is simulated, current release/test-data relationships remain unavailable pending their own slices. Retire resources using availability status instead of destructive deletion.

Development seed adds synthetic environments only to positively identified existing seed-owned applications, idempotently preserving edits. Tests use NEW `TEST_DB_NAME=eqip_environment_test`. Backend: `node node_modules/vitest/vitest.mjs run tests/environments.service.test.ts tests/environments.api.test.ts` from backend with PostgreSQL start AND stop in the same enclosing command. Frontend: `node node_modules/vitest/vitest.mjs run src/features/environments/environments.test.jsx`; build with the existing tier command. Environment E2E is written with real clicks, backend rereads and console fixture, deliberately NOT executed here. Parent owns browser/visual/integration execution, verification and commit. No git, publish or graph action performed by this worker.

Environment-only follow-up `0010_environment_execution_constraint` replaces the legacy environment-null execution check without modifying applied 0009. Both migrations must deploy before storing mapped execution UUIDs.

## Test-data operations
Open `/testdata` for metadata inventory, full draft forms, requests, fulfillment, provision/mask/refresh/retire and operation/usage history. Migration `0012_testdata` is additive; applied migrations are unchanged. Synthetic provisioning persists deterministic digest/count outcomes, never imports source data. Sensitive source labels are redacted; raw records and exports are not accepted. Requests use separate `data-requests` grants; dataset creation, Execute and Edit remain separate. Expected versions are mandatory on edits/actions. Expired data may be renewed explicitly through refresh; retirement preserves history.

Environment readiness now checks actual datasets; missing or unsafe data cannot pass. Execution/scheduling accept optional datasetIds, validate suite mappings and revalidate at runner start/completion. Development seed adds only missing draft metadata to positively identified owned demo resources, preserving existing users/grants/records. Provision the drafts before readiness checks.

Feature checks: in backend, start PostgreSQL and stop it with an EXIT trap in the same command, using `TEST_DB_NAME=eqip_testdata_test` and the testdata/environment service/API files. Frontend component test is `src/features/testdata/testdata.test.jsx`. Testdata E2E is written but NOT run; lead supplies mapped environment and executes browser/integration/visual verification. Existing strict console fixture may flag Chromium's expected 409 resource error. No git/graph/publish actions were performed.


### Test-data consistency completion
Deploy additive `0013_testdata_integrity` and `0014_testdata_consistency` together after 0012; never edit applied migrations. Requirement keys are exact case-insensitive metadata (suite requirements also support `type:` and `code:` selectors). Direct relation edits synchronize compatibility arrays. Deferred database checks reject parent remaps or consumed-suite removal that would invalidate retained references. Requests consistently return complete history and authoritative suite IDs.

The preserved test-data UI includes sort/direction URL controls, all-field inline validation, native confirmation before actions and a fulfilled-dataset link while request detail/history stays synchronized. Synthetic counts are logical outcome metadata, not raw rows; digests are internal. The race regression revokes masking at the real runner start transition and proves no results/evidence/usage completion commits.

Final checks (backend directory): `sudo service postgresql start; trap 'sudo service postgresql stop' EXIT; TEST_DB_NAME=eqip_testdata_final_test node node_modules/vitest/vitest.mjs run tests/testdata.service.test.ts tests/testdata.api.test.ts tests/execution.service.test.ts; node node_modules/typescript/bin/tsc`. The named database was absent before first bootstrap; 0013 and 0014 were applied from scratch. Frontend: `node node_modules/vitest/vitest.mjs run src/features/testdata/testdata.test.jsx`; `node node_modules/vite/bin/vite.js build`. E2E spec updated for confirmations and request-detail linkage but not executed; browser/visual/integration/git/graph/publish remain lead-owned.

## Release readiness (inferred configurable baseline v1)

Release View, Create, Edit, Configure and Execute are distinct persisted grants under `releases`. Baseline maintainers (Platform Administrator, Release Manager, Quality Engineering Manager) receive these five; others receive View only within assignments, subject to existing vendor restrictions. Approval/Waive grants belong to governance, not releases. Configure cannot confer Execute; evaluation cannot change rules. Release scope and gate identity are immutable. API versions and serializable audit/evaluation transactions prevent stale writes and partial history.

All sixteen named gates use a fixed rule registry. Each has a configurable positive weight (up to 100), component (Business/Technical/Quality/Operational), ordered percentage thresholds, applicability, mandatory and waiver-eligibility flags, and provenance. No expression is evaluated. Baseline equal weights, pass 100 and warning 80 are inferred, not a contractual quality policy. Component and overall scores are weighted means of applicable measured signals; any unavailable applicable signal propagates null. Deployment confidence uses the same measured weighted mean, not a calibrated forecast. Defaults group planning/coverage into Business; unit/code/security into Technical; environment/data/monitoring into Operational; remaining gates into Quality. Captured definitions retain exact formula grouping.

Planning = active planned tests / all selected-suite or explicitly release-linked tests. Coverage = distinct stories and requirements covered by active planned tests / all application stories and requirements (conservative application-wide scope until a release backlog mapping provider exists). Manual and automation completion = completed PASSED/FAILED latest explicitly release-linked results / planned category tests. Regression/security/performance/accessibility = PASSED latest results / planned category tests. Required evidence = matching validated latest per-result required artifacts / required planned artifacts. Environment = current recursive readiness including dependencies, incidents, capacity and current-owner data / mapped environments; historical Ready validation does not independently pass. Data = exact suite requirements met by nonexpired available refreshed appropriately masked mapped datasets with active currently assigned owners / suite requirements. Defects = 100 if no open application defects, else 0 (conservative application scope); critical open application defects always block. Empty denominators are Unavailable, never 100. Unit coverage, SonarQube/CAST, monitoring and deployment providers remain Unavailable. Approval/waiver measurement uses current persisted governance decisions as described below. Application scalar assessments are not release-scoped evidence and never silently substitute.

Recommendation priority: critical defect or unavailable mandatory input => Blocked; failed non-waivable mandatory check => Not Ready; remaining failed mandatory check => Waiver Required; measured advisory warning/failure => Ready with Risk; measured all healthy => Ready. Missing overall measurement blocks. Waiver Required is a recommendation, not an approved waiver. Waived is a persisted result vocabulary reserved for approved governance; current governance can generate it only from a valid saved approved waiver, without fabricating the underlying signal.

0015 adds actual release/test/execution/evidence/environment FKs and release-suite rows, replaces only pending-release checks, retains governance-null protection and immutable snapshots. Every evaluation snapshots aggregate fields, definitions, values, evidence provenance and relationships. Deployment, live external scanners and calibrated AI are not implemented; approvals and waivers are supplied by governance below. Manual rollback must first export retained history, then use a NEW reviewed migration to remove new triggers/relationships/models and restore pending checks only after ensuring no release links remain; never edit historical migrations or delete evaluation history to force rollback. No rollback was run.

### Release workspace completion
Open `/releases` for URL-backed search/scope/recommendation/sort/direction/page-size controls, full-field create/edit and reevaluation. `/releases?tab=gate-inventory` lists configured gates with fixed name/rule/component and literal true/false mandatory/applicable/waiverEligible filters. All filters precede server totals/paging; status and irrelevant query fields return 422. Create gate submits the existing POST contract for a missing fixed gate; normal new releases already have sixteen gates, so duplicates visibly conflict and retain input rather than replace history.

After gate/configuration/suite-link writes the detail is refreshed before evaluation can use the current version. Cleared current summaries and gate results are not shown as historical measurements. History links use immutable evaluation IDs; nested captured summary, definitions, stories, requirements, suites, results, complete inert evidence metadata, resources/findings and dataset issues are inspectable with URL-backed expansion. Missing links are Unavailable; empty records are not proof of completion. Full gate configuration history includes database-named snapshots; unavailable pre-backfill versions cannot be reconstructed. Current cached evidence is not live monitoring.

Unit/scanner/deployment/monitoring and AI providers remain honestly unavailable. Governance approvals/waivers now use actual persisted current-authority decisions. Deployment confidence remains an inferred weighted mean, never authorization or calibrated prediction. Applied Prisma/0015/0016 are unchanged by this UI/contract completion.

Targeted verification: backend `TEST_DB_NAME=eqip_releases_ui_test node node_modules/vitest/vitest.mjs run tests/releases.api.test.ts` with PostgreSQL start and EXIT-stop trap in the same command; backend `node node_modules/typescript/bin/tsc`. Frontend `node node_modules/vitest/vitest.mjs run src/features/releases/releases.test.jsx` and `node node_modules/vite/bin/vite.js build`. Real clicked configuration/evaluation E2E is written, not executed by assignment; lead owns browser/integration verification and commit.

## Governance (partial slice for parent verification)
`/governance` provides procedure forms, approval/waiver/risk acceptance/policy exception requests, routed review decisions, evidence association, detail/history, URL-backed scope filters, pagination, aging and conflict recovery. Migration `0017_governance` adds full records, restrictive foreign keys and immutable history. Existing `reviewer@eqip.example` is the distinct human reviewer; seed extends missing governance grants idempotently without fabricated approvals. Use the same configured synthetic password. Self approval is forbidden; expiry and target gate version are enforced. Risk/exception DELETE withdraws pending requests rather than erasing history.

Release evaluations now consume actual approved unexpired scoped approvals and waivers. Current reviewer authority is checked; approvals count distinct reviewers, waivers match exact gate version and never supply fabricated measurements. Current release caches are invalidated after governance writes; reevaluate explicitly. Missing scanner, monitoring, tool/team sources remain Unavailable. Framework membership is measured from persisted scoped tests when a denominator exists; EQE uses configured weighted applicability obligations.

Targeted checks use `TEST_DB_NAME=eqip_governance_test`, with PostgreSQL started and stopped in the same command. Governance/release service/API files and governance/release component tests only; independent backend/frontend builds. `frontend/e2e/governance.spec.js` is written for clicked distinct-human waiver approval, immutable saved history and release reevaluation, NOT executed here. Parent owns E2E/visual/integration verification and commit. See `GOVERNANCE_HANDOFF.md` for exact results, manifest and material gaps; this slice is not marked done.

### Current governance UI and API contract
Governance policy forms include configured weight/component/provenance and allowlisted policy/status/risk selects. Scope, routing and gate targets cannot be changed after creation. Responsible-party choices come from `/api/v1/governance/reviewers` with current View+Create scope authorization, only ID/name, and current candidate View plus View/Approve/Waive eligibility. Narrow name search when the bounded choice page is incomplete. IDs for application/release/procedure/gate and existing evidence remain explicit UUID references; the server validates their authoritative scope.

Only current routed distinct reviewers see inline decisions. Requesters attach evidence before review; procedure configuration and evidence require Edit+Configure. Human reasons are bounded to 4000 characters and rendered as inert text. Failed drafts, evidence and decision reasons remain available; a 409 requires reload and explicit resubmission. URL state includes workflow, filters, sorting, pagination, selected record and saved history snapshot. DELETE risk/exception returns an empty 204 and retains history.

OpenAPI documents distinct scalar mutation, effective-status list/create and full detail/history DTOs, strict query shapes and safe errors. Deploy migrations through 0019 before using current governance. Tool/team/external provider limitations remain explicit; configured weighted EQE is not external certification. Governance E2E has two separate real clicked waiver and release approval/execution-evidence journeys, imports the strict console fixture, and is delivered **without execution** by assignment. It discovers actual authorized applications/reviewers and requires an actual same-application executable suite plus running worker, not guessed seed IDs. Lead owns live browser, visual/mobile/keyboard and cross-feature integration verification and final commit; governance is still the same single todo.
