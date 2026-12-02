/** Verify durable runner branches using real PostgreSQL claims and rereads. */
import { it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { login, resolveSession } from "../src/features/identity/service";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import * as service from "../src/features/execution/service";
import * as jobs from "../src/platform/jobs";
import * as scheduling from "../src/features/scheduling/service";
/** Retire only retained schedule fixtures; never suppress unrelated application schedules. */
async function retireFixtureSchedules() {
  await db.schedule.updateMany({
    where: {
      application: { name: { in: ["Scheduling test", "Execution test"] } },
    },
    data: { status: "Disabled", nextRun: null },
  });
}
beforeEach(retireFixtureSchedules);
afterEach(retireFixtureSchedules);
/** Create independent runnable suite and current authenticated actor. */
export async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    "fixture",
  );
  const { actor } = await resolveSession(auth.token);
  const app = await db.application.create({
    data: {
      name: "Execution test",
      code: randomUUID(),
      segmentId: insuranceId,
    },
  });
  const test = await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Contract",
      applicationId: app.id,
      ownerId: actor.userId,
      createdById: actor.userId,
      type: "ApiTest",
      testingType: "API",
      priority: "Medium",
      status: "Active",
      automationStatus: "Automated",
      framework: "Synthetic",
      coverageArea: "Contract",
      portfolio: "CTO",
      project: "Demo",
      tags: [],
      evidenceRequirements: ["Report"],
    },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Runnable",
      type: "SmokeSuite",
      applicationId: app.id,
      ownerId: actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
      memberships: { create: { testId: test.id } },
    },
  });
  return {
    actor,
    app,
    test,
    suite,
    input: { suiteId: suite.id, applicationId: app.id },
    token: auth.token,
  };
}
it.each(["passed", "failed", "blocked", "flaky"])(
  "persists deterministic %s outcome and result snapshots",
  async (scenario) => {
    const f = await fixture();
    const queued = await service.create(
      f.actor,
      { ...f.input, scenario },
      "run",
    );
    const job = await jobs.claim(randomUUID());
    expect(job?.id).toBe(queued.jobId);
    await service.run(job!);
    const detail = await service.detail(f.actor, queued.executionId);
    expect(detail.status).toBe(
      scenario === "passed"
        ? "Passed"
        : scenario === "blocked"
          ? "Blocked"
          : "Failed",
    );
    expect(detail.job?.status).toBe("Completed");
    expect(detail.results[0].testVersion).toBe(f.test.version);
    expect(detail.startTime).not.toBeNull();
    expect(detail.endTime).not.toBeNull();
    expect(detail.evidence).toHaveLength(1);
    expect(detail.results[0].flaky).toBe(scenario === "flaky");
  },
);
it("retries a transient failure then completes without duplicate result/evidence", async () => {
  const f = await fixture();
  const q = await service.create(
    f.actor,
    { ...f.input, scenario: "retryOnce" },
    "retry",
  );
  await service.run((await jobs.claim("worker"))!);
  expect(
    (await db.job.findUniqueOrThrow({ where: { id: q.jobId } })).status,
  ).toBe("Queued");
  await db.job.update({
    where: { id: q.jobId },
    data: { availableAt: new Date(0) },
  });
  await service.run((await jobs.claim("worker"))!);
  const d = await service.detail(f.actor, q.executionId);
  expect(d.job?.attempts).toBe(2);
  expect(d.status).toBe("Passed");
  expect(d.results).toHaveLength(1);
  expect(d.evidence).toHaveLength(1);
});
it("records terminal failure and audit after bounded retries", async () => {
  const f = await fixture();
  const q = await service.create(
    f.actor,
    { ...f.input, scenario: "runnerFailure" },
    "failure",
  );
  for (let i = 0; i < 3; i++) {
    await db.job.update({
      where: { id: q.jobId },
      data: { availableAt: new Date(0) },
    });
    await service.run((await jobs.claim("worker"))!);
  }
  const d = await service.detail(f.actor, q.executionId);
  expect(d.status).toBe("Failed");
  expect(d.job?.status).toBe("Failed");
  expect(d.failureReason).toBe("Simulated runner failure");
  expect(
    await db.auditEvent.count({
      where: { entityId: q.executionId, action: "JobFailed" },
    }),
  ).toBe(1);
});
it("does not double-claim; fences stale leases and persists heartbeat", async () => {
  const f = await fixture();
  await service.create(f.actor, f.input, "claim");
  const a = await jobs.claim("first");
  expect(await jobs.claim("second")).toBeNull();
  await db.job.update({
    where: { id: a!.id },
    data: { leaseUntil: new Date(0) },
  });
  const b = await jobs.claim("second");
  await expect(jobs.fail(a!, "stale")).rejects.toMatchObject({
    code: "LEASE_LOST",
  });
  await service.run(b!);
  await jobs.heartbeat("second", "Stopped");
  expect(
    (await db.workerHeartbeat.findUniqueOrThrow({ where: { id: "second" } }))
      .status,
  ).toBe("Stopped");
});
it("revalidates actor status rather than trusting queued permissions", async () => {
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "scope");
  await db.user.update({
    where: { id: f.actor.userId },
    data: { status: "Disabled" },
  });
  await service.run((await jobs.claim("worker"))!);
  const job = await db.job.findUniqueOrThrow({ where: { id: q.jobId } });
  expect(job.status).toBe("Failed");
  expect(job.attempts).toBe(1);
  await db.user.update({
    where: { id: f.actor.userId },
    data: { status: "Active" },
  });
});
it("enforces rerun version and state, evidence requirement/version and analysis progression", async () => {
  const f = await fixture();
  const q = await service.create(
    f.actor,
    { ...f.input, scenario: "failed" },
    "triage",
  );
  await expect(
    service.rerun(f.actor, q.executionId, { version: 1 }, "early"),
  ).rejects.toMatchObject({ status: 409 });
  await service.run((await jobs.claim("worker"))!);
  let d = await service.detail(f.actor, q.executionId);
  const result = d.results[0];
  await service.analysis(
    f.actor,
    d.id,
    result.id,
    {
      version: result.version,
      analysis: "In Progress",
      analysisNotes: "Investigating",
    },
    "analysis",
  );
  await expect(
    service.analysis(
      f.actor,
      d.id,
      result.id,
      {
        version: result.version,
        analysis: "Root-caused",
        analysisNotes: "Fixture",
      },
      "stale",
    ),
  ).rejects.toMatchObject({ status: 409 });
  await service.analysis(
    f.actor,
    d.id,
    result.id,
    {
      version: result.version + 1,
      analysis: "Root-caused",
      analysisNotes: "Fixture",
    },
    "analysis",
  );
  const evidence = {
    executionId: d.id,
    resultId: result.id,
    version: d.version,
    kind: "Report",
    requirement: "Report",
    reference: "https://simulation.example/artifacts/report.pdf",
    title: "Contract report",
    mediaType: "application/pdf",
    checksum: "a".repeat(64),
    sizeBytes: 100,
  };
  await service.evidence(f.actor, evidence, "evidence");
  await expect(
    service.evidence(
      f.actor,
      {
        ...evidence,
        reference: "https://simulation.example/artifacts/other.pdf",
      },
      "stale",
    ),
  ).rejects.toMatchObject({ status: 409 });
  d = await service.detail(f.actor, d.id);
  expect(d.evidenceCompletion.percentage).toBe(100);
  const rerun = await service.rerun(
    f.actor,
    d.id,
    { version: d.version, scenario: "passed" },
    "rerun",
  );
  expect(
    (await db.execution.findUniqueOrThrow({ where: { id: rerun.executionId } }))
      .rerunOfId,
  ).toBe(d.id);
  await service.run((await jobs.claim("worker"))!);
  const metrics = await service.summary(f.actor, { applicationId: f.app.id });
  expect(metrics.total).toBe(2);
  expect(metrics.passRate).toBe(50);
  expect(metrics.rerunCount).toBe(1);
});

