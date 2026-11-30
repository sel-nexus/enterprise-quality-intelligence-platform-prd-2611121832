# SAME intelligence UI/contract handoff

## Result
Implemented the bounded frontend/contract completion on the current workspace after the backend handoff. SAME todo must remain pending for the lead's final review, live browser checks and commit. No git, publishing, graph, E2E execution or integration execution ran. No PostgreSQL startup or API execution was needed: backend runtime/source was not changed.

Design mode: preserve; enterprise evidence dashboard; inherited Vital Integrity/Public Sans and existing Button/Shell/styles retained. Minimalist house-style fills unspecified hierarchy only. JSX is formatted and organized into dedicated Evidence, Provenance, Partitions, Trend, Metric, Field and Definition components inside the explicitly bounded page file; no new feature or dependency.

## Every changed application/document file (8)
1. frontend/src/features/intelligence/IntelligencePage.jsx — actual heterogeneous scope variants, exact variant URL selection, current and previous effective buckets, discrete two-window bars only when comparable, readable source/obligation evidence, threshold advisory, unavailable reasons, all returned categories with role-priority ordering, actual paginated selectors, UTC filter date pickers, explicit observation classification/version, scoped configuration/allowlisted weights, field associations/conflicts.
2. frontend/src/features/intelligence/client.js — cancellable definition reads, registered component names, independently authorized paginated selector endpoints with partial-denial reasons.
3. frontend/src/features/intelligence/intelligence.test.jsx — 16 component/client tests covering scope/date/variants/current+previous partitions/provenance/source denial/threshold/config/observation/synthetic/history/errors/loading/conflicts/weights/categories/real selector transport paging.
4. frontend/e2e/intelligence.spec.js — 3 real clicked journeys: isolated observation application, separate configuration application/global definition preservation, actual nonexistent-record error/retry. Written, syntax checked, NOT executed.
5. frontend/src/features/identity/OverviewPage.jsx — authorized roles retain intelligence landing; identities with no intelligence grant retain a real welcome/assignment page rather than crash or imply access.
6. backend/docs/openapi.yaml — complete definition/history/snapshot/observation/dashboard/partition/recursive scoped metric/application/release/recommendation response DTOs; provider-specific evidence explicitly recursive JSON. JSON file format preserved.
7. backend/docs/policies.md — appended UI/response/scoping/evidence/usage/rollback semantics and explicit deferred checks.
8. README.md — same superseding current contract and limitations.

Shell and backend application code/migrations were not changed. Existing unrelated content preserved. Exact current hashes/line inventory: intelligence_ui_contract_manifest.json. Initial hashes: intelligence_ui_contract_baseline.json (Overview was read/changed later, so its initial hash is available in the read transcript rather than that baseline).

## Exact verification results
- Initial intelligence tests: 5/5 passed (intelligence_ui_contract_initial.log).
- Expanded 13-test run: 10 passed/3 failed; fixed API-error label association and fixture missing segment metadata/ambiguous text queries (intelligence_ui_contract_expanded.log).
- Second: 12/13; remaining ambiguity fixed (intelligence_ui_contract_second.log).
- Third: 15/16; Vitest automatic mocking removed array constants; changed to explicit transport mocks preserving the real registry (intelligence_ui_contract_third.log).
- Verified 16/16 exposed one React key warning, fixed before final run (intelligence_ui_contract_verified.log).
- First full frontend run: 160/166, 6 identity failures and 5 uncaught errors; restored identity-only overview and robust scope permission flattening (intelligence_ui_contract_all_tests.log).
- Latest full frontend command: `node node_modules/vitest/vitest.mjs run` in frontend: **165 passed / 1 failed, 14 files passed / 1 failed**, exit 1; no uncaught errors reported in summary (intelligence_ui_contract_all_verified.log). Remaining failure is identity.test.jsx “redirects expired authenticated requests to login but keeps logout failure visible”: its ordered fetch mock's second response (Temporary failure) is consumed by the existing Shell notification GET; logout then receives its default 401. Did not change unrelated notification behavior or out-of-bound identity tests.
- Final affected command: `node node_modules/vitest/vitest.mjs run src/features/intelligence/intelligence.test.jsx` in frontend: **16 passed / 0 failed**, exit 0 (intelligence_ui_contract_final_targeted.log). Only React Router v7 future-flag notices remain; missing-key warning resolved.
- Final build: `npm run build` in frontend: exit 0, Vite 5.4.21, 3.68 seconds (intelligence_ui_contract_build.log). Main JS 937.81 kB / gzip 196.35 kB; existing broad app chunk-size warning remains. No source changes after this build.
- `node --check e2e/intelligence.spec.js`: exit 0; syntax only, not browser verification.
- Python standard JSON parse and local reference traversal: **1032 references resolved** in OpenAPI. Syntax/reference validation only, not full OpenAPI semantic certification or actual HTTP DTO schema validation.

## Remaining limits / lead review
- Full frontend suite is not green due to the named identity mock/notification interaction. Lead should update that test's route-aware network fixture or make an authorized notification decision; do not treat 165/166 as a pass.
- E2E, keyboard/mobile/visual/contrast/runtime layout and cross-feature integration explicitly deferred. E2E requires a running seeded app and admin; fixtures create new synthetic applications via actual UI. Historic observation fixture requires a global cost definition effective in January 2026. Config test uses a separate application and future effective config, never global mutation.
- Definition form remains a sizeable bounded component despite dedicated rendering helpers; no additional component files were created because the assignment explicitly bounded paths. Source review rather than rendered visual review only.
- Actual selector endpoint pagination/denial is component-transport tested, not live API checked here. Product-area choices derive from authorized application metadata. Missing labels remain explicitly unavailable rather than exposing guessed owners. Source Configure checks remain server-authoritative; client aggregate Configure display is not a new permission grant.
- Scoped config draft controls use uncontrolled values to retain failed drafts. Switching between already-existing configuration scopes may retain previous threshold/weights/freshness draft values; target ID/version changes explicitly, but lead should review whether scope switches need explicit draft reset/confirmation.
- The response contracts were tightened from source/Prisma and current backend interfaces, not certified against every live populated response. Provider details remain recursive JSON because sources differ; no generic top-level DTOs or invented provider fields added.
- No trend is invented for null/live/mutable historical sources. Available chart is two discrete equivalent windows; effective multi-bucket values are readable tables rather than fabricated time series.
- Existing backend handoff limitations (activation/history semantics, nested readiness certification, large cohort performance, source-provider breadth, capture-only usage outbox) remain; no claim to resolve them.

## New task artifacts
intelligence_ui_contract_baseline.json; intelligence_ui_contract_manifest.json; intelligence_ui_contract_edit.py; intelligence_ui_forms_edit.py; intelligence_ui_page_edit.py; intelligence_ui_docs_edit.py; intelligence_ui_e2e_edit.py; intelligence_ui_contract_initial.log; intelligence_ui_contract_expanded.log; intelligence_ui_contract_second.log; intelligence_ui_contract_third.log; intelligence_ui_contract_verified.log; intelligence_ui_contract_format.log; intelligence_ui_contract_final_format.log; intelligence_ui_contract_role_format.log; intelligence_ui_contract_all_tests.log; intelligence_ui_contract_all_verified.log; intelligence_ui_contract_build.log; intelligence_ui_contract_final_targeted.log; INTELLIGENCE_UI_CONTRACT_HANDOFF.md. Edit scripts are diagnostic history only: DO NOT rerun against the already-edited files. Frontend dist regenerated by the normal build.
