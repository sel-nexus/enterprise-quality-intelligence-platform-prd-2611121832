/** Exercise scheduling against actual isolated PostgreSQL fixtures. */
import { it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import { config } from "../src/config";
import * as service from "../src/features/scheduling/service";
import { claim } from "../src/platform/jobs";
import { run } from "../src/features/execution/service";
/** Create a fresh same-application runnable suite and authenticated owner. */
export async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: {
      name: "Scheduling test",
      code: randomUUID(),
      segmentId: insuranceId,
    },
  });
  const test = await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Schedule automated test",
      type: "AiGeneratedTest",
      testingType: "API",
      applicationId: app.id,
      ownerId: actor.userId,
      createdById: actor.userId,
      priority: "High",
      status: "Active",
      automationStatus: "Automated",
      framework: "Vitest",
      coverageArea: "Contract",
      portfolio: "Synthetic",
      project: "Synthetic",
      tags: [],
      evidenceRequirements: [],
    },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Schedule suite",
      type: "SmokeSuite",
      applicationId: app.id,
      ownerId: actor.userId,
      executionFrequency: "Daily",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
      memberships: { create: { testId: test.id } },
    },
  });
  const input = {
    name: "Schedule test",
    applicationId: app.id,
    suiteId: suite.id,
    ownerId: actor.userId,
    environment: "Synthetic QA",
    frequency: "Daily",
    timezone: "America/New_York",
    startTime: new Date(Date.now() + 60000).toISOString(),
    endTime: null,
    notificationRules: ["Completed", "Failed", "InApp"],
    failureHandling: "Continue",
    retryLimit: 1,
    retryDelayMs: 1,
  };
  return { actor, input, test, auth };
}
/** Retain fixture history without letting test-owned schedules feed later worker claims. */
async function retireFixtureSchedules() {
  await db.schedule.updateMany({
    where: { application: { name: "Scheduling test" } },
    data: { status: "Disabled", nextRun: null },
  });
}
beforeEach(retireFixtureSchedules);
afterEach(retireFixtureSchedules);