it("revoked execution grant fails closed at worker time and seed restores only missing defaults", async () => {
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "revoked");
  const role = await db.user.findUniqueOrThrow({
    where: { id: f.actor.userId },
  });
  await db.rolePermission.delete({
    where: {
      roleId_resource_permission: {
        roleId: role.roleId,
        resource: "execution",
        permission: "Execute",
      },
    },
  });
  try {
    await service.run((await jobs.claim("revoked"))!);
    expect(
      (await db.job.findUniqueOrThrow({ where: { id: q.jobId } })).status,
    ).toBe("Failed");
  } finally {
    await db.rolePermission.create({
      data: {
        roleId: role.roleId,
        resource: "execution",
        permission: "Execute",
      },
    });
  }
});
it("expired final lease fails durably and exposes no result success", async () => {
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "expired");
  await db.job.update({
    where: { id: q.jobId },
    data: {
      status: "Running",
      attempts: 3,
      leaseUntil: new Date(0),
      workerId: "dead",
    },
  });
  expect(await jobs.claim("recovery")).toBeNull();
  expect(
    (await db.job.findUniqueOrThrow({ where: { id: q.jobId } })).status,
  ).toBe("Failed");
  expect((await service.detail(f.actor, q.executionId)).results[0].status).toBe(
    "NOT_EXECUTED",
  );
});
it("functional worker tick persists heartbeat, processes queued work and reports idle", async () => {
  const { tick } = await import("../src/worker");
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "tick");
  expect(await tick("tick-worker")).toBe(true);
  expect(
    (await db.job.findUniqueOrThrow({ where: { id: q.jobId } })).status,
  ).toBe("Completed");
  expect(await tick("tick-worker")).toBe(false);
  expect(
    (
      await db.workerHeartbeat.findUniqueOrThrow({
        where: { id: "tick-worker" },
      })
    ).status,
  ).toBe("Running");
});

