/** Trace grounded graph context through persisted simulated analysis and review. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../../src/db/client";
import { config } from "../../src/config";
import { login, resolveSession, can } from "../../src/features/identity/service";
import * as graph from "../../src/features/graph/service";
import * as agents from "../../src/features/agents/service";

it("keeps graph-grounded analysis unmutated until a distinct human accepts an audited draft", async () => {
  const auth = await login({ email: "admin@eqip.example", password: config.DEV_PASSWORD }, undefined, randomUUID());
  const actor = (await resolveSession(auth.token)).actor;
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const application = await db.application.create({ data: { code: randomUUID(), name: "Grounded context", segmentId: segment.id } });
  const applicationId = application.id;
  const requirement = await db.requirement.create({ data: { code: randomUUID(), name: "Grounding requirement", applicationId, ownerId: actor.userId, portfolio: "Synthetic", project: "Synthetic", squad: "Synthetic", sprint: "Synthetic", pi: 1, status: "New", description: "", acceptanceCriteria: "Recorded input" } });
  const agent = await agents.create(actor, { code: randomUUID(), name: "Test Case Generation Agent", type: "Test Case Generation Agent", purpose: "Review visible context", applicationId, confidenceThreshold: 0.75 }, randomUUID());
  const context = await db.$transaction((tx) => graph.grounding(tx, actor, applicationId, "Summarize visible quality context"), { timeout: 60000 });
  expect(context.available).toBe(true);
  expect(context.nodes.some((node) => node.applicationId === applicationId)).toBe(true);
  const before = await db.testCase.count({ where: { applicationId } });
  const queued = await agents.submit(actor, { agentId: agent.id, applicationId, capability: "Ask EQIP", prompt: "Summarize visible quality context", version: agent.version }, randomUUID());
  await agents.tick(randomUUID());
  const run = await agents.runDetail(actor, queued.runId);
  expect(run.status).toBe("Completed");
  expect(run).toMatchObject({ applicationId, agentId: agent.id, policyCompliant: true });
  expect(run.critics).toContainEqual(expect.objectContaining({ kind: "HumanReview", blocking: false, runId: run.id }));
  expect(run.critics.every((finding) => !finding.blocking)).toBe(true);
  expect(run.criticRun).toMatchObject({ runId: run.id, policyVersion: agent.policyVersion });
  expect(run.output).toMatchObject({ graphContext: { available: true, label: "SIMULATED", nodes: expect.arrayContaining([expect.objectContaining({ applicationId })]) } });
  expect(run.recommendation?.proposal).toMatchObject({ action: "CreateDraftTest", requirementId: requirement.id, requirementVersion: requirement.version });
  expect(await db.auditEvent.findMany({ where: { entityId: run.id, action: "AgentRunQueued" } })).toEqual([expect.objectContaining({ entityId: run.id, action: "AgentRunQueued", actorId: actor.userId })]);
  expect(await db.auditEvent.findMany({ where: { entityId: run.recommendation!.id, requestId: run.id, action: "AgentRunCompleted" } })).toEqual([expect.objectContaining({ entityId: run.recommendation!.id, requestId: run.id, action: "AgentRunCompleted", actorId: actor.userId })]);
  expect(await db.testCase.count({ where: { applicationId } })).toBe(before);
  const admin = await db.user.findUniqueOrThrow({ where: { id: actor.userId } });
  const human = await db.user.create({ data: { name: "Independent reviewer", email: `${randomUUID()}@eqip.example`, passwordHash: admin.passwordHash, roleId: admin.roleId, status: "Active" } });
  await db.userScope.create({ data: { userId: human.id, roleId: admin.roleId, segmentId: segment.id } });
  const reviewerAuth = await login({ email: human.email, password: config.DEV_PASSWORD }, undefined, randomUUID());
  const reviewer = (await resolveSession(reviewerAuth.token)).actor;
  await agents.review(reviewer, run.recommendation!.id, { version: run.recommendation!.version, decision: "Accepted", reason: "Accept validated draft proposal" }, randomUUID());
  const accepted = await db.recommendation.findUniqueOrThrow({ where: { id: run.recommendation!.id } });
  expect(accepted.status).toBe("Accepted");
  expect(accepted.appliedEntityId).not.toBeNull();
  const draft = await db.testCase.findUniqueOrThrow({ where: { id: accepted.appliedEntityId! } });
  expect(draft.applicationId).toBe(applicationId);
  expect(draft.status).toBe("Draft");
  expect(draft).toMatchObject({ version: 1, linkedRequirementId: requirement.id, createdById: reviewer.userId, ownerId: reviewer.userId });
  expect(accepted).toMatchObject({ runId: run.id, reviewerId: reviewer.userId, version: run.recommendation!.version + 1 });
  expect(await db.testVersion.findMany({ where: { testId: draft.id } })).toEqual([expect.objectContaining({ version: 1, actorId: reviewer.userId, action: "AgentProposalAccepted", snapshot: expect.objectContaining({ id: draft.id, applicationId, status: "Draft", linkedRequirementId: requirement.id }) })]);
  expect(await db.auditEvent.findMany({ where: { entityId: accepted.id, action: "AgentRecommendationAccepted" } })).toEqual([expect.objectContaining({ actorId: reviewer.userId })]);
  expect(await db.testCase.count({ where: { applicationId } })).toBe(before + 1);

  // A separate reviewed branch retains agent approval/create grants but loses an original source View.
  const secondRequirement = await db.requirement.create({ data: { code: randomUUID(), name: "Revoked branch requirement", applicationId, ownerId: actor.userId, portfolio: "Synthetic", project: "Synthetic", squad: "Synthetic", sprint: "Synthetic", pi: 1, status: "New", description: "", acceptanceCriteria: "Recorded input" } });
  const queuedSecond = await agents.submit(actor, { agentId: agent.id, applicationId, capability: "Ask EQIP", prompt: "Summarize visible quality context", version: agent.version }, randomUUID());
  await agents.tick(randomUUID());
  const second = await agents.runDetail(actor, queuedSecond.runId);
  expect(second.status).toBe("Completed");
  expect(second.recommendation?.proposal).toMatchObject({ action: "CreateDraftTest", requirementId: secondRequirement.id });
  const reviewRole = await db.role.create({ data: { name: `Scoped review ${randomUUID()}`, permissions: { create: [
    { resource: "agents", permission: "View" }, { resource: "agents", permission: "Approve" },
    { resource: "repository", permission: "Create" },
    ...["repository", "execution", "releases", "production", "testdata"].map((resource) => ({ resource, permission: "View" })),
  ] } } });
  const limited = await db.user.create({ data: { name: "Source reviewer", email: `${randomUUID()}@eqip.example`, passwordHash: admin.passwordHash, roleId: reviewRole.id, status: "Active" } });
  await db.userScope.create({ data: { userId: limited.id, roleId: reviewRole.id, segmentId: segment.id, applicationId } });
  const limitedAuth = await login({ email: limited.email, password: config.DEV_PASSWORD }, undefined, randomUUID());
  const originalReviewer = (await resolveSession(limitedAuth.token)).actor;
  expect(can(originalReviewer, "production", "View", segment.id, applicationId)).toBe(true);
  await db.rolePermission.delete({ where: { roleId_resource_permission: { roleId: reviewRole.id, resource: "production", permission: "View" } } });
  const revokedReviewer = (await resolveSession(limitedAuth.token)).actor;
  expect(can(revokedReviewer, "production", "View", segment.id, applicationId)).toBe(false);
  expect(can(revokedReviewer, "agents", "Approve", segment.id, applicationId)).toBe(true);
  expect(can(revokedReviewer, "repository", "Create", segment.id, applicationId)).toBe(true);
  const unchangedRecommendation = await db.recommendation.findUniqueOrThrow({ where: { id: second.recommendation!.id } });
  const unchangedRun = await db.agentRun.findUniqueOrThrow({ where: { id: second.id } });
  const unchangedTests = await db.testCase.findMany({ where: { applicationId }, orderBy: { id: "asc" } });
  const unchangedHistory = await db.testVersion.findMany({ where: { test: { applicationId } }, orderBy: { id: "asc" } });
  const unchangedAudits = await db.auditEvent.count();
  const unchangedNotifications = await db.notificationEvent.count();
  await expect(agents.review(originalReviewer, second.recommendation!.id, { version: second.recommendation!.version, decision: "Accepted", reason: "Must recheck revoked original source" }, randomUUID())).rejects.toMatchObject({ status: 403, code: "SOURCE_FORBIDDEN" });
  expect(await db.recommendation.findUniqueOrThrow({ where: { id: second.recommendation!.id } })).toEqual(unchangedRecommendation);
  expect(await db.agentRun.findUniqueOrThrow({ where: { id: second.id } })).toEqual(unchangedRun);
  expect(await db.testCase.findMany({ where: { applicationId }, orderBy: { id: "asc" } })).toEqual(unchangedTests);
  expect(await db.testVersion.findMany({ where: { test: { applicationId } }, orderBy: { id: "asc" } })).toEqual(unchangedHistory);
  expect(await db.auditEvent.count()).toBe(unchangedAudits);
  expect(await db.notificationEvent.count()).toBe(unchangedNotifications);
});

it("rejects invalid grounded run context before durable submission", async () => {
  const auth = await login({ email: "admin@eqip.example", password: config.DEV_PASSWORD }, undefined, randomUUID());
  const actor = (await resolveSession(auth.token)).actor;
  const before = await db.agentRun.count();
  await expect(agents.submit(actor, { agentId: randomUUID(), applicationId: randomUUID(), capability: "Ask EQIP", prompt: "Visible scope only", version: 1 }, randomUUID())).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
  expect(await db.agentRun.count()).toBe(before);
});
