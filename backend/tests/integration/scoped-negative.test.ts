/** Reject foreign ownership across quality, capacity and grounded-analysis boundaries. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../../src/db/client";
import { config } from "../../src/config";
import { login, resolveSession, can } from "../../src/features/identity/service";
import * as execution from "../../src/features/execution/service";
import * as capacity from "../../src/features/capacity/service";
import * as agents from "../../src/features/agents/service";

it("denies a real foreign application without execution, scenario or agent residue", async () => {
  const adminAuth = await login({ email: "admin@eqip.example", password: config.DEV_PASSWORD }, undefined, randomUUID());
  const adminActor = (await resolveSession(adminAuth.token)).actor;
  const admin = await db.user.findUniqueOrThrow({ where: { id: adminActor.userId } });
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const allowed = await db.application.create({ data: { code: randomUUID(), name: "Allowed scope", segmentId: segment.id } });
  const foreign = await db.application.create({ data: { code: randomUUID(), name: "Foreign scope", segmentId: segment.id } });
  const role = await db.role.create({ data: { name: `Integration scoped mutator ${randomUUID()}`, permissions: { create: [
    { resource: "execution", permission: "View" }, { resource: "execution", permission: "Execute" },
    { resource: "capacity", permission: "View" }, { resource: "capacity", permission: "Create" },
    { resource: "agents", permission: "View" }, { resource: "agents", permission: "Execute" },
  ] } } });
  const user = await db.user.create({ data: { name: "Allowed application mutator", email: `${randomUUID()}@eqip.example`, passwordHash: admin.passwordHash, roleId: role.id, status: "Active" } });
  await db.userScope.create({ data: { userId: user.id, roleId: role.id, segmentId: segment.id, applicationId: allowed.id } });
  const auth = await login({ email: user.email, password: config.DEV_PASSWORD }, undefined, randomUUID());
  const actor = (await resolveSession(auth.token)).actor;
  for (const [resource, permission] of [["execution", "Execute"], ["capacity", "Create"], ["agents", "Execute"]]) {
    expect(can(actor, resource, permission, segment.id, allowed.id)).toBe(true);
    expect(can(actor, resource, permission, segment.id, foreign.id)).toBe(false);
  }
  expect(actor.platformAdmin).toBe(false);
  expect(actor.scopes).toHaveLength(1);
  expect(actor.scopes[0].applicationId).toBe(allowed.id);
  const test = await db.testCase.create({ data: { code: randomUUID(), name: "Foreign runnable test", applicationId: foreign.id, ownerId: admin.id, createdById: admin.id, type: "ApiTest", testingType: "API", priority: "Medium", status: "Active", automationStatus: "Automated", framework: "Synthetic", coverageArea: "Contract", portfolio: "Synthetic", project: "Synthetic", tags: [], evidenceRequirements: [] } });
  const suite = await db.testSuite.create({ data: { code: randomUUID(), name: "Foreign valid suite", type: "SmokeSuite", applicationId: foreign.id, ownerId: admin.id, executionFrequency: "OnDemand", environmentRequirements: [], testDataRequirements: [], linkedReleaseIds: [], memberships: { create: { testId: test.id } } } });
  const portfolio = await db.demandPortfolio.create({ data: { name: randomUUID(), segmentId: segment.id } });
  const sourceSquad = await db.demandTeam.create({ data: { name: randomUUID(), portfolioId: portfolio.id } });
  const targetSquad = await db.demandTeam.create({ data: { name: randomUUID(), portfolioId: portfolio.id } });
  const fields = { segmentId: segment.id, applicationId: foreign.id, portfolioId: portfolio.id, skill: "API", committedFte: "0", periodStart: "2026-01-01T00:00:00Z", periodEnd: "2026-02-01T00:00:00Z", provenance: "Valid foreign baseline" };
  const source = await capacity.create(adminActor, { ...fields, squadId: sourceSquad.id, availableFte: "2" }, randomUUID());
  const target = await capacity.create(adminActor, { ...fields, squadId: targetSquad.id, availableFte: "0" }, randomUUID());
  const agent = await agents.create(adminActor, { code: randomUUID(), name: "Foreign agent", type: "Test Case Generation Agent", purpose: "Valid foreign context", applicationId: foreign.id, confidenceThreshold: 0.75 }, randomUUID());
  const before = { executions: await db.execution.count(), results: await db.executionResult.count(), jobs: await db.job.count(), scenarios: await db.capacityScenario.count(), runs: await db.agentRun.count(), recommendations: await db.recommendation.count(), audits: await db.auditEvent.count(), notifications: await db.notificationEvent.count() };
  await expect(execution.create(actor, { applicationId: foreign.id, suiteId: suite.id }, randomUUID())).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  await expect(capacity.createScenario(actor, { name: "Foreign transfer", segmentId: segment.id, applicationId: foreign.id, reason: "Foreign scope must be rejected", transfers: [{ fromSnapshotId: source.id, toSnapshotId: target.id, fte: "1" }] }, randomUUID())).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  await expect(agents.submit(actor, { agentId: agent.id, applicationId: foreign.id, version: agent.version, capability: "Ask EQIP", prompt: "Foreign scope must remain hidden" }, randomUUID())).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  expect(await db.execution.count()).toBe(before.executions);
  expect(await db.executionResult.count()).toBe(before.results);
  expect(await db.job.count()).toBe(before.jobs);
  expect(await db.capacityScenario.count()).toBe(before.scenarios);
  expect(await db.agentRun.count()).toBe(before.runs);
  expect(await db.recommendation.count()).toBe(before.recommendations);
  expect(await db.auditEvent.count()).toBe(before.audits);
  expect(await db.notificationEvent.count()).toBe(before.notifications);
  expect(await db.capacitySnapshot.findUniqueOrThrow({ where: { id: source.id }, include: { assignments: true } })).toEqual(source);
  expect(await db.capacitySnapshot.findUniqueOrThrow({ where: { id: target.id }, include: { assignments: true } })).toEqual(target);
});