it("worker tick queues a due schedule alongside a job and reports idle only after persisted queue drains", async () => {
  const { tick } = await import("../src/worker");
  const f = await fixture();
  const schedule = await scheduling.create(
    f.actor,
    {
      ...f.input,
      name: "One-shot tick fixture",
      ownerId: f.actor.userId,
      environment: "Synthetic QA",
      frequency: "Once",
      timezone: "UTC",
      startTime: new Date(Date.now() + 60000).toISOString(),
    },
    "tick-schedule",
  );
  const due = new Date(Date.now() - 1000);
  await db.schedule.update({
    where: { id: schedule.id },
    data: { startTime: due, nextRun: due },
  });
  const manual = await service.create(f.actor, f.input, "tick-manual");
  const worker = randomUUID();
  expect(await tick(worker)).toBe(true);
  expect(
    (await db.job.findUniqueOrThrow({ where: { id: manual.jobId } })).status,
  ).toBe("Completed");
  const stored = await db.schedule.findUniqueOrThrow({
    where: { id: schedule.id },
    include: { executions: { include: { job: true, results: true } } },
  });
  expect(stored).toMatchObject({ lastRun: due, nextRun: null, version: 2 });
  expect(stored.executions).toHaveLength(1);
  expect(stored.executions[0]).toMatchObject({
    scheduledFor: due,
    status: "Queued",
    job: { status: "Queued" },
  });
  expect(await tick(worker)).toBe(true);
  const completed = await db.execution.findUniqueOrThrow({
    where: { id: stored.executions[0].id },
    include: { job: true, results: true },
  });
  expect(completed).toMatchObject({
    status: "Passed",
    job: { status: "Completed" },
  });
  expect(completed.results[0].status).toBe("PASSED");
  expect(
    await db.job.count({ where: { status: { in: ["Queued", "Running"] } } }),
  ).toBe(0);
  expect(await tick(worker)).toBe(false);
  expect(await db.execution.count({ where: { scheduleId: schedule.id } })).toBe(
    1,
  );
  expect(
    (await db.schedule.findUniqueOrThrow({ where: { id: schedule.id } }))
      .nextRun,
  ).toBeNull();
});

