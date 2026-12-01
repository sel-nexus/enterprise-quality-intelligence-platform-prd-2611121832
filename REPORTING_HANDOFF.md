# Reporting handoff — PARTIAL, do not mark todo done

Exact source inventory and material gaps: `reporting_manifest.json`. Baseline HEAD d544719 is lead-provided; no Git command was executed. All 12 planned feature files exist and have implementations (5 backend modules, 2 backend tests, 3 frontend files, 1 E2E spec, plus migration). Shared modifications are enumerated in the manifest. PLAN/todos were not changed.

## Verified
- npm registry validated and exact installed pins: exceljs@4.4.0, pdf-lib@1.17.1, pptxgenjs@3.12.0.
- Backend: `TEST_DB_NAME=eqip_reporting_test EXPORT_STORAGE_DIR=./reporting-test-exports AUTH_RATE_LIMIT=10000 node node_modules/vitest/vitest.mjs run tests/reporting.service.test.ts tests/reporting.api.test.ts` (cwd backend): **50 passed**, 28 service + 22 API. `reporting_pg_verified.log`.
- PostgreSQL 16 main was started and stopped in the same shell command using an EXIT trap. Initial run guarded that eqip_reporting_test did not exist; subsequent focused fixes reused only that task-owned DB. Final pg_lsclusters confirmed down. No application DB reset.
- Frontend: `node node_modules/vitest/vitest.mjs run src/features/reporting/reporting.test.jsx` (cwd frontend): **5 passed**, `reporting_frontend_verified.log`.
- Backend compile: `node node_modules/typescript/bin/tsc` (cwd backend): exit 0, `reporting_backend_verified_build.log`.
- Frontend production build: `node node_modules/vite/bin/vite.js build` (cwd frontend): exit 0, `reporting_frontend_build.log`; large chunk warning remains.
- Initial test failures were corrected: role permission composite key in revocation test, and defect resource mapping to existing repository grants.

Real XLSX/CSV/PDF/PPTX/PowerBI JSON bytes are generated and downloaded in service tests. XLSX workbook, PPTX ZIP/XML, PDF structure/subject and JSON are parsed. Files have owner-gated endpoints, current grant/cohort-version checks, private names, symlink rejection and length/checksum verification. Queue/history/completion use real PostgreSQL. CSV formula prefixes and recognized identifier masking are tested. Retry collision test proves an existing file is not overwritten or deleted.

## Parent actions / material limits
- **FR-INTEL-05 remains incomplete:** all categories offer scoped source ledgers, not full computed metrics/trends/scorecards/predictions/business outcomes. No fabricated financial benefits.
- PHI defense excludes raw notes, payloads, contacts and person fields; masks recognized identifier patterns in selected labels. It is **not** a general clinical-text classifier. Label governance/full PHI classification remains necessary.
- Usage/adoption aggregation currently requires reporting + intelligence grants but does not independently recheck the original usage resource grant; review and tighten before release.
- Source DTOs are explicit projections but category row typing is Record<string,string>, not a category-discriminated schema.
- No inventory Export controls beyond ReportsPage, no Compose/Dockerfiles/shared export volume foundations (none existed), no deployed storage/encryption/retention proof. API and worker must share EXPORT_STORAGE_DIR.
- Crash between file write and DB completion can leave an orphan collision. Failure is safe but operator reconciliation remains required; no automatic orphan recovery.
- PDF substitutes ASCII for non-ASCII content; text watermark extraction and actual visual/layout review were not performed.
- Most category tests use empty cohorts, not rich real category fixtures. Comprehensive concurrent revocation/source-grant/rollback matrix remains incomplete. E2E currently downloads CSV and JSON only.
- ReportsPage is formatted readable JSX but its status/table sections remain within the page rather than separate feature components. URL format selection is local state; category/date/page are URL-backed.
- Shared profile route allowlist still denies report bookmarks/default landing; no profile edits made. Shell saving a reports view therefore yields a server validation error.
- npm installation reported 14 vulnerabilities (5 moderate, 7 high, 2 critical), unremediated. Installation changed the backend lockfile; review dependency diff before commit.

## Explicitly not run
E2E (two real clicked-download/error-fixture specs written in `frontend/e2e/reporting.spec.js`), integration, visual preflight, Compose, Git, publishing and graph operations were deferred by assignment. Parent must review, finish material gaps, verify and commit. Do not call this a fully completed reporting todo.

Scratch scripts and logs are work evidence, not application source. Source manifest excludes those and private generated test export files. Preserve other workers' existing content.
