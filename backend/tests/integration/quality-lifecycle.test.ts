/** Trace execution evidence through release decisions and production feedback. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../../src/db/client";
import { config } from "../../src/config";
import { login, resolveSession } from "../../src/features/identity/service";
import * as execution from "../../src/features/execution/service";
import * as releases from "../../src/features/releases/service";
import * as production from "../../src/features/production/service";
import * as jobs from "../../src/platform/jobs";
import * as governance from "../../src/features/governance/service";
import * as environments from "../../src/features/environments/service";
import * as testdata from "../../src/features/testdata/service";
import { collectWorkflowEvents } from "../../src/features/integrations/service";

/** Build isolated persistent assets for a complete quality chain. */
async function context() {
  const auth = await login({ email: "admin@eqip.example", password: config.DEV_PASSWORD }, undefined, randomUUID());
  const actor = (await resolveSession(auth.token)).actor;
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const application = await db.application.create({ data: { code: randomUUID(), name: "Lifecycle", segmentId: segment.id } });
  const test = await db.testCase.create({ data: { code: randomUUID(), name: "Lifecycle regression", applicationId: application.id, ownerId: actor.userId, createdById: actor.userId, type: "ApiTest", testingType: "API", priority: "Medium", status: "Active", automationStatus: "Automated", framework: "Synthetic", coverageArea: "Contract", portfolio: "CTO", project: "Demo", tags: [], evidenceRequirements: ["Report"] } });
  const suite = await db.testSuite.create({ data: { code: randomUUID(), name: "Lifecycle suite", type: "SmokeSuite", applicationId: application.id, ownerId: actor.userId, executionFrequency: "OnDemand", environmentRequirements: [], testDataRequirements: ["type:Reference"], linkedReleaseIds: [], memberships: { create: { testId: test.id } } } });
  const release = await db.release.create({ data: { code: randomUUID(), name: "Lifecycle release", applicationId: application.id, segmentId: segment.id, ownerId: actor.userId, qeOwnerId: actor.userId, releaseDate: new Date("2026-01-01"), suites: { create: { suiteId: suite.id } } } });
  const environment = await db.environment.create({ data: { code: randomUUID(), name: "Lifecycle QA", type: "QA", segmentId: segment.id, ownerId: actor.userId, availabilityStatus: "Available", healthStatus: "Healthy", capacity: 10, dataRefreshStatus: "Current", lastRefreshDate: new Date(), applications: { create: { applicationId: application.id } } } });
  let dataset = await testdata.create(actor, { code: randomUUID(), name: "Lifecycle synthetic data", applicationId: application.id, segmentId: segment.id, environmentId: environment.id, ownerId: actor.userId, dataType: "Reference", sourceSystem: "Synthetic source", sensitivity: "Internal", synthetic: true, expirationDate: new Date(Date.now() + 86400000).toISOString(), suiteIds: [suite.id] }, randomUUID());
  dataset = await testdata.action(actor, dataset.id, "provision", { version: dataset.version }, randomUUID());
  const readiness = await environments.readiness(actor, environment.id, { version: environment.version }, randomUUID());
  expect(readiness.status).toBe("Ready");
  return { actor, application, test, suite, release, environment, dataset, readiness };
}