it("concurrent claims yield exactly one owner and no duplicate completion", async () => {
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "race");
  const claims = await Promise.all([
    jobs.claim("race-a"),
    jobs.claim("race-b"),
  ]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  const job = claims.find(Boolean)!;
  await service.run(job);
  await service.run(job);
  expect((await service.detail(f.actor, q.executionId)).evidence).toHaveLength(
    1,
  );
  expect(
    await db.auditEvent.count({
      where: { entityId: q.executionId, action: "ExecutionCompleted" },
    }),
  ).toBe(1);
});
it("scope revocation independently fails queued non-admin actor with grants intact", async () => {
  const f = await fixture();
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Quality Engineer" },
  });
  const admin = await db.user.findUniqueOrThrow({
    where: { id: f.actor.userId },
  });
  const user = await db.user.create({
    data: {
      email: `${randomUUID()}@eqip.example`,
      name: "Scoped runner",
      passwordHash: admin.passwordHash,
      roleId: role.id,
      status: "Active",
      scopes: {
        create: {
          roleId: role.id,
          segmentId: f.app.segmentId,
          applicationId: f.app.id,
        },
      },
    },
  });
  const auth = await login(
    { email: user.email, password: config.DEV_PASSWORD },
    undefined,
    "scoped",
  );
  const { actor } = await resolveSession(auth.token);
  const q = await service.create(actor, f.input, "revoke-scope");
  await db.userScope.deleteMany({ where: { userId: user.id } });
  expect(
    await db.rolePermission.count({
      where: { roleId: role.id, resource: "execution", permission: "Execute" },
    }),
  ).toBe(1);
  await service.run((await jobs.claim("scope-worker"))!);
  expect(
    (await db.job.findUniqueOrThrow({ where: { id: q.jobId } })).status,
  ).toBe("Failed");
  expect(
    (
      await db.executionResult.findFirstOrThrow({
        where: { executionId: q.executionId },
      })
    ).status,
  ).toBe("NOT_EXECUTED");
});
it("database rejects nonexistent and cross-app defects, tests and result scope", async () => {
  const f = await fixture();
  const other = await fixture();
  const q = await service.create(f.actor, f.input, "integrity");
  const result = await db.executionResult.findFirstOrThrow({
    where: { executionId: q.executionId },
  });
  for (const data of [
    { defectId: randomUUID() },
    { testId: other.test.id },
    { applicationId: other.app.id },
  ])
    await expect(
      db.executionResult.update({ where: { id: result.id }, data }),
    ).rejects.toMatchObject({ code: "P2003" });
  const defect = await db.defect.create({
    data: {
      code: randomUUID(),
      name: "Other defect",
      description: "Synthetic",
      applicationId: other.app.id,
      ownerId: f.actor.userId,
      portfolio: "CTO",
      project: "Demo",
      squad: "Synthetic squad",
      sprint: "Sprint 1",
      pi: 1,
      status: "Open",
      severity: "Medium",
      resolution: "",
    },
  });
  await expect(
    db.executionResult.update({
      where: { id: result.id },
      data: { defectId: defect.id },
    }),
  ).rejects.toMatchObject({ code: "P2003" });
  await db.defect.update({
    where: { id: defect.id },
    data: { applicationId: f.app.id },
  });
  await db.executionResult.update({
    where: { id: result.id },
    data: { defectId: defect.id },
  });
  await expect(
    db.defect.delete({ where: { id: defect.id } }),
  ).rejects.toMatchObject({ code: "P2003" });
});
it("duplicate evidence and concurrent evidence versions commit only one artifact and audit", async () => {
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "evidence-race");
  await service.run((await jobs.claim("evidence"))!);
  let d = await service.detail(f.actor, q.executionId);
  const input = {
    executionId: d.id,
    version: d.version,
    kind: "Report",
    reference: "https://simulation.example/race.pdf",
    title: "SIMULATED reference",
    mediaType: "application/pdf",
    checksum: "a".repeat(64),
    sizeBytes: 10,
  };
  const outcomes = await Promise.allSettled([
    service.evidence(f.actor, input, "race1"),
    service.evidence(f.actor, input, "race2"),
  ]);
  expect(outcomes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  d = await service.detail(f.actor, d.id);
  await expect(
    service.evidence(f.actor, { ...input, version: d.version }, "duplicate"),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await db.evidence.count({
      where: { executionId: d.id, reference: input.reference },
    }),
  ).toBe(1);
  expect(d.version).toBe(input.version + 1);
});
it("analysis version race commits one progression and rejects every invalid state edge", async () => {
  const f = await fixture();
  const q = await service.create(
    f.actor,
    { ...f.input, scenario: "failed" },
    "analysis-race",
  );
  await service.run((await jobs.claim("analysis"))!);
  const d = await service.detail(f.actor, q.executionId);
  const result = d.results[0];
  const input = {
    version: result.version,
    analysis: "In Progress",
    analysisNotes: "Investigate",
  };
  const outcomes = await Promise.allSettled([
    service.analysis(f.actor, d.id, result.id, input, "a"),
    service.analysis(f.actor, d.id, result.id, input, "b"),
  ]);
  expect(outcomes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  for (const current of ["Not Started", "In Progress", "Root-caused"])
    for (const target of ["Not Started", "In Progress", "Root-caused"]) {
      if (
        (current === "Not Started" && target === "In Progress") ||
        (current === "In Progress" && target === "Root-caused")
      )
        continue;
      const r = await db.executionResult.update({
        where: { id: result.id },
        data: { analysis: current },
      });
      await expect(
        service.analysis(
          f.actor,
          d.id,
          r.id,
          { version: r.version, analysis: target, analysisNotes: "Notes" },
          "invalid",
        ),
      ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    }
  for (const status of ["PASSED", "NOT_EXECUTED"]) {
    const r = await db.executionResult.update({
      where: { id: result.id },
      data: { status, analysis: "Not Started" },
    });
    await expect(
      service.analysis(
        f.actor,
        d.id,
        r.id,
        { version: r.version, analysis: "In Progress", analysisNotes: "Notes" },
        "invalid-result",
      ),
    ).rejects.toMatchObject({ status: 409 });
  }
  const r = await db.executionResult.update({
    where: { id: result.id },
    data: { status: "ERROR", analysis: "In Progress" },
  });
  await expect(
    service.analysis(
      f.actor,
      d.id,
      r.id,
      { version: r.version, analysis: "Root-caused", analysisNotes: " " },
      "empty",
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.analysis(
      f.actor,
      d.id,
      r.id,
      {
        version: r.version,
        analysis: "Root-caused",
        analysisNotes: "Notes",
        defectId: randomUUID(),
      },
      "missing-defect",
    ),
  ).rejects.toMatchObject({ status: 422 });
});
it("seven UTC day metrics compare equivalent prior windows and preserve missing denominators", async () => {
  const f = await fixture();
  for (const [date, scenario] of [
    ["2026-01-02T12:00:00Z", "failed"],
    ["2026-01-09T12:00:00Z", "passed"],
  ]) {
    const q = await service.create(f.actor, { ...f.input, scenario }, "window");
    await service.run((await jobs.claim("trend"))!);
    await db.execution.update({
      where: { id: q.executionId },
      data: { createdAt: new Date(date) },
    });
  }
  const h = await service.summary(f.actor, {
    applicationId: f.app.id,
    startDate: "2026-01-08T00:00:00Z",
    endDate: "2026-01-14T23:59:59Z",
  });
  expect(h.total).toBe(1);
  expect(h.daily).toHaveLength(7);
  expect(h.trends.passRate).toMatchObject({
    current: 100,
    prior: 0,
    delta: 100,
  });
  expect(h.daily[0].passRate).toBeNull();
});

it("synthetic execution seed is ownership-gated, idempotent and preserves edited builds", async () => {
  const {
    seedExecution,
    seedRepository,
    syntheticAssetApps,
    syntheticAppMarker,
  } = await import("../prisma/seed");
  const reserved = syntheticAssetApps[0];
  const rollback = new Error("Rollback isolated seed fixture");
  await expect(
    db.$transaction(async (tx) => {
      const prior = await tx.execution.count({where:{applicationId:reserved.id}});
      const existing = await tx.application.findUnique({where:{id:reserved.id}});
      await seedExecution(tx);
      if (!existing) expect(await tx.execution.count({where:{applicationId:reserved.id}})).toBe(prior);
      await tx.application.upsert({
        where:{id:reserved.id},update:{},
        create: {...reserved,segmentId:insuranceId,description:syntheticAppMarker},
      });
      await seedRepository(tx);
      await seedExecution(tx);
      const builds = await tx.execution.findMany({
        where: { applicationId: reserved.id },
        include: { results: true, evidence: true, job: true },
      });
      expect(builds).toHaveLength(14);
      expect(
        builds.every(
          (b) =>
            b.simulated &&
            b.results.length === 1 &&
            b.results[0].applicationId === reserved.id &&
            !b.job &&
            b.evidence.length === 0,
        ),
      ).toBe(true);
      await tx.execution.update({
        where: { id: builds[0].id },
        data: { description: "User retained edit" },
      });
      await seedExecution(tx);
      expect(
        await tx.execution.count({ where: { applicationId: reserved.id } }),
      ).toBe(14);
      expect(
        (await tx.execution.findUniqueOrThrow({ where: { id: builds[0].id } }))
          .description,
      ).toBe("User retained edit");
      await tx.application.update({
        where: { id: reserved.id },
        data: { description: "User owned now" },
      });
      await seedExecution(tx);
      expect(
        await tx.execution.count({ where: { applicationId: reserved.id } }),
      ).toBe(14);
      throw rollback;
    }),
  ).rejects.toBe(rollback);
});

it("named repository mutations roll back snapshots and audits and preserve raw errors", async () => {
  const r = await import("../src/features/execution/repository");
  const f = await fixture();
  const rollback = new Error("Abort snapshot transaction");
  let id = "";
  await expect(
    r.transaction(async (tx) => {
      const row = await r.insertExecution(tx, {
        ...f.input,
        actorId: f.actor.userId,
        segmentId: f.app.segmentId,
        scenario: "passed",
        triggerType: "Manual",
        browser: "Chromium",
        testingType: "API",
        businessUnit: "",
        vp: "",
        squad: "",
        buildNumber: "1",
        commitId: "",
        description: "",
      });
      id = row.id;
      await r.snapshotResults(tx, row.id, [f.test]);
      await tx.auditEvent.create({
        data: {
          action: "RollbackProof",
          requestId: "rollback",
          actorId: f.actor.userId,
          entityId: row.id,
        },
      });
      throw rollback;
    }),
  ).rejects.toBe(rollback);
  expect(await db.execution.count({ where: { id } })).toBe(0);
  expect(await db.executionResult.count({ where: { executionId: id } })).toBe(
    0,
  );
  expect(await db.auditEvent.count({ where: { entityId: id } })).toBe(0);
  await expect(
    r.transaction((tx) => r.advanceExecutionVersion(tx, randomUUID(), 1)),
  ).rejects.toMatchObject({ status: 409, code: "CONFLICT" });
});
it("named scoped reads fail closed and personal favorites are idempotent and isolated", async () => {
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "favorite");
  await service.favorite(f.actor, q.executionId, { favorite: true }, "fav1");
  await service.favorite(f.actor, q.executionId, { favorite: true }, "fav2");
  expect(
    await db.executionFavorite.count({ where: { executionId: q.executionId } }),
  ).toBe(1);
  expect((await service.detail(f.actor, q.executionId)).favorite).toBe(true);
  const hidden = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [],
  };
  expect(await service.list(hidden, {})).toMatchObject({ items: [], total: 0 });
  const deniedScopes = {
    ...hidden,
    scopes: f.actor.scopes.map((scope) => ({ ...scope, permissions: [] })),
  };
  expect(await service.list(deniedScopes, {})).toMatchObject({
    items: [],
    total: 0,
  });
  const h = await service.summary(hidden, {});
  expect(h.total).toBe(0);
  expect(h.repository.total).toBe(0);
  expect(h.passRate).toBeNull();
  expect(h.log).toEqual([]);
  await expect(service.detail(hidden, q.executionId)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    service.favorite(hidden, q.executionId, { favorite: false }, "hidden"),
  ).rejects.toMatchObject({ status: 404 });
  await service.favorite(f.actor, q.executionId, { favorite: false }, "remove");
  await service.favorite(
    f.actor,
    q.executionId,
    { favorite: false },
    "remove-again",
  );
  expect((await service.detail(f.actor, q.executionId)).favorite).toBe(false);
});
it("rejects invalid runnable references without partial execution or job writes", async () => {
  const f = await fixture();
  const before = await db.execution.count({
    where: { applicationId: f.app.id },
  });
  await expect(
    service.create(f.actor, { ...f.input, suiteId: randomUUID() }, "missing"),
  ).rejects.toMatchObject({ status: 422 });
  await db.testCase.update({
    where: { id: f.test.id },
    data: { status: "Retired" },
  });
  await expect(
    service.create(f.actor, f.input, "retired"),
  ).rejects.toMatchObject({ code: "NOT_RUNNABLE" });
  await db.suiteMembership.deleteMany({ where: { suiteId: f.suite.id } });
  await expect(service.create(f.actor, f.input, "empty")).rejects.toMatchObject(
    { code: "NOT_RUNNABLE" },
  );
  expect(await db.execution.count({ where: { applicationId: f.app.id } })).toBe(
    before,
  );
});

/** Create a real healthy mapped resource for execution-time validation. */
async function resource(f: Awaited<ReturnType<typeof fixture>>) {
  const env = await import("../src/features/environments/service");
  const row = await env.create(f.actor, { code: randomUUID(), name: "Runner QA", type: "QA", segmentId: f.app.segmentId, ownerId: f.actor.userId, applicationIds: [f.app.id], availabilityStatus: "Available", healthStatus: "Healthy", activeUsers: 0, capacity: 5, lastRefreshDate: new Date(Date.now()-1000).toISOString(), dataRefreshStatus: "Current" }, "runner-resource");
  await db.dataSet.create({data:{code:randomUUID(),name:"Simulated reference",applicationId:f.app.id,segmentId:f.app.segmentId,environmentId:row.id,ownerId:f.actor.userId,dataType:"Reference",sourceSystem:"Synthetic",sensitivity:"Internal",synthetic:true,refreshDate:new Date(Date.now()-1000),expirationDate:new Date(Date.now()+86400000),provisioningStatus:"Available",recordCount:10,outcomeDigest:"SIMULATED metadata"}});
  return row;
}
it("queued linked environment degradation fails before start without fabricated success", async () => {
  const f = await fixture(), env = await resource(f);
  const q = await service.create(f.actor, { ...f.input, environmentId: env.id }, "queue-resource");
  await db.environment.update({ where: { id: env.id }, data: { healthStatus: "Degraded" } });
  await service.run((await jobs.claim("degraded"))!);
  const row = await service.detail(f.actor, q.executionId);
  expect(row.job?.status).toBe("Failed");
  expect(row.startTime).toBeNull();
  expect(row.results[0].status).toBe("NOT_EXECUTED");
  expect(row.evidence).toHaveLength(0);
});
it("optional environment succeeds without reservation and optional reservation enforces owner/time scope", async () => {
  const f = await fixture(), env = await resource(f);
  const q = await service.create(f.actor, { ...f.input, environmentId: env.id }, "optional-reservation");
  await service.run((await jobs.claim("optional"))!);
  expect((await service.detail(f.actor, q.executionId)).status).toBe("Passed");
  const reservation = await db.reservation.create({ data: { environmentId: env.id, applicationId: f.app.id, ownerId: f.actor.userId, users: 1, startTime: new Date(Date.now()+3600000), endTime: new Date(Date.now()+7200000), purpose: "Future" } });
  const future = await service.create(f.actor, { ...f.input, environmentId: env.id, reservationId: reservation.id }, "future-reservation");
  await service.run((await jobs.claim("future"))!);
  expect((await service.detail(f.actor, future.executionId)).job?.status).toBe("Failed");
  const checking = await import("../src/features/environments/service");
  const repo = await import("../src/features/environments/repository");
  const now = new Date();
  await db.reservation.update({ where: { id: reservation.id }, data: { startTime: new Date(+now-10000), endTime: new Date(+now+60000) } });
  await expect(repo.transaction(tx => checking.executionReady(tx,f.actor.userId,env.id,f.app.id,reservation.id,now))).resolves.toBeUndefined();
  await expect(repo.transaction(tx => checking.executionReady(tx,f.actor.userId,env.id,f.app.id,reservation.id,new Date(+now+60000)))).rejects.toMatchObject({ code: "RESERVATION_SCOPE" });
  const reader = await db.user.findUniqueOrThrow({ where: { email: "reader@eqip.example" } });
  await db.reservation.update({ where: { id: reservation.id }, data: { ownerId: reader.id } });
  await expect(repo.transaction(tx => checking.executionReady(tx,f.actor.userId,env.id,f.app.id,reservation.id,now))).rejects.toMatchObject({ code: "RESERVATION_SCOPE" });
});
it("HTH environment health reads all 101 scoped resources rather than an inventory page", async () => {
  const f = await fixture(), env = await resource(f);
  const { id, code, applications, applicationIds, dependencies, dependencyIds, owner, segment, readiness, ...fields } = env;
  const fixtureName = `Additional QA ${randomUUID()}`;
  await db.environment.createMany({ data: Array.from({ length: 100 }, () => ({ ...fields, code: randomUUID(), name: fixtureName })) });
  const rows = await db.environment.findMany({ where: { name: fixtureName, ownerId: f.actor.userId }, select: { id: true } });
  await db.applicationEnvironment.createMany({ data: rows.map(row => ({ applicationId: f.app.id, environmentId: row.id })) });
  const summary = await service.summary(f.actor, { applicationId: f.app.id });
  expect(summary.environmentHealth.items).toHaveLength(101);
  const hidden = { ...f.actor, platformAdmin: false, scopes: [], permissions: [] };
  expect((await service.summary(hidden, { applicationId: f.app.id })).environmentHealth.items).toHaveLength(0);
});

it("runner revalidates environment after start transaction and before committing completion", async () => {
  const f = await fixture(), env = await resource(f);
  const q = await service.create(f.actor, { ...f.input, environmentId: env.id, description: "Completion readiness fixture" }, "completion-check");
  // A real database trigger changes health as the start transaction commits, between runner phases.
  await db.$executeRawUnsafe(`CREATE FUNCTION completion_readiness_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.description = 'Completion readiness fixture' AND NEW.status = 'In Progress' THEN UPDATE environments SET health_status = 'Degraded' WHERE id = NEW.environment_id; END IF; RETURN NEW; END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER completion_readiness_fixture AFTER UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION completion_readiness_fixture()`);
  try {
    await service.run((await jobs.claim("completion-readiness"))!);
    const row = await service.detail(f.actor, q.executionId);
    expect(row.startTime).not.toBeNull();
    expect(row.job?.status).toBe("Failed");
    expect(row.failureReason).toBe("Environment is not ready.");
    expect(row.results[0].status).toBe("NOT_EXECUTED");
    expect(row.evidence).toHaveLength(0);
    expect(await db.auditEvent.count({ where: { entityId: row.id, action: "ExecutionCompleted" } })).toBe(0);
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER completion_readiness_fixture ON executions`);
    await db.$executeRawUnsafe(`DROP FUNCTION completion_readiness_fixture()`);
  }
});

it("bounds real PostgreSQL serialization retries and rolls back every failed attempt", async () => {
  const r = await import("../src/features/execution/repository");
  const f = await fixture();
  const q = await service.create(f.actor, f.input, "bounded-retry");
  let attempts = 0;
  await expect(r.transaction(async tx => {
    attempts++;
    const row = await r.findExecution(tx, f.actor, q.executionId);
    await db.execution.update({where: {id: q.executionId}, data: {version: {increment: 1}}});
    await tx.auditEvent.create({data: {action: "SerializationRollbackProof", requestId: "bounded", entityId: q.executionId}});
    await r.advanceExecutionVersion(tx, q.executionId, row!.version);
  })).rejects.toMatchObject({status: 409, code: "CONFLICT"});
  expect(attempts).toBe(3);
  expect(await db.auditEvent.count({where: {entityId: q.executionId, action: "SerializationRollbackProof"}})).toBe(0);
  expect((await service.detail(f.actor, q.executionId)).version).toBe(4);
});
