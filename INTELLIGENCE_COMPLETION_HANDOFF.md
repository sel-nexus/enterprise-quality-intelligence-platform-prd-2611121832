# Intelligence backend completion handoff — partial, do not mark todo done

## Scope and result
Continued the SAME intelligence todo from INTELLIGENCE_HANDOFF.md. No UI, E2E, integration suite, git, publish or graph execution. The 0024 migration was not changed. Parent retains UI completion, full verification and commit decision.

## Changed application/document files (exact)
1. backend/src/features/intelligence/service.ts — scoped configuration variants, source-aware reads, effective-time partitions, reduction calculations, bounded threshold rules, pre-response read intent capture.
2. backend/src/features/intelligence/repository.ts — independent provider grants, corrected PASSED/FAILED/ERROR execution literals, active automation eligibility/debt/stability, rolling MAU/segment denominator, explicit unsupported-filter reasons, live governance/readiness providers.
3. backend/src/features/intelligence/schema.ts — optional segmentId/applicationId configuration scope.
4. backend/src/features/governance/service.ts — extracted existing summary body into intelligenceSummary(transaction,actor,filters), read-only seam; original public summary still wraps the same body in its authorized transaction.
5. backend/prisma/schema.prisma — definition baseKey/scopeKey/segmentId/applicationId and scoped uniqueness.
6. backend/prisma/migrations/0025_intelligence_integrity/migration.sql — NEW additive scoped columns/FKs/index, append-only history/observation/usage triggers, effective observation insert checks.
7. backend/tests/intelligence.service.test.ts — 28 real PostgreSQL tests, including added effective partitions, SQL immutability, scoped Configure, source denial, rolling MAU, live governance and threshold branches.
8. backend/tests/intelligence.api.test.ts — 10 real PostgreSQL HTTP tests, including read intent present immediately after response.
9. backend/docs/policies.md — completion contract, formulas, scoped variants, provider filter limitations, durable read intent semantics, migration preservation.
10. backend/docs/openapi.yaml — scoped configuration fields and dashboard effective-time/source/filter descriptions; JSON format retained.

SHA-256 inventory: intelligence_completion_manifest.json. 0024 final SHA-256: 8c52348d2d2ebf21802e9f3709fe8ead318c79b280d4a186677e0e1a322c36fb. This run did not write 0024.

## Verified exact results
- Prisma client generation: `node node_modules/prisma/build/index.js generate` in backend, exit 0 (6.19.0).
- Latest backend build: `npm run build` in backend, exit 0; intelligence_completion_build_verified.log.
- Latest tests: `TEST_DB_NAME=eqip_intelligence_completion_test node node_modules/vitest/vitest.mjs run tests/intelligence.service.test.ts tests/intelligence.api.test.ts tests/governance.service.test.ts tests/governance.api.test.ts` in backend: **71 passed / 0 failed**, 4 files: intelligence service 28, intelligence API 10, governance service 22, governance API 11. intelligence_completion_verified.log.
- Dedicated database was absent at initial run, provisioned/migrated/seeded by existing guarded bootstrap. Subsequent checks reuse only that dedicated database and retain append-only fixture history.
- Every PostgreSQL test command started cluster 16/main and stopped it with an EXIT trap IN THE SAME COMMAND. Latest reported 16/main down.
- OpenAPI parsed with Python json.loads; 10-file inventory exists. Parsing is syntax validation, not full OpenAPI semantic certification.

## Failures and focused fixes (retained evidence)
- Initial builds found widened TestCase status type and JsonValue create typing; corrected with Prisma typed filter and InputJsonValue weights.
- First PG run 25/26 passed: denied Configure returned schema validation before authorization; added pre-validation permission gate, retained strict scoped validation.
- Second PG run 35/36 passed: read capture used router-relative req.path and never resolved original API resource. Fixed to originalUrl without query; synchronous persistence API test then passed.
- Third run 69 passed. Added two adoption/live governance tests and corrected existing execution grant resource identifier from plural URL to singular `execution`.
- Expanded run 70/71 passed: test used not.toContain on a null reason for a valid live governance result; strengthened to require internal source and nonnull value. Latest 71/71 passed.

