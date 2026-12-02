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

import request from "supertest";
import { createApp } from "../src/app";
/** Send authenticated browser requests over the actual HTTP boundary. */
function call(
  f: Awaited<ReturnType<typeof fixture>>,
  method: "get" | "post" | "patch" | "delete",
  path: string,
) {
  return request(createApp())
    [method]("/api/v1" + path)
    .set("Cookie", `eqip_session=${f.auth.token}`)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", f.auth.dto.csrfToken);
}
it("covers persistent HTTP CRUD and all lifecycle endpoints including run", async () => {
  const f = await fixture();
  const created = await call(f, "post", "/schedules").send(f.input);
  expect(created.status).toBe(201);
  const id = created.body.id;
  expect(
    (
      await call(f, "patch", `/schedules/${id}`).send({
        version: 1,
        name: "HTTP edited",
      })
    ).status,
  ).toBe(200);
  expect(
    (await call(f, "post", `/schedules/${id}/pause`).send({ version: 2 }))
      .status,
  ).toBe(200);
  expect(
    (await call(f, "post", `/schedules/${id}/resume`).send({ version: 3 }))
      .status,
  ).toBe(200);
  expect(
    (await call(f, "post", `/schedules/${id}/run`).send({ version: 4 })).status,
  ).toBe(409);
  await db.schedule.update({
    where: { id },
    data: {
      startTime: new Date(Date.now() - 1000),
      nextRun: new Date(Date.now() - 1000),
    },
  });
  const queued = await call(f, "post", `/schedules/${id}/run`).send({
    version: 4,
  });
  expect(queued.status).toBe(202);
  expect(queued.body.simulated).toBe(true);
  await run((await claim("api"))!);
  expect(
    (
      await call(
        f,
        "get",
        `/schedules?applicationId=${f.input.applicationId}`,
      ).expect(200)
    ).body.items[0].executions[0].results[0].status,
  ).toBe("PASSED");
  expect(
    (
      await call(
        f,
        "get",
        `/automation/summary?applicationId=${f.input.applicationId}`,
      ).expect(200)
    ).body.automationPassRate.value,
  ).toBe(100);
  expect(
    (await call(f, "post", `/schedules/${id}/disable`).send({ version: 5 }))
      .status,
  ).toBe(200);
  expect(
    (await call(f, "delete", `/schedules/${id}`).send({ version: 6 })).status,
  ).toBe(409);
  const unused = await call(f, "post", "/schedules").send(f.input);
  expect(unused.status).toBe(201);
  expect(
    (
      await call(f, "delete", `/schedules/${unused.body.id}`).send({
        version: 1,
      })
    ).status,
  ).toBe(204);
});
type ScheduleInput = Awaited<ReturnType<typeof fixture>>["input"];
const requiredScheduleFields = [
  "name",
  "applicationId",
  "suiteId",
  "ownerId",
  "environment",
  "frequency",
  "timezone",
  "startTime",
] as const;
it.each([
  ...requiredScheduleFields.flatMap((field) => [
    {
      name: `omitted ${field}`,
      input: (input: ScheduleInput) =>
        Object.fromEntries(
          Object.entries(input).filter(([key]) => key !== field),
        ),
      status: 422,
      code: "VALIDATION_ERROR",
      fields: [field],
    },
    {
      name: `wrong type for ${field}`,
      input: (input: ScheduleInput) => ({ ...input, [field]: 123 }),
      status: 422,
      code: "VALIDATION_ERROR",
      fields: [field],
    },
  ]),
  {
    name: "missing required fields",
    input: (_input: ScheduleInput) => ({}),
    status: 422,
    code: "VALIDATION_ERROR",
    fields: [
      "name",
      "applicationId",
      "suiteId",
      "ownerId",
      "environment",
      "frequency",
      "timezone",
      "startTime",
    ],
  },
  {
    name: "invalid time zone",
    input: (input: ScheduleInput) => ({ ...input, timezone: "Moon/Sea" }),
    status: 422,
    code: "VALIDATION_ERROR",
    fields: ["timezone"],
  },
  {
    name: "retry limit above maximum",
    input: (input: ScheduleInput) => ({ ...input, retryLimit: 5 }),
    status: 422,
    code: "VALIDATION_ERROR",
    fields: ["retryLimit"],
  },
  {
    name: "retry delay below minimum",
    input: (input: ScheduleInput) => ({ ...input, retryDelayMs: 0 }),
    status: 422,
    code: "VALIDATION_ERROR",
    fields: ["retryDelayMs"],
  },
  {
    name: "unknown notification rule",
    input: (input: ScheduleInput) => ({
      ...input,
      notificationRules: ["SendSecrets"],
    }),
    status: 422,
    code: "VALIDATION_ERROR",
    fields: ["notificationRules"],
  },
  {
    name: "start in the past",
    input: (input: ScheduleInput) => ({
      ...input,
      startTime: "2020-01-01T00:00:00Z",
    }),
    status: 422,
    code: "TIME_RANGE",
    fields: [],
  },
  {
    name: "end equal to start",
    input: (input: ScheduleInput) => ({ ...input, endTime: input.startTime }),
    status: 422,
    code: "TIME_RANGE",
    fields: [],
  },
  {
    name: "nonexistent suite",
    input: (input: ScheduleInput) => ({ ...input, suiteId: randomUUID() }),
    status: 422,
    code: "INVALID_REFERENCE",
    fields: [],
  },
  {
    // Owners supply worker authority: currentActor denies missing/inactive users
    // with 403 FORBIDDEN, rather than treating them as an ordinary suite reference.
    name: "nonexistent owner lacks worker authority",
    input: (input: ScheduleInput) => ({ ...input, ownerId: randomUUID() }),
    status: 403,
    code: "FORBIDDEN",
    fields: [],
  },
  {
    name: "unsupported frequency",
    input: (input: ScheduleInput) => ({ ...input, frequency: "Cron" }),
    status: 422,
    code: "VALIDATION_ERROR",
    fields: ["frequency"],
  },
])("rejects $name with $status/$code without writes", async (testCase) => {
  const f = await fixture();
  const before = {
    schedules: await db.schedule.findMany({ orderBy: { id: "asc" } }),
    audits: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    jobs: await db.job.findMany({ orderBy: { id: "asc" } }),
    executions: await db.execution.count(),
  };
  const response = await call(f, "post", "/schedules").send(
    testCase.input(f.input),
  );
  expect(response.status).toBe(testCase.status);
  expect(response.body.error.code).toBe(testCase.code);
  if (testCase.code === "VALIDATION_ERROR") {
    expect(Object.keys(response.body.error.fields).sort()).toEqual(
      testCase.fields.toSorted(),
    );
    for (const field of testCase.fields) {
      expect(response.body.error.fields[field].length).toBeGreaterThan(0);
    }
  }
  expect(await db.schedule.findMany({ orderBy: { id: "asc" } })).toEqual(
    before.schedules,
  );
  expect(await db.auditEvent.findMany({ orderBy: { id: "asc" } })).toEqual(
    before.audits,
  );
  expect(await db.job.findMany({ orderBy: { id: "asc" } })).toEqual(
    before.jobs,
  );
  expect(await db.execution.count()).toBe(before.executions);
});
it("rejects missing references and stale versions", async () => {
  const f = await fixture();
  for (const op of ["pause", "resume", "disable", "run"])
    expect(
      (
        await call(f, "post", `/schedules/${randomUUID()}/${op}`).send({
          version: 1,
        })
      ).status,
    ).toBe(404);
  expect(
    (
      await call(f, "patch", `/schedules/${randomUUID()}`).send({
        version: 1,
        name: "Missing",
      })
    ).status,
  ).toBe(404);
  expect(
    (await call(f, "delete", `/schedules/${randomUUID()}`).send({ version: 1 }))
      .status,
  ).toBe(404);
  expect((await call(f, "get", "/schedules?pageSize=101")).status).toBe(422);
  expect((await call(f, "get", "/automation/summary?unknown=1")).status).toBe(
    422,
  );
  const row = (await call(f, "post", "/schedules").send(f.input).expect(201))
    .body;
  expect(
    (await call(f, "post", `/schedules/${row.id}/pause`).send({ version: 99 }))
      .status,
  ).toBe(409);
});
it("enforces unauthenticated, origin/CSRF, separate grants and scope for every endpoint", async () => {
  const f = await fixture();
  expect((await request(createApp()).get("/api/v1/schedules")).status).toBe(
    401,
  );
  expect(
    (
      await request(createApp())
        .post("/api/v1/schedules")
        .set("Cookie", `eqip_session=${f.auth.token}`)
        .send(f.input)
    ).status,
  ).toBe(403);
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    "reader",
  );
  const rf = { ...f, auth: reader };
  expect((await call(rf, "post", "/schedules").send(f.input)).status).toBe(403);
  const row = (await call(f, "post", "/schedules").send(f.input).expect(201))
    .body;
  for (const op of ["pause", "resume", "disable", "run"])
    expect(
      (
        await call(rf, "post", `/schedules/${row.id}/${op}`).send({
          version: 1,
        })
      ).status,
    ).toBe(403);
  expect(
    (
      await call(rf, "patch", `/schedules/${row.id}`).send({
        version: 1,
        name: "Denied",
      })
    ).status,
  ).toBe(403);
  expect(
    (await call(rf, "delete", `/schedules/${row.id}`).send({ version: 1 }))
      .status,
  ).toBe(403);
  const other = await db.segment.create({ data: { name: randomUUID() } });
  await db.application.update({
    where: { id: f.input.applicationId },
    data: { segmentId: other.id },
  });
  expect(
    (
      await call(
        rf,
        "get",
        `/schedules?applicationId=${f.input.applicationId}`,
      ).expect(200)
    ).body.total,
  ).toBe(0);
  expect(
    (
      await call(
        rf,
        "get",
        `/automation/summary?applicationId=${f.input.applicationId}`,
      ).expect(200)
    ).body.automatedTestCount,
  ).toBe(0);
  for (const op of ["pause", "resume", "disable", "run"])
    expect(
      (
        await call(rf, "post", `/schedules/${row.id}/${op}`).send({
          version: 1,
        })
      ).status,
    ).toBe(404);
  expect(
    (
      await call(rf, "patch", `/schedules/${row.id}`).send({
        version: 1,
        name: "Hidden",
      })
    ).status,
  ).toBe(404);
  expect(
    (await call(rf, "delete", `/schedules/${row.id}`).send({ version: 1 }))
      .status,
  ).toBe(404);
});
it("database rejects invariant violations independently of application validation", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "db");
  await expect(
    db.schedule.update({ where: { id: row.id }, data: { retryLimit: 5 } }),
  ).rejects.toThrow();
  await expect(
    db.schedule.update({ where: { id: row.id }, data: { status: "Paused" } }),
  ).rejects.toThrow();
  await expect(
    db.schedule.update({
      where: { id: row.id },
      data: { endTime: new Date(0) },
    }),
  ).rejects.toThrow();
});

