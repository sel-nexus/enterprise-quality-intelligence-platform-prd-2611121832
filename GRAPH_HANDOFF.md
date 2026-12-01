# Graph slice handoff — partial acceptance, targeted checks green

Implemented only the graph todo. PLAN/todos status remains parent-owned and pending; no git, publishing, code-graph calls, integration suite or E2E execution occurred.

## File manifest
`graph_manifest.json` enumerates every changed/new workspace file with SHA-256 and bytes against `graph_baseline.json`; no prior files were deleted. Application changes:

New (all eleven planned feature paths plus migration):
- backend/src/features/graph/routes.ts
- backend/src/features/graph/controller.ts
- backend/src/features/graph/schema.ts
- backend/src/features/graph/service.ts
- backend/src/features/graph/repository.ts
- backend/tests/graph.service.test.ts
- backend/tests/graph.api.test.ts
- frontend/src/features/graph/GraphPage.jsx
- frontend/src/features/graph/client.js
- frontend/src/features/graph/graph.test.jsx
- frontend/e2e/graph.spec.js
- backend/prisma/migrations/0029_graph/migration.sql

Modified:
- backend/prisma/schema.prisma (typed references, reverse domain relations, GraphContext/GraphNode/GraphEdge)
- backend/prisma/seed.ts (missing graph grants and synthetic context records only)
- backend/src/app.ts (router mount)
- backend/src/features/agents/service.ts (read-only graph grounding invocation; no human-policy override)
- backend/src/features/agents/repository.ts (rechecks retained graph context on historical projection)
- backend/tests/agents.service.test.ts (preserves inference assertions, asserts added graph context)
- frontend/src/App.jsx and frontend/src/layout/Shell.jsx (route/nav)
- frontend/src/styles/index.css (compatible graph extension)
- backend/docs/openapi.yaml and backend/docs/policies.md
- README.md

Root graph_*.py files are task-owned generation/inspection utilities, not runtime dependencies. Root graph_*.log and baseline/schema snapshots are diagnostic evidence; do not commit those indiscriminately.

## Verified results
- Prisma migration diff and client generation succeeded. Migration 0029 applied by test bootstrap to newly provisioned `eqip_graph_test` on first run; existing domain migrations preserved.
- Backend build: `cd backend && npm run build` — PASS (`graph_backend_build_verified.log`).
- Real PostgreSQL targeted tests: `TEST_DB_NAME=eqip_graph_test NODE_ENV=test node node_modules/vitest/vitest.mjs run tests/graph.service.test.ts tests/graph.api.test.ts tests/agents.service.test.ts tests/agents.api.test.ts` — 107 PASS, four files (`graph_pg_verified.log`). Includes 18 graph tests; remaining tests verify existing agents behavior. Prior failed logs retained: initial nonexistent borrowed fixture, then invalid fixture status, then outdated agent expected output; those were fixed, not skipped.
- PG cluster started and stopped in the same shell with EXIT trap for every run. Final `pg_lsclusters` reports 16/main DOWN. No other application database was reset/dropped. Fresh database provisioned initially; later runs retained isolated fixture history.
- Frontend: `node node_modules/vitest/vitest.mjs run src/features/graph/graph.test.jsx` — 3 PASS (`graph_ui_verified.log`). Initial unstable session mock fixed; canceled response cannot overwrite current UI.
- Frontend production build PASS (`graph_frontend_build_verified.log`). Existing large bundle warning remains (about 1 MB minified); no speculative bundling refactor.
- OpenAPI JSON parses and contains all four graph paths with bounded input schemas and documented outcomes.

## Actual implemented behavior
Persisted typed references cover every named entity, plus Release for traceability. API/Service use actual ApiService; Incident maps incident-kind PostDeploymentEvent; Policy maps Procedure; People maps User. Team/Vendor/Pipeline are owned typed GraphContext records, visibly not live sources. FK and exact-one-source checks exist; no fake domain source records.
Graph query uses source and graph grants per node before projection/expansion; stale/misowned mappings are excluded. Hidden bridge traversal is explicitly tested. Cycle-safe visited/dedup, depth/node caps and truncation reasons exist. Impact, visible active-test coverage gaps, root-cause correlation and deterministic token search operate over persisted associations. Human edits require rationale/node versions, scoped endpoint checks, atomic audit, duplicate/stale 409; derived edges require source edits instead. DELETE retires reviewed edges and retains audit. Agent grounding invokes bounded read-only context; historical graph payload is withheld if references lose visibility. Human review remains mandatory.
UI uses existing Public Sans/Vital Integrity, native node controls, topology/list equivalent, source detail, URL search/type/application/depth/selection/mode, impact/coverage/root-cause actions, edit/retire forms and loading/empty/error/retry.

## Material gaps — do not mark fully accepted yet
1. Source synchronization does not yet cover actual ApplicationDependency/EnvironmentDependency, application owner fields, contact mappings, or execution pipelineReference/application pipelineLink context associations. Team/Vendor/Pipeline context seed is disconnected until reviewed edges are added. Thus all types can persist, but not every requested actual domain relationship is synchronized.
2. Synchronization is bounded but not completely snapshot/lineage robust: secondary mapping take:1001 limits do not all set truncation; raw candidate/edge limits precede authorization, so hidden rows can affect scan truncation/results. No explicit authorized-only SQL frontier exists. Source changes may overwrite/retain stale labels on People; current ownership mapping is not fully verified for People nodes. These warrant parent security review before acceptance.
3. Coverage is direct visible-active-test coverage for traversed requirements/stories, not exhaustive path-based coverage. Root-cause is correlation graph, not causal diagnosis. Search is deterministic token matching only. Ask EQIP gets graphContext in output but its narrative inference does not yet consume those relationships to generate graph-derived findings; graph context is evidence rather than complete requested graph-driven analysis.
4. Graph queries currently synchronize up to 100 applications before traversal, not a targeted frontier sync; potential latency on large portfolios. Read-only agents do not synchronize: no prior graph exploration means empty persisted context. Complete source caps/pagination and performance remain gaps.
5. DB enforces FK existence/exact-one-reference, but does not enforce source kind/owned application with a database trigger for all polymorphic sources; service checks ownership and source grants. Full typed relationship matrix only validates Coverage specially. No authorization re-resolution fence inside standalone graph mutation transactions beyond middleware actor.
6. Tests cover core modes/grants/hidden bridge/cycle/depth/node truncation/duplicates/stale/FKs/rollback/read-only grounding/requery, but do not exhaust every named type, cross-application grants, large source caps/scan truncation, real coverage link removal/addition and all edge matrix variants. Frontend tests cover modes/search/save/error/empty/truncation, not every filter/retire/conflict/unauthorized flow.
7. E2E is written, NOT RUN. Spec uses real clicked application→test→release backend assertions and invalid-depth error fixture; it assumes seeded suitable first application, and error fixture currently shares strict console fixture, so expected Chromium 422 console message may require narrowly scoped allowance. No screenshot/visual/mobile/accessibility runtime verification. Topology line positions are illustrative grid layout, no pan/zoom.
8. OpenAPI creation response describes projected GraphEdge while service returns persisted edge fields as well; document full response or project explicitly. AgentOutput schema was not extended for graphContext. Earlier docs' absent-graph statements remain historical text superseded by new Graph section, not all individually rewritten.

Parent should close these material gaps, verify the final complete slice, then update todo/commit. No claim of complete graph acceptance or production certification.