## Important implemented semantics
- Source denial never becomes a fabricated zero or measured fallback for known providers; partial provider grants make the entire metric unavailable rather than silently shrink its denominator. Application label projection requires applications View; owner/contact labels removed.
- Configurations can be application/segment variants under explicit intelligence View+Configure grants; global changes remain platform-only. Exact compatible application variant overrides segment, then global. Scope mismatch is denied on observation writes.
- Windows crossing config changes expose separate evaluated partitions with null aggregate value rather than applying only end config/discarding old-version inputs. Parent UI must render partitions.
- Existing governance compliance engine is called inside caller transaction. Live governance and recursive environment/test-data readiness explicitly reject historical date filters; no historical source state is invented.
- Usage is durable GET access intent committed before JSON response emission, never after finish. Persistence errors prevent a success response. This does not claim delivery to client or mutation usage. Only positively resolved explicit application/detail reads are captured; unscoped list and writes are not fabricated.

## Material remaining gaps / review required
The task is not fully complete; retain pending todo.
1. No exhaustive provider/formula/precedence/filter/rollback branch coverage. Added actual-PG tests are meaningful but not comprehensive; no actual populated execution/provider numerical fixture was added, and resource-readiness positive/negative branches lack dedicated tests.
2. Automation growth correctly remains unavailable without historical status snapshots; ROI/manual effort/productivity reductions need attributable cost/baseline sources and reject generic scalar submissions. No source ledger models/workflows were invented. Financial scalar ledger observations remain supported; there is no authoritative benefit/cost provider.
3. Governance EQE across applications currently averages per-application provider scores instead of pooling configured obligation weights across the full cohort. That aggregation needs correction and exact weighted multi-app tests. Governance/readiness provenance still uses generic cohort text rather than the rich provider denominator/configuration details.
4. Definition variants only activate for a cohort wholly compatible with a single scoped variant; mixed application/segment cohorts do not partition by variant scope. Full scoped heterogeneous aggregation remains outstanding.
5. Effective partitions deliberately yield null top-level value; no approved pooling rule or cross-change reduction semantics implemented. Trend previous partitions are not returned. Prior live governance/readiness values may be recomputed from current state when dates are implicit; do not interpret those as historical trend evidence. Date-sensitive mutable test/defect inventory is not an immutable historical status provider.
6. Additional database insertion integrity still needed: history snapshot/version/effective-time/definition agreement; scope key/segment/application agreement beyond current FKs/check; prevent retroactive history insertions invalidating prior observations. Append-only UPDATE/DELETE triggers and observation effective insert validation are present, not a claim of complete SQL policy protection.
7. GET capture is synchronous attributable access intent, not source-mutation transactional outbox. Source POST/PATCH actions are deliberately excluded, and list capture without explicit application does not emit per-resource events. Bounded list/source-mutation capture and persistence-failure HTTP test still needed if acceptance demands those events.
8. Provider source restrictions are conservative, but full nested source authorization review remains: readiness dependency/test-data provider can inspect broader mapped dependency state internally; unknown measured-only definitions lack a typed source-feature registry. Role grant revalidation in intelligence mutations remains existing passed Actor semantics, not governance's complete session lock policy.
9. Several aliases and domain composites remain incomplete. Production stability has a documented deployment baseline, not a business-impact composite. Contextual threshold logic is bounded/advisory, not full blocking certification policy. Metric definition text for some baseline reductions and snapshot metrics remains generic.
10. OpenAPI still has generic responses; full DTO/provenance/partition schemas need tightening. UI does not yet consume scoped variant fields, partitions, thresholdRisk or accurate unavailable workflow. Parent must handle all UI handoff gaps and deferred UI/E2E/integration checks.

## Run artifacts
New diagnostic scripts: intelligence_completion_edit.py, intelligence_completion_integrity.py, intelligence_completion_providers.py (task-owned edits; do not rerun against already edited code).
New baseline/inventory: intelligence_completion_baseline.json, intelligence_completion_manifest.json.
New logs: intelligence_completion_build_initial.log, intelligence_completion_build_second.log, intelligence_completion_build_third.log, intelligence_completion_build_final.log, intelligence_completion_build_verified.log, intelligence_completion_format.log, intelligence_completion_initial.log, intelligence_completion_second.log, intelligence_completion_third.log, intelligence_completion_final.log, intelligence_completion_verified.log.
This handoff: INTELLIGENCE_COMPLETION_HANDOFF.md. All existing unrelated content preserved.