it.each([
  ["patch", ""],
  ["delete", ""],
  ["post", "/pause"],
  ["post", "/resume"],
  ["post", "/disable"],
  ["post", "/run"],
] as const)(
  "rejects missing, malformed and stale versions for %s schedules%s without writes",
  async (method, suffix) => {
    const f = await fixture();
    const row = await service.create(f.actor, f.input, "version-matrix");
    for (const version of [undefined, null, 0, -1, 1.5, "1"]) {
      const body = {
        ...(version === undefined ? {} : { version }),
        ...(method === "patch" ? { name: "Rejected" } : {}),
      };
      const response = await call(
        f,
        method,
        `/schedules/${row.id}${suffix}`,
      ).send(body);
      expect(response.status).toBe(422);
    }
    const response = await call(
      f,
      method,
      `/schedules/${row.id}${suffix}`,
    ).send({
      version: 99,
      ...(method === "patch" ? { name: "Stale" } : {}),
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("VERSION_CONFLICT");
    const persisted = await db.schedule.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(persisted).toMatchObject({
      version: 1,
      name: f.input.name,
      status: "Active",
    });
    expect(await db.execution.count({ where: { scheduleId: row.id } })).toBe(0);
    expect(await db.auditEvent.count({ where: { entityId: row.id } })).toBe(1);
  },
);
it("returns empty reads for missing scope and denied View, and authenticates every endpoint", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, "read-denied");
  for (const path of ["/schedules", "/automation/summary"]) {
    const response = await call(
      f,
      "get",
      `${path}?applicationId=${randomUUID()}`,
    );
    expect(response.status).toBe(200);
    if (path === "/schedules")
      expect(response.body).toMatchObject({ items: [], total: 0 });
    else expect(response.body.automatedTestCount).toBe(0);
    expect((await call(f, "get", `${path}?applicationId=invalid`)).status).toBe(
      422,
    );
  }
  const endpoints = [
    ["get", "/schedules"],
    ["get", "/automation/summary"],
    ["post", "/schedules"],
    ["patch", `/schedules/${row.id}`],
    ["delete", `/schedules/${row.id}`],
    ...["pause", "resume", "disable", "run"].map((op) => [
      "post",
      `/schedules/${row.id}/${op}`,
    ]),
  ];
  for (const [method, path] of endpoints) {
    const response = await request(createApp())
      [method as "get" | "post" | "patch" | "delete"](`/api/v1${path}`)
      .send({ version: 1 });
    expect(response.status).toBe(401);
  }
  const user = await db.user.findUniqueOrThrow({
    where: { id: f.actor.userId },
  });
  await db.rolePermission.delete({
    where: {
      roleId_resource_permission: {
        roleId: user.roleId,
        resource: "scheduling",
        permission: "View",
      },
    },
  });
  try {
    for (const path of ["/schedules", "/automation/summary"]) {
      const response = await call(
        f,
        "get",
        `${path}?applicationId=${f.input.applicationId}`,
      );
      expect(response.status).toBe(200);
      if (path === "/schedules")
        expect(response.body).toMatchObject({ items: [], total: 0 });
      else expect(response.body.automatedTestCount).toBe(0);
    }
  } finally {
    await db.rolePermission.create({
      data: { roleId: user.roleId, resource: "scheduling", permission: "View" },
    });
  }
});