it("persists every field and audits CRUD, conflicts and history restrictions", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "create");
  expect(row.environment).toBe("Synthetic QA");
  expect(row.retryLimit).toBe(1);
  expect(row.nextRun).toEqual(new Date(f.input.startTime));
  const edited = await service.patch(
    f.actor,
    row.id,
    { version: 1, name: "Edited", retryLimit: 4 },
    "patch",
  );
  expect(edited.retryLimit).toBe(4);
  await expect(
    service.patch(f.actor, row.id, { version: 1, name: "Stale" }, "patch"),
  ).rejects.toMatchObject({ status: 409 });
  const list = await service.list(f.actor, {
    applicationId: f.input.applicationId,
  });
  expect(list.total).toBe(1);
  await service.remove(f.actor, row.id, { version: edited.version }, "delete");
  expect(await db.schedule.count({ where: { id: row.id } })).toBe(0);
  expect(await db.auditEvent.count({ where: { entityId: row.id } })).toBe(3);
});
it("claims concurrent due occurrence at most once and runs durable snapshots", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "create");
  const when = new Date(f.input.startTime);
  const scans = await Promise.all([
    service.scanDue(when),
    service.scanDue(when),
  ]);
  expect(scans.filter(Boolean)).toHaveLength(1);
  expect(await db.execution.count({ where: { scheduleId: row.id } })).toBe(1);
  const job = (await claim("schedule-test"))!;
  await run(job);
  const result = await db.execution.findUniqueOrThrow({
    where: { id: job.executionId },
    include: { results: true },
  });
  expect(result.status).toBe("Passed");
  expect(result.results[0].status).toBe("PASSED");
  await expect(
    service.remove(f.actor, row.id, { version: 2 }, "delete"),
  ).rejects.toMatchObject({ status: 409 });
  const notices = await db.$queryRaw<
    { event: string }[]
  >`SELECT event FROM schedule_notifications WHERE schedule_id=${row.id}::uuid`;
  expect(notices).toHaveLength(1);
});
it("never queues paused/disabled and resumes without replaying missed occurrences", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "create");
  const paused = await service.action(
    f.actor,
    row.id,
    "pause",
    { version: 1 },
    "pause",
  );
  expect(paused).toMatchObject({ status: "Paused", nextRun: null });
  expect(await service.scanDue(new Date(Date.now() + 120000))).toBeNull();
  await expect(
    service.action(f.actor, row.id, "run", { version: 2 }, "run"),
  ).rejects.toMatchObject({ status: 409 });
  const resumed = await service.action(
    f.actor,
    row.id,
    "resume",
    { version: 2 },
    "resume",
  );
  expect(resumed).toMatchObject({ status: "Active" });
  const disabled = await service.action(
    f.actor,
    row.id,
    "disable",
    { version: 3 },
    "disable",
  );
  expect(disabled.nextRun).toBeNull();
  await expect(
    service.action(f.actor, row.id, "resume", { version: 4 }, "resume"),
  ).rejects.toMatchObject({ status: 409 });
});
it.each(["Pause", "Disable", "Continue"])(
  "applies %s failure policy with bounded runner retries",
  async (policy) => {
    const f = await fixture();
    const row = await service.create(
      f.actor,
      {
        ...f.input,
        scenario: "runnerFailure",
        failureHandling: policy,
        retryLimit: 1,
      },
      "create",
    );
    await service.scanDue(new Date(f.input.startTime));
    const job = (await claim("failure"))!;
    await run(job);
    expect(
      (await db.job.findUniqueOrThrow({ where: { id: job.id } })).status,
    ).toBe("Queued");
    await db.job.update({
      where: { id: job.id },
      data: { availableAt: new Date(0) },
    });
    await run((await claim("failure"))!);
    const stored = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(stored.attempts).toBe(2);
    expect(stored.status).toBe("Failed");
    expect(
      (await db.schedule.findUniqueOrThrow({ where: { id: row.id } })).status,
    ).toBe(
      policy === "Pause"
        ? "Paused"
        : policy === "Disable"
          ? "Disabled"
          : "Active",
    );
  },
);
it("revalidates owner status and rejects revoked authority without creating jobs", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "create");
  await db.user.update({
    where: { id: f.actor.userId },
    data: { status: "Disabled" },
  });
  expect(await service.scanDue(new Date(f.input.startTime))).toBeNull();
  expect(await db.execution.count({ where: { scheduleId: row.id } })).toBe(0);
  expect(
    (await db.schedule.findUniqueOrThrow({ where: { id: row.id } })).status,
  ).toBe("Disabled");
});
it("does not execute already-queued occurrences after pause", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "create");
  await service.scanDue(new Date(f.input.startTime));
  await service.action(f.actor, row.id, "pause", { version: 2 }, "pause");
  const job = (await claim("paused"))!;
  await run(job);
  expect(
    (
      await db.executionResult.findFirstOrThrow({
        where: { executionId: job.executionId },
      })
    ).status,
  ).toBe("NOT_EXECUTED");
});
it("validates DST gaps, overlaps, hourly/weekly recurrence and inclusive end", () => {
  const shape = {
    frequency: "Daily",
    timezone: "America/New_York",
    startTime: new Date("2026-03-07T07:30:00Z"),
    endTime: null,
  };
  expect(service.nextOccurrence(shape, shape.startTime)?.toISOString()).toBe(
    "2026-03-09T06:30:00.000Z",
  );
  const fall = { ...shape, startTime: new Date("2026-10-31T05:30:00Z") };
  expect(service.nextOccurrence(fall, fall.startTime)?.toISOString()).toBe(
    "2026-11-01T05:30:00.000Z",
  );
  expect(
    service.nextOccurrence({ ...shape, frequency: "Once" }, shape.startTime),
  ).toBeNull();
  expect(
    service
      .nextOccurrence(
        {
          ...shape,
          frequency: "Hourly",
          endTime: new Date(+shape.startTime + 3600000),
        },
        shape.startTime,
      )
      ?.getTime(),
  ).toBe(+shape.startTime + 3600000);
  expect(
    service.nextOccurrence(
      {
        ...shape,
        frequency: "Hourly",
        endTime: new Date(+shape.startTime + 3599999),
      },
      shape.startTime,
    ),
  ).toBeNull();
  expect(
    service
      .nextOccurrence({ ...shape, frequency: "Weekly" }, shape.startTime)
      ?.toISOString(),
  ).toBe("2026-03-14T06:30:00.000Z");
});
it("calculates distinct denominators, excludes unmeasured/exempt and reports unavailable ROI/growth", async () => {
  const f = await fixture();
  const row = await service.create(
    f.actor,
    { ...f.input, scenario: "flaky" },
    "create",
  );
  await service.scanDue(new Date(f.input.startTime));
  await run((await claim("metrics"))!);
  const summary = await service.summary(f.actor, {
    applicationId: f.input.applicationId,
  });
  expect(summary.automationCoverage).toMatchObject({
    value: 100,
    numerator: 1,
    denominator: 1,
  });
  expect(summary.automationPassRate.value).toBe(0);
  expect(summary.automationFailureRate.value).toBe(100);
  expect(summary.automationStability.value).toBe(0);
  expect(summary.flakyTestCount).toBe(1);
  expect(summary.aiGeneratedAutomation.value).toBe(100);
  expect(summary.frameworkHealth[0].value).toBe(0);
  expect(summary.automationROI.value).toBeNull();
  expect(summary.automationGrowth.value).toBeNull();
  expect(summary.details).toHaveLength(1);
  const empty = await service.summary(f.actor, { applicationId: randomUUID() });
  expect(empty.automationCoverage.value).toBeNull();
  expect(empty.automationPassRate.value).toBeNull();
  expect(empty.automatedTestCount).toBe(0);
  await db.testCase.update({
    where: { id: f.test.id },
    data: { automationStatus: "Manual" },
  });
  const manual = await service.summary(f.actor, {
    applicationId: f.input.applicationId,
  });
  expect(manual.automationCoverage.value).toBe(0);
  expect(manual.automationCandidates).toHaveLength(1);
  expect(manual.automationDebt.value).toBe(1);
  await db.testCase.update({
    where: { id: f.test.id },
    data: { automationStatus: "NotFeasible" },
  });
  expect(
    (await service.summary(f.actor, { applicationId: f.input.applicationId }))
      .automationCoverage.value,
  ).toBeNull();
});

