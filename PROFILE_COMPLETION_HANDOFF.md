# Profile completion handoff — todo1adfc8efd64e

## Result and boundary
Completed bounded profile follow-up in the same workspace. Parent owns verification/commit and todo status. No git/graph/publish/Compose/E2E/integration operations performed. Preserve mode: inherited Vital Integrity enterprise UI, design-minimalist fills behavior gaps only. No new feature or stub. Migration 0040 SHA verified unchanged; no schema migration necessary.

## Changed manifest (18 source/docs files)
Before/after SHA inventory: `profile_completion_manifest.json`, baseline `profile_completion_baseline.json`.
- backend/src/features/profile/schema.ts
- backend/src/features/profile/repository.ts
- backend/src/features/profile/service.ts
- backend/src/features/profile/controller.ts
- backend/tests/profile.service.test.ts
- backend/tests/profile.api.test.ts
- frontend/src/layout/navigation.js
- frontend/src/layout/Shell.jsx
- frontend/src/context/SessionContext.jsx
- frontend/src/context/WorkspaceContext.jsx
- frontend/src/features/profile/client.js
- frontend/src/features/profile/profile.test.jsx
- frontend/src/features/profile/ProfilePage.jsx
- frontend/src/features/profile/workspace.test.jsx (new)
- frontend/src/features/scheduling/SchedulingPage.jsx
- README.md
- backend/docs/openapi.yaml
- backend/docs/policies.md

Routes/schema.prisma/identity login and all other feature consumers remain unchanged. Application favorite links corrected to actual `/applications?detail=` vocabulary; using applicationId on that route would be rejected by its actual list schema. Favorite validation/projection now also uses detail. Sprint destination/nav maps to repository View, matching actual service rather than nonexistent sprint resource.

## Behavior
- Saved path validator reuses each actual feature query schema, plus explicit page UI discriminator/detail vocabulary. Supports UTC instants, demand/capacity from/to, graph query and nested notification/reservation fields. Unknown fields, duplicate query keys, invalid enums/IDs/ranges and unsafe search strings rejected. Old invalid saved links are omitted, not deleted.
- Linked detail/application/release/environment/deployment/procedure/agent/node/scenario records resolve current scope before writes and read projection; forged application/segment filters do not override detail scope.
- Bookmark pages default 1/20, pageSize 1–100. Stable createdAt desc/id asc; visible count/page after access revalidation. Repository fetches bounded 100 batches; deletion uses one owned lookup (works past first 100). Saved filters max30 and duplicate paths rejected; shell/profile display10 at a time. Profile bookmarks20 at a time.
- Application favorites selector pages100 with prior selections retained. Immediate header name update applies server-confirmed own name only, not role/grants. Controlled profile draft resets on reload.
- Nav/landing options filter server-returned grants (no persona guesses). Assistant shortcut also respects agents View.
- Common filters disabled with explicit unsupported text where not consumed. Supported dates write UTC midnight instants into actual startDate/endDate or from/to. Scheduling segment now reaches inventory and automation summary; scheduling dates affect summary only. Existing feature-specific date semantics retained.

## Final checks
1. Backend strict compile: `cd backend && node node_modules/typescript/bin/tsc` PASS; `profile_completion_backend_verified_build.log` empty/exit0.
2. Actual PG targeted service/API: `cd backend && TEST_DB_NAME=eqip_profile_completion_test DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres node node_modules/vitest/vitest.mjs run tests/profile.service.test.ts tests/profile.api.test.ts` PASS **30 service +48 API =78**; `profile_completion_pg_last.log`. Fresh database was absent at first check and bootstrapped/migrated by existing setup; retries reused only this task-owned DB. Every PG command starts16/main, registers EXIT stop, tests, stops within the SAME command. Last pg_lsclusters down. Application DB never reset/used.
3. Frontend: `cd frontend && node node_modules/vitest/vitest.mjs run src/features/profile/profile.test.jsx src/features/profile/workspace.test.jsx src/features/identity/identity.test.jsx src/features/scheduling/scheduling.test.jsx` PASS **9+5+13+5=32**; `profile_completion_frontend_final.log`.
4. Production build: `cd frontend && node node_modules/vite/bin/vite.js build` PASS; `profile_completion_frontend_final_build.log`. Existing >500kB bundle warning retained.
5. OpenAPI JSON-compatible YAML parsed, bookmark pagination parameters checked. 0040 unchanged SHA checked against baseline.

PG added actual invalid route-query, cross-scope detail/forged filter, duplicate destination/saved filters, stable125 bookmarks paging/deleting beyond100, page bounds. Frontend new real-provider tests cover header refresh, permissionfiltered nav, bell restore, supported segment/search/date URL changes, stale detail/page reset, save/remount restored filters. Profile tests add reload draft reset and favorite page beyond100. Existing negative security/audit rollback retained.

Intermediate failures retained: TS Object.hasOwn unsupported by ES2020 (fixed own-property call); dependency fields corrected to existing applicationId/dependencyId; API login rate limiter exhausted by larger table (fresh createApp per test, same real auth); sprint permission mismatch fixed; fresh DB has no application seed (test creates own/foreign fixtures and deletes them); provider component tests initially mounted Shell before session (test wrapper now uses actual session gate). No skipped tests or weakened authorization.

## Material limits for parent
- No E2E, cross-feature integration, visual/browser/full-suite verification or commit; deferred by assignment, not claimed passed. Existing E2E spec unchanged and still contains predecessor generic overview-q examples; parent should align it with truthful feature query vocabulary before execution.
- Bookmark count calculation remains O(owned history), though DB fetches and response lists are bounded. No maxbookmark count imposed.
- Favorite segment choices still use session assignments, not an all-segment catalog for platform administrators. Active shell segment selector similarly retains assignment catalog.
- Common controls intentionally do not invent unsupported feature filters. In particular dates unsupported on application/assets/sprint/environment/testdata/releases/admin; graph uses own query/application controls. Scheduling summary-only date semantics disclosed. No global exclusive-end guarantee for source features with existing inclusive semantics.
- Saved UI-only execution result fields remain inert plain strings bounded200 rather than exhaustive enum/column validation. Admin setting kind remains bounded plain string. LinkedScopes checks scope, not full feature-specific entity lifecycle/source-resource authorization (e.g. graph sourceResource), and not every auxiliary ID such as portfolioId/squadId/history/definition. Backend target feature gates remain authoritative. Parent should review these edges; do not claim exhaustive deep-link semantic equivalence.
- Personal preferences GET still initializes absent row via upsert, inherited behavior. Session login preference-fetch failure behavior unchanged. Notification delivery policy separate; bell preference display-only. Existing uncontrolled unrelated feature forms unchanged.

Task-owned scripts (already applied, do not rerun): profile_completion_changes.py, profile_completion_ui.py, profile_completion_scope.py, profile_completion_tests.py. Other evidence: profile_completion_models.txt, profile_completion_format.log, initial/second/third/final logs retained. Generated backend/dist and frontend/dist are build artifacts, not source manifest.