it("filters automation observations by framework and inclusive dates without filtering current inventory counts", async () => {
  const f = await fixture();
  const other = await fixture();
  const { id: _id, code: _code, ...template } = f.test;
  const manual = await db.testCase.create({
    data: {
      ...template,
      code: randomUUID(),
      name: "Manual candidate",
      automationStatus: "Manual",
    },
  });
  await db.testCase.create({
    data: { ...template, code: randomUUID(), status: "Retired" },
  });
  await db.testCase.create({
    data: { ...template, code: randomUUID(), automationStatus: "NotRequired" },
  });
  const frameworkDecoy = await db.testCase.create({
    data: { ...template, code: randomUUID(), framework: "Playwright" },
  });
  const start = "2025-01-02T00:00:00.000Z";
  const end = "2025-01-04T00:00:00.000Z";
  // Persist real result snapshots: dates apply to execution creation, not result creation.
  async function observation(
    context: typeof f,
    test: typeof f.test,
    date: string,
    status: string,
    automationStatus = "Automated",
  ) {
    const execution = await db.execution.create({
      data: {
        suiteId: context.input.suiteId,
        applicationId: context.input.applicationId,
        segmentId: insuranceId,
        actorId: context.actor.userId,
        triggerType: "Automated",
        browser: "None",
        testingType: "API",
        businessUnit: "",
        vp: "",
        squad: "",
        buildNumber: "fixture",
        commitId: "",
        description: "Summary observation",
        scenario: "passed",
        status: "Passed",
        createdAt: new Date(date),
      },
    });
    await db.executionResult.create({
      data: {
        executionId: execution.id,
        applicationId: context.input.applicationId,
        testId: test.id,
        testVersion: 1,
        testKey: test.code,
        testSummary: test.name,
        automationStatus,
        requiredArtifacts: [],
        status,
        duration: 10,
      },
    });
    return execution.id;
  }
  const before = await observation(
    f,
    f.test,
    "2025-01-01T00:00:00.000Z",
    "FAILED",
  );
  const atStart = await observation(f, f.test, start, "PASSED");
  const atEnd = await observation(f, f.test, end, "ERROR");
  const after = await observation(
    f,
    f.test,
    "2025-01-05T00:00:00.000Z",
    "FAILED",
  );
  await observation(f, frameworkDecoy, "2025-01-03T00:00:00.000Z", "FAILED");
  await observation(other, other.test, "2025-01-03T00:00:00.000Z", "FAILED");
  await observation(f, manual, "2025-01-03T00:00:00.000Z", "FAILED", "Manual");
  await observation(f, f.test, "2025-01-03T00:00:00.000Z", "NOT_EXECUTED");
  const base = `/automation/summary?applicationId=${f.input.applicationId}&framework=Vitest`;
  for (const [query, ids, passed] of [
    ["", [before, atStart, atEnd, after], 1],
    [`&startDate=${start}`, [atStart, atEnd, after], 1],
    [`&endDate=${end}`, [before, atStart, atEnd], 1],
    [`&startDate=${start}&endDate=${end}`, [atStart, atEnd], 1],
  ] as const) {
    const response = await call(f, "get", base + query);
    expect(response.status).toBe(200);
    expect(
      response.body.details
        .map((x: { executionId: string }) => x.executionId)
        .sort(),
    ).toEqual([...ids].sort());
    expect(response.body.automatedTestCount).toBe(1);
    expect(response.body.manualTestCount).toBe(1);
    expect(response.body.automationCoverage).toMatchObject({
      value: 50,
      numerator: 1,
      denominator: 2,
    });
    expect(response.body.automationPassRate).toMatchObject({
      numerator: passed,
      denominator: ids.length,
      value: (100 * passed) / ids.length,
    });
    expect(response.body.automationFailureRate).toMatchObject({
      numerator: ids.length - passed,
      denominator: ids.length,
    });
    expect(response.body.definitions).toMatchObject({
      excluded: 1,
      notExecuted: 1,
    });
    expect(
      response.body.automationCandidates.map((x: { id: string }) => x.id),
    ).toEqual([manual.id]);
  }
  const unfiltered = await call(
    f,
    "get",
    `/automation/summary?applicationId=${f.input.applicationId}`,
  );
  expect(unfiltered.status).toBe(200);
  expect(unfiltered.body.automatedTestCount).toBe(2);
  expect(unfiltered.body.automationPassRate.denominator).toBe(5);
  const absent = await call(f, "get", base + "Missing");
  expect(absent.status).toBe(200);
  expect(absent.body.automatedTestCount).toBe(0);
  expect(absent.body.automationPassRate).toMatchObject({
    value: null,
    numerator: 0,
    denominator: 0,
  });
});

it.each([
  "framework=" + "x".repeat(201),
  "startDate=not-a-date",
  "endDate=not-a-date",
  "startDate=2025-01-04T00:00:00Z&endDate=2025-01-02T00:00:00Z",
  "startDate=2025-01-02T00:00:00Z&endDate=2025-01-02T00:00:00Z",
])("rejects invalid automation filter %s with exact 422", async (query) => {
  const f = await fixture();
  const response = await call(f, "get", `/automation/summary?${query}`);
  expect(response.status).toBe(422);
  expect(response.body.error.code).toBe("VALIDATION_ERROR");
});
