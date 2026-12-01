# SAME admin application trigger repair

## Result

The delegated admin application edit regression is repaired and verified. Overall verification is **partial** because five application deletion assertions fail on retained audit/usage foreign keys outside this authorized trigger repair. Parent owns final review/verify/commit and todo closure.

## Exact application changed manifest

1. NEW `backend/prisma/migrations/0038_trigger_fix/migration.sql`: replaces only `demand_reverse_mapping_guard()` with table-specific PL/pgSQL IF/ELSIF branches. The three original demand predicates, error messages, SQLSTATE 23514, and RETURN NEW remain intact. No trigger removed or disabled.
2. MODIFIED `backend/tests/admin.api.test.ts`: adds application persisted description/segment/version assertions and an explicit unchanged-segment SQL update regression assertion. Existing positive HTTP 201, detail, audit, stale 409, revoked owning grant, and final-state assertions remain intact.

`admin_repair_manifest.json` records final/prior SHA-256 values. Baseline comparison across backend source/tests/prisma/docs and frontend source confirms exactly these two changed files. All applied migrations 0001–0037, Prisma schema, and application service/source remain byte-identical. No dependencies, PLAN, todos, frontend, or policy changes. Compilation refreshed generated backend/dist output (not in application manifest).

## Proven cause

Fresh `eqip_admin_repair_test` reproduction: original admin API suite 42 passed / 1 failed; application edit returned HTTP 500 at applications/service.ts:483 update.

Direct PostgreSQL error (`admin_repair_pg_exact_context.log`):
- SQLSTATE `42703`
- Message: `record "new" has no field "portfolio_id"`
- CONTEXT: SQL expression `TG_TABLE_NAME = 'demand_teams' AND EXISTS (SELECT 1 FROM demands WHERE team_id=OLD.id AND portfolio_id<>NEW.portfolio_id)`; PL/pgSQL function `demand_reverse_mapping_guard()` line 9 at IF.
- Routine: `plpgsql_exec_get_datum_type_info`.

Origin: applied `0033_demand_completion/migration.sql`. SQL AND cannot prevent planning a reference to a field absent from the trigger row. Applications have segment_id, not portfolio_id. The owning service includes segment_id in its update even when unchanged, invoking demand_reverse_application. A description-only SQL diagnostic did not invoke that column-specific trigger; explicit SET segment_id=segment_id reproduced the exact failure. No service bug or service change was needed.

## Verification

- `cd backend; node node_modules/typescript/bin/tsc`: PASS (`admin_repair_build.log`).
- Fresh DB after repair: `TEST_DB_NAME=eqip_admin_repair_test AUTH_RATE_LIMIT=500 node node_modules/vitest/vitest.mjs run tests/admin.service.test.ts tests/admin.api.test.ts tests/admin.runtime.test.ts tests/applications.service.test.ts tests/applications.api.test.ts`: **122 passed / 5 failed / 127 total**, no skipped tests (`admin_repair_pg_final.log`).
  - admin API: **43/43 passed**, including application mutation/version/audit/stale/revoked source-grant regression.
  - admin service: **25/25 passed**.
  - admin runtime: **6/6 passed**.
  - applications API: **31/32 passed**.
  - applications service: **17/21 passed**.
- Migration 0038 recorded applied, all three demand_reverse triggers enabled (`admin_repair_guard_checks.log`). Initial guard diagnostic could not find seeded demand linked to both application and team; it made no persistent changes. Corrected diagnostic used transaction-local fixtures.
- Live PostgreSQL guard checks: invalid application/portfolio/team moves rejected with original message and SQLSTATE 23514; unchanged mapping updates pass for all three tables. All diagnostic fixtures rolled back (`admin_repair_guard_verified.log`).
- Exact two-file manifest and all prior migration hashes: PASS.
- PostgreSQL 16 started and STOPPED with EXIT trap in every same shell command. Final pg_lsclusters: down. Repair database freshly created initially; ownership marker checked before recreating only this run's database for final tests. DB retained for parent inspection.

## Remaining failures — no guards relaxed

All five final application failures occur at delete operations, not edits:
- applications.api.test.ts:186: positive delete expects 204, receives 409; PostgreSQL `usage_events_application_id_fkey` blocks deletion after usage capture.
- applications.service.test.ts:126,154,186,233: delete/cleanup receives CONFLICT 409; PostgreSQL `audit_events_application_id_fkey` blocks deletion of audited application rows.

These retained-history FK conflicts are separate from malformed trigger field resolution and outside the permission to fix only the malformed trigger expression. Application tests, service, history, and FK guards were not rewritten or weakened. Do not describe the combined application suite as green. Lead must decide any separate deletion-contract work; no such decision taken here.

## Evidence / boundaries

Evidence files: admin_repair_baseline.json, admin_repair_manifest.json, admin_repair_db_owned, admin_repair_build.log, admin_repair_pg_before.log, admin_repair_pg_context.log (first description-only diagnostic), admin_repair_pg_exact_context.log, admin_repair_pg_final.log, admin_repair_guard_checks.log, admin_repair_guard_verified.log, and this handoff. These are task evidence, not files to commit blindly.

No git/commit/publish/graph/E2E/integration-suite/deployment commands executed. No production system changed. No acceptance tests removed, skipped, or weakened.