it("revalidates revoked scheduling Execute at actual worker execution", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "revoked");
  await service.scanDue(new Date(f.input.startTime));
  const user = await db.user.findUniqueOrThrow({
    where: { id: f.actor.userId },
  });
  await db.rolePermission.delete({
    where: {
      roleId_resource_permission: {
        roleId: user.roleId,
        resource: "scheduling",
        permission: "Execute",
      },
    },
  });
  try {
    const job = (await claim("revoked"))!;
    await run(job);
    expect(
      (await db.job.findUniqueOrThrow({ where: { id: job.id } })).status,
    ).toBe("Failed");
    expect(
      (
        await db.executionResult.findFirstOrThrow({
          where: { executionId: job.executionId },
        })
      ).status,
    ).toBe("NOT_EXECUTED");
  } finally {
    await db.rolePermission.create({
      data: {
        roleId: user.roleId,
        resource: "scheduling",
        permission: "Execute",
      },
    });
  }
  expect(await db.execution.count({ where: { scheduleId: row.id } })).toBe(1);
});
it("serializes competing versioned actions with one conflict", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "race");
  const actions = await Promise.allSettled([
    service.action(f.actor, row.id, "pause", { version: 1 }, "pause"),
    service.action(f.actor, row.id, "disable", { version: 1 }, "disable"),
  ]);
  expect(actions.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(actions.filter((x) => x.status === "rejected")).toHaveLength(1);
});
it("handles expired due bounds, empty suites, no-future resume and partial nullable rules", async () => {
  const f = await fixture();
  const row = await service.create(
    f.actor,
    {
      ...f.input,
      frequency: "Once",
      endTime: new Date(Date.now() + 120000).toISOString(),
    },
    "bounds",
  );
  expect(await service.scanDue(new Date(Date.now() + 180000))).toBeNull();
  expect(await db.execution.count({ where: { scheduleId: row.id } })).toBe(0);
  const patched = await service.patch(
    f.actor,
    row.id,
    { version: 2, endTime: null, notificationRules: [], retryLimit: 0 },
    "nullable",
  );
  expect(patched.endTime).toBeNull();
  expect(patched.notificationRules).toEqual([]);
  await db.suiteMembership.deleteMany({ where: { suiteId: f.input.suiteId } });
  expect(await service.scanDue(new Date(f.input.startTime))).toBeNull();
  expect(
    (await db.schedule.findUniqueOrThrow({ where: { id: row.id } })).status,
  ).toBe("Disabled");
  const once = await service.create(
    f.actor,
    { ...f.input, frequency: "Once" },
    "once",
  );
  await service.action(f.actor, once.id, "pause", { version: 1 }, "pause");
  await db.schedule.update({
    where: { id: once.id },
    data: { startTime: new Date(Date.now() - 1000) },
  });
  await expect(
    service.action(f.actor, once.id, "resume", { version: 2 }, "expired"),
  ).rejects.toMatchObject({ status: 409 });
});