it("connects actual execution, readiness, deployment, lesson and feedback identities", async () => {
  const f = await context();
  const queued = await execution.create(f.actor, { applicationId: f.application.id, suiteId: f.suite.id, releaseId: f.release.id, environmentId: f.environment.id, datasetIds: [f.dataset.id], scenario: "passed" }, randomUUID());
  const job = await jobs.claim(randomUUID());
  expect(job?.id).toBe(queued.jobId);
  await execution.run(job!);
  const detail = await execution.detail(f.actor, queued.executionId);
  expect(detail.status).toBe("Passed");
  expect(detail).toMatchObject({ applicationId: f.application.id, suiteId: f.suite.id, releaseId: f.release.id, environmentId: f.environment.id });
  expect(await db.executionDataSet.findMany({ where: { executionId: detail.id } })).toEqual([expect.objectContaining({ executionId: detail.id, datasetId: f.dataset.id })]);
  expect(detail.results[0].testId).toBe(f.test.id);
  const gate = await releases.gateCreate(f.actor, { releaseId: f.release.id, name: "Test Planning Complete", rule: "planning", component: "Business", weight: 1, passThreshold: 100, warningThreshold: 80, mandatory: true, applicable: true, waiverEligible: true, provenance: "Integration baseline" }, randomUUID());
  await releases.gateCreate(f.actor, { releaseId: f.release.id, name: "Required Evidence Attached", rule: "evidence", component: "Quality", weight: 1, passThreshold: 100, warningThreshold: 80, mandatory: true, applicable: true, waiverEligible: false, provenance: "Integration baseline" }, randomUUID());
  const current = await releases.detail(f.actor, f.release.id);
  const evaluated = await releases.evaluate(f.actor, f.release.id, { version: current.version }, randomUUID());
  const beforeReport = JSON.parse(JSON.stringify(evaluated.evaluations[0].snapshot));
  expect(beforeReport.summary).toMatchObject({ overallReadinessScore: 50, businessReadinessScore: 100, technicalReadinessScore: null, qualityReadinessScore: 0, operationalReadinessScore: null, qualityGateStatus: "Fail" });
  expect(beforeReport.components).toMatchObject({
    planning: { value: 100, numerator: 1, denominator: 1, records: [f.test.id] },
    testCompletion: { value: 100, numerator: 1, denominator: 1, records: [f.test.id] },
    automation: { value: 100, numerator: 1, denominator: 1, records: [f.test.id] },
    evidence: { value: 0, numerator: 0, denominator: 1, records: [f.test.id] },
    environment: { value: 100, numerator: 1, denominator: 1, records: [f.environment.id] },
    data: { value: 100, numerator: 1, denominator: 1, records: [f.dataset.id] },
  });
  expect(beforeReport.drilldowns.suites).toEqual([expect.objectContaining({ id: f.suite.id, applicationId: f.application.id, ownerId: f.actor.userId, type: "SmokeSuite", executionFrequency: "OnDemand", environmentRequirements: [], testDataRequirements: ["type:Reference"], linkedReleaseIds: [f.release.id], version: f.suite.version })]);
  expect(beforeReport.drilldowns.environments).toEqual([expect.objectContaining({ id: f.environment.id, version: f.environment.version, healthStatus: "Healthy", readiness: expect.arrayContaining([expect.objectContaining({ id: f.readiness.id, environmentId: f.environment.id, status: "Ready" })]) })]);
  expect(beforeReport.drilldowns.environmentFindings).toEqual([expect.objectContaining({ id: f.environment.id, issues: [] })]);
  expect(beforeReport.drilldowns.data).toEqual([{ id: f.dataset.id, name: f.dataset.name, issues: [] }]);
  const attached = await execution.evidence(f.actor, { executionId: detail.id, resultId: detail.results[0].id, version: detail.version, kind: "Report", requirement: "Report", reference: "https://simulation.example/lifecycle.json", title: "Simulated lifecycle report", mediaType: "application/json", checksum: "a".repeat(64), sizeBytes: 20, releaseId: f.release.id }, randomUUID());
  expect(attached.kind).toBe("Report");
  expect(attached.resultId).toBe(detail.results[0].id);
  const evidence = await db.evidence.findMany({ where: { executionId: queued.executionId } });
  expect(evidence.some((row) => row.kind === "Report" && row.requirement === "Report")).toBe(true);
  expect(evaluated.evaluations[0].results.find((row) => row.definition && (row.definition as { rule: string }).rule === "evidence")?.value).toBe(0);
  const afterEvidence = await releases.detail(f.actor, f.release.id);
  const withEvidence = await releases.evaluate(f.actor, f.release.id, { version: afterEvidence.version }, randomUUID());
  expect(withEvidence.evaluations[0].results.find((row) => row.definition && (row.definition as { rule: string }).rule === "evidence")?.value).toBe(100);
  const afterReport = JSON.parse(JSON.stringify(withEvidence.evaluations[0].snapshot));
  expect(afterReport.summary).toMatchObject({ overallReadinessScore: 100, businessReadinessScore: 100, technicalReadinessScore: null, qualityReadinessScore: 100, operationalReadinessScore: null, qualityGateStatus: "Pass" });
  expect(afterReport.components).toEqual({ ...beforeReport.components, evidence: { ...beforeReport.components.evidence, value: 100, numerator: 1 } });
  expect(afterReport.drilldowns.environments).toEqual(beforeReport.drilldowns.environments);
  expect(afterReport.drilldowns.data).toEqual(beforeReport.drilldowns.data);
  expect(afterReport.drilldowns.results).toEqual([expect.objectContaining({ id: detail.results[0].id, testId: f.test.id, status: "PASSED", evidence: expect.arrayContaining([expect.objectContaining({ id: attached.id, kind: "Report", requirement: "Report", validated: true })]) })]);
  expect(await db.usageHistory.findMany({ where: { executionId: detail.id, datasetId: f.dataset.id } })).toEqual([expect.objectContaining({ executionId: detail.id, datasetId: f.dataset.id, actorId: f.actor.userId, datasetVersion: f.dataset.version })]);
  expect((await db.evaluation.findUniqueOrThrow({ where: { id: evaluated.evaluations[0].id } })).snapshot).toEqual(beforeReport);
  const admin = await db.user.findUniqueOrThrow({ where: { id: f.actor.userId } });
  const human = await db.user.create({ data: { name: "Quality reviewer", email: `${randomUUID()}@eqip.example`, passwordHash: admin.passwordHash, roleId: admin.roleId, status: "Active" } });
  await db.userScope.create({ data: { userId: human.id, segmentId: f.application.segmentId, roleId: admin.roleId } });
  const humanAuth = await login({ email: human.email, password: config.DEV_PASSWORD }, undefined, randomUUID());
  const reviewer = (await resolveSession(humanAuth.token)).actor;
  const waiver = await governance.create(f.actor, "waivers", { code: randomUUID(), name: "Quality exception", applicationId: f.application.id, segmentId: f.application.segmentId, releaseId: f.release.id, gateId: gate.id, gateVersion: gate.version, reviewerId: reviewer.userId, justification: "Independent compensating evidence", expiresAt: "2035-01-01T00:00:00Z" }, randomUUID());
  await governance.decide(reviewer, "waivers", waiver.id, { version: waiver.version, decision: "Approved", reason: "Compensating evidence inspected" }, randomUUID());
  const refreshed = await releases.detail(f.actor, f.release.id);
  const waived = await releases.evaluate(f.actor, f.release.id, { version: refreshed.version }, randomUUID());
  expect(waived.evaluations[0].results.find((row) => row.gateId === gate.id)?.status).toBe("Waived");
  expect((await db.waiver.findUniqueOrThrow({ where: { id: waiver.id } })).reviewerId).toBe(human.id);
  const deployment = await production.create(f.actor, "deployments", { code: randomUUID(), applicationId: f.application.id, releaseId: f.release.id, deployedAt: "2026-01-01T00:00:00Z", status: "Succeeded" }, randomUUID());
  const event = await production.create(f.actor, "events", { code: randomUUID(), deploymentId: deployment.id, kind: "Incident", summary: "Synthetic lifecycle issue", severity: "High", occurredAt: "2026-01-01T00:01:00Z", detectedAt: "2026-01-01T00:02:00Z" }, randomUUID());
  const lesson = await production.create(f.actor, "lessons", { code: randomUUID(), deploymentId: deployment.id, eventId: event.id, summary: "Coverage follow-up", rootCause: "Correlated uncovered path", correctiveAction: "Add regression", learnedAt: "2026-01-01T00:03:00Z" }, randomUUID());
  const feedback = await production.createTest(f.actor, lesson.id, { version: 1, idempotencyKey: randomUUID(), code: randomUUID(), name: "Feedback regression" }, randomUUID());
  const saved = await db.testCase.findUniqueOrThrow({ where: { id: feedback.test.id } });
  expect(saved.applicationId).toBe(f.application.id);
  expect(saved.linkedReleaseId).toBe(f.release.id);
  expect(saved.status).toBe("Draft");
  expect(await db.testVersion.count({ where: { testId: saved.id } })).toBe(1);
  await collectWorkflowEvents();
  expect(await db.notificationEvent.count({ where: { applicationId: f.application.id } })).toBeGreaterThan(0);
});

it("rejects missing upstream assets without leaving execution or feedback residue", async () => {
  const f = await context();
  const before = await db.execution.count({ where: { applicationId: f.application.id } });
  await expect(execution.create(f.actor, { applicationId: f.application.id, suiteId: randomUUID() }, randomUUID())).rejects.toMatchObject({ status: 422, code: "INVALID_REFERENCE" });
  expect(await db.execution.count({ where: { applicationId: f.application.id } })).toBe(before);
  const testCount = await db.testCase.count({ where: { applicationId: f.application.id } });
  await expect(production.createTest(f.actor, randomUUID(), { version: 1, idempotencyKey: randomUUID(), code: randomUUID(), name: "Must not persist" }, randomUUID())).rejects.toMatchObject({ status: 404 });
  expect(await db.testCase.count({ where: { applicationId: f.application.id } })).toBe(testCount);
});
