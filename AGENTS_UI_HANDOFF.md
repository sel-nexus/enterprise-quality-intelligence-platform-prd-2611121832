# SAME agents todo — UI and historical source authorization handoff

Parent acceptance and commit required. Read AGENTS_COMPLETION_HANDOFF.md for inherited backend algorithm/policy limitations. No todo/PLAN state, git, publication, graph, jobs/worker, notifications/integrations implementation or other-feature implementation changed. Intelligence changes only render/test the existing returned agentMetrics. Existing Public Sans/Vital Integrity tokens retained; JSX formatted and component PropTypes retained.

## Changed application files
Exact 14-file before/after SHA256 and byte manifest: `agents_ui_manifest.json`. Application deliverables:
- backend/src/features/agents/repository.ts
- backend/src/features/agents/service.ts
- backend/tests/agents.service.test.ts
- backend/tests/agents.api.test.ts
- backend/prisma/seed.ts
- backend/docs/openapi.yaml
- backend/docs/policies.md
- README.md
- frontend/src/features/agents/AgentsPage.jsx
- frontend/src/features/agents/client.js
- frontend/src/features/agents/agents.test.jsx
- frontend/e2e/agents.spec.js
- frontend/src/features/intelligence/IntelligencePage.jsx
- frontend/src/features/intelligence/intelligence.test.jsx

`agents_ui_*.py/json/log` are diagnostics, not application commit files. This handoff is a new diagnostic deliverable. No migrations edited.

## Implemented
Historical detail/activity/recommendation nested responses reload current session/source grants. Missing any original repository/execution/releases/production/testdata View withholds mixed-source output/proposal/critic-result, free-text evidence, confidence and applied test ID; workflow identity/status/timestamps survive agents View. No recomputation from mutable current records and no immutable stored evidence changes. This conservative all-or-nothing projection is necessary because stored mixed-source findings lack per-field lineage. It applies to rejection/escalation and identical final-review replay responses as well. Acceptance additionally requires current source View grants. Five real PostgreSQL service tests exercise each independently missing source grant through stale actor snapshots, lists/detail, acceptance denial, rejection/replay and unchanged persisted source IDs/results. One additional HTTP test creates complete source access then revokes repository View, proving dynamic response reprojection on the same session.

Cards and detail render actual backend executions/completions, daily seven UTC buckets, acceptance and prior trend, queue, discoveries, critic findings and independent adoption/compliance ratios with evidence. Activity includes columns plus inspectable cards. Detail shows real findings/reason codes/IDs, immutable prompt/policy version, separately identifiable critic result, proposal discovery/requirement/version/criteria/method and review/escalation metadata. No local fabricated domain records. Exact scope and permission gates suppress Configure/Execute/Approve actions, Disabled/Learning initiation, self/final review and blocked/hidden-evidence acceptance; draft acceptance also needs repository Create. API per-field errors associate with native inputs/selects and preserve drafts. Backend remains authoritative; UI session grants can become stale until refresh.

Demo reviewer `agents-reviewer@eqip.example` is idempotently seeded only if positively identified synthetic Claims already exists, and is scoped only to that application as QE Manager. Existing users/grants remain intact. Password uses configured DEV_PASSWORD. E2E defaults to this distinct reviewer and asserts actual output/findings, persisted independent critic and final distinct rejection via backend reads after UI clicks. Missing-record test asserts the exact missing-agent HTTP 404 and removes at most one exact Chromium 404 console message; no regex/broad Failed-to-load suppression. E2E spec syntax checked, not executed.

## Observed verification
- Backend build: `node backend/node_modules/typescript/bin/tsc --project backend/tsconfig.json`, exit 0; final `agents_ui_backend_build_verified.log` (empty output is normal successful tsc).
- PostgreSQL targeted final run: **89 passed (63 service, 26 API), two files**, `agents_ui_pg_final.log`. Fresh task-owned `eqip_agents_ui_test` recreated. Command started PostgreSQL and installed EXIT trap stop in the SAME shell invocation; tests used `TEST_DB_NAME=eqip_agents_ui_test DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres node node_modules/vitest/vitest.mjs run tests/agents.service.test.ts tests/agents.api.test.ts` from backend. Bootstrap applied existing migrations. `pg_lsclusters` afterward confirmed 16/main down. No application DB reset.
- Initial backend build failed on two overly broad replacement sites; fixed configuration/prompt returns before successful builds. Initial PG run had 87 passed / one failed because initial demo reviewer segment-wide scope correctly received test escalation. Seed was corrected to positively identified Claims application-only scope; final fresh rerun all green. Earlier failed logs retained.
- Final frontend targeted run: **27 passed (10 Agents, 17 intelligence), two files**, `agents_ui_frontend_tests_final.log`. Command from frontend: `node node_modules/vitest/vitest.mjs run src/features/agents/agents.test.jsx src/features/intelligence/intelligence.test.jsx`.
- Frontend production build exit 0: `node node_modules/vite/bin/vite.js build`, `agents_ui_frontend_build_final.log`. Existing large chunk warning remains; no scope expansion to global code splitting. React Router future warnings in component logs are warnings, not suppressed test failures.
- OpenAPI JSON parsed and recursive schema references checked: zero missing schema refs; updated nullable evidence and actual list application/critic context. This is syntax/reference inspection, not independent full OpenAPI validator certification.
- `node --check frontend/e2e/agents.spec.js` exit 0. No Playwright/browser/E2E/integration execution, git or graph commands.

## Explicit remaining limits / parent duties
No full-todo or production certification claimed. Parent must execute clicked E2E with existing worker and positively identified synthetic Claims seed fixture, verify scoped reviewer credentials/grants, inspect visual/mobile/keyboard/overflow behavior and commit. Component tests mock HTTP, not live UI wiring. Seed optional reviewer presence on a populated development fixture has not independently been exercised here (fresh test DB intentionally lacks owned demo application). E2E generated-analysis fixture expects real requirement evidence; parent must use the seeded application with requirements. Critical-alert policy and algorithm/cohort/legacy constraints in prior handoff still apply.

Projection preserves agents workflow IDs, application IDs and timestamps; it is not an enterprise export/deidentification policy. Mixed-source evidence is entirely withheld rather than partially reprojected because no trustworthy per-field provenance map exists. No exhaustive simultaneous source-grant race tests, permission permutation UI tests or legacy payload validation. Historical metrics remain agents-governance record aggregates (not source-domain facts). Existing prompt inventory/configuration remains agents View policy; historical run-bound prompt free text is withheld on source denial. Recommendations review defaults backend status filtering behavior; final records are retained and shown with no final-review action. Full audit history browser beyond existing prompt/run/review provenance is not added. No external/live model, causal inference or browser exploration claim.
