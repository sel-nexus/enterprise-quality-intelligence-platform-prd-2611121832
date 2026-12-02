/** Verify real PostgreSQL transitions, safety and rollback with database rereads. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/testdata/service";
import * as repo from "../src/features/testdata/repository";
/** Build independent mapped fixtures without modifying grants or existing records. */
export async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: { code: randomUUID(), name: "Data fixture", segmentId: insuranceId },
  });
  const env = await db.environment.create({
    data: {
      code: randomUUID(),
      name: "Data QA",
      type: "QA",
      segmentId: insuranceId,
      ownerId: actor.userId,
      availabilityStatus: "Available",
      healthStatus: "Healthy",
      capacity: 10,
      dataRefreshStatus: "Current",
      lastRefreshDate: new Date(),
      applications: { create: { applicationId: app.id } },
    },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Data suite",
      type: "SmokeSuite",
      applicationId: app.id,
      ownerId: actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  const input = {
    code: randomUUID(),
    name: "Synthetic data",
    applicationId: app.id,
    segmentId: insuranceId,
    environmentId: env.id,
    ownerId: actor.userId,
    dataType: "Reference",
    sourceSystem: "Synthetic source",
    sensitivity: "PHI",
    synthetic: true,
    expirationDate: new Date(Date.now() + 86400000).toISOString(),
    suiteIds: [suite.id],
  };
  return { auth, actor, app, env, suite, input };
}
it("persists provision mask refresh retire and complete audited history", async () => {
  const f = await fixture();
  let row = await service.create(f.actor, f.input, randomUUID());
  expect(row.readiness.status).toBe("NotReady");
  row = await service.patch(
    f.actor,
    row.id,
    { version: 1, name: "Edited synthetic" },
    randomUUID(),
  );
  row = await service.action(
    f.actor,
    row.id,
    "provision",
    { version: 2 },
    randomUUID(),
  );
  expect(row.readiness.status).toBe("NotReady");
  expect(row.sourceSystem).toBe("Restricted source");
  expect(row).not.toHaveProperty("outcomeDigest");
  row = await service.action(
    f.actor,
    row.id,
    "mask",
    { version: 3 },
    randomUUID(),
  );
  expect(row.readiness.status).toBe("Ready");
  const digest = (await db.dataSet.findUniqueOrThrow({ where: { id: row.id } }))
    .outcomeDigest;
  row = await service.action(
    f.actor,
    row.id,
    "refresh",
    { version: 4 },
    randomUUID(),
  );
  expect(
    (await db.dataSet.findUniqueOrThrow({ where: { id: row.id } }))
      .outcomeDigest,
  ).toBe(digest);
  row = await service.action(
    f.actor,
    row.id,
    "retire",
    { version: 5 },
    randomUUID(),
  );
  expect(row.operations).toHaveLength(6);
  expect(
    (await db.dataSet.findUniqueOrThrow({ where: { id: row.id } }))
      .provisioningStatus,
  ).toBe("Retired");
  expect(await db.auditEvent.count({ where: { entityId: row.id } })).toBe(6);
});
it("rejects invalid references owners expiry duplicate and stale without changing history", async () => {
  const f = await fixture();
  for (const change of [
    { ownerId: randomUUID() },
    { environmentId: randomUUID() },
    { segmentId: randomUUID() },
    { suiteIds: [randomUUID()] },
    { expirationDate: new Date(0).toISOString() },
  ])
    await expect(
      service.create(f.actor, { ...f.input, ...change }, randomUUID()),
    ).rejects.toMatchObject({ status: 422 });
  const row = await service.create(f.actor, f.input, randomUUID());
  await expect(
    service.create(f.actor, f.input, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.action(f.actor, row.id, "provision", { version: 9 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await expect(service.detail(f.actor, randomUUID())).rejects.toMatchObject({
    status: 404,
  });
  expect((await service.detail(f.actor, row.id)).operations).toHaveLength(1);
});
it("separates request creation dataset creation execution edit and scope", async () => {
  const f = await fixture();
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "",
        applicationId: f.app.id,
        applicationName: "",
        role: "Quality Engineer",
        permissions: [
          { resource: "testdata", permission: "View" },
          { resource: "data-requests", permission: "Create" },
        ],
      },
    ],
  };
  const { ownerId, ...input } = f.input;
  expect((await service.requestCreate(actor, input, randomUUID())).status).toBe(
    "Pending",
  );
  await expect(
    service.create(actor, f.input, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  const row = await service.create(f.actor, f.input, randomUUID());
  await expect(
    service.action(actor, row.id, "provision", { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  const hidden = { ...actor, scopes: [] };
  expect((await service.list(hidden, {})).total).toBe(0);
  await expect(service.detail(hidden, row.id)).rejects.toMatchObject({
    status: 404,
  });
});
it("fulfills rejects cancels requests transactionally and handles terminal or stale conflicts", async () => {
  const f = await fixture();
  const { ownerId, ...input } = f.input;
  const request = await service.requestCreate(f.actor, input, randomUUID());
  const fulfilled = await service.requestAction(
    f.actor,
    request.id,
    { version: 1, action: "fulfill", ownerId },
    randomUUID(),
  );
  expect(fulfilled.status).toBe("Fulfilled");
  expect(
    (
      await db.dataSet.findUniqueOrThrow({
        where: { id: fulfilled.datasetId! },
      })
    ).provisioningStatus,
  ).toBe("Draft");
  await expect(
    service.requestAction(
      f.actor,
      request.id,
      { version: 1, action: "reject" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  for (const action of ["reject", "cancel"]) {
    const row = await service.requestCreate(
      f.actor,
      { ...input, code: randomUUID() },
      randomUUID(),
    );
    expect(
      (
        await service.requestAction(
          f.actor,
          row.id,
          { version: 1, action },
          randomUUID(),
        )
      ).status,
    ).toBe(action === "reject" ? "Rejected" : "Cancelled");
  }
  expect(
    (await service.requests(f.actor, { applicationId: f.app.id })).total,
  ).toBe(3);
  expect(
    (await service.requestDetail(f.actor, request.id)).operations.length,
  ).toBeGreaterThan(1);
});
it("rejects nonsynthetic provisioning and invalid transitions including sensitive synthetic bypass", async () => {
  const f = await fixture();
  let row = await service.create(
    f.actor,
    { ...f.input, synthetic: false },
    randomUUID(),
  );
  await expect(
    service.action(f.actor, row.id, "provision", { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ code: "SYNTHETIC_ONLY" });
  row = await service.create(
    f.actor,
    { ...f.input, code: randomUUID() },
    randomUUID(),
  );
  await expect(
    service.action(f.actor, row.id, "refresh", { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await service.action(
    f.actor,
    row.id,
    "provision",
    { version: 1 },
    randomUUID(),
  );
  await expect(
    service.action(f.actor, row.id, "provision", { version: 2 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await repo.transaction((tx) => service.environmentIssues(tx, f.env.id)),
  ).toEqual(["Test data not ready"]);
  await expect(
    repo.transaction((tx) =>
      service.planning(tx, f.actor, f.app.id, f.env.id, f.suite.id, [row.id]),
    ),
  ).rejects.toMatchObject({ status: 409 });
});
it("enforces database mapping status and append-only constraints with rollback", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, randomUUID());
  await expect(
    db.dataSet.update({
      where: { id: row.id },
      data: { sensitivity: "invalid" },
    }),
  ).rejects.toThrow();
  await expect(
    db.dataSet.update({
      where: { id: row.id },
      data: { environmentId: randomUUID() },
    }),
  ).rejects.toThrow();
  await expect(
    db.dataOperation.updateMany({
      where: { datasetId: row.id },
      data: { status: "tampered" },
    }),
  ).rejects.toThrow();
  await expect(
    repo.transaction(async (tx) => {
      await repo.update(tx, row.id, 1, { name: "Rollback" });
      throw new Error("Injected rollback");
    }),
  ).rejects.toThrow("Injected rollback");
  expect(
    (await db.dataSet.findUniqueOrThrow({ where: { id: row.id } })).name,
  ).toBe(f.input.name);
});

it("revalidates expiry and sensitive masking at runner time and renews explicitly", async () => {
  const f = await fixture();
  let row = await service.create(f.actor, f.input, randomUUID());
  await service.action(
    f.actor,
    row.id,
    "provision",
    { version: 1 },
    randomUUID(),
  );
  await service.action(f.actor, row.id, "mask", { version: 2 }, randomUUID());
  await repo.transaction((tx) =>
    service.runner(tx, f.actor.userId, f.app.id, f.env.id, f.suite.id, [
      row.id,
    ]),
  );
  await db.dataSet.update({
    where: { id: row.id },
    data: {
      refreshDate: new Date(Date.now() - 20000),
      expirationDate: new Date(Date.now() - 10000),
    },
  });
  await expect(
    repo.transaction((tx) =>
      service.runner(tx, f.actor.userId, f.app.id, f.env.id, f.suite.id, [
        row.id,
      ]),
    ),
  ).rejects.toMatchObject({ status: 409 });
  row = await service.action(
    f.actor,
    row.id,
    "refresh",
    {
      version: 3,
      expirationDate: new Date(Date.now() + 86400000).toISOString(),
    },
    randomUUID(),
  );
  expect(row.readiness.status).toBe("Ready");
  await db.dataSet.update({
    where: { id: row.id },
    data: { maskingStatus: "Unmasked" },
  });
  await expect(
    repo.transaction((tx) =>
      service.runner(tx, f.actor.userId, f.app.id, f.env.id, f.suite.id, [
        row.id,
      ]),
    ),
  ).rejects.toMatchObject({ status: 409 });
});
it("rolls back fulfillment when dataset code conflicts", async () => {
  const f = await fixture();
  await service.create(f.actor, f.input, randomUUID());
  const { ownerId, ...input } = f.input;
  const row = await service.requestCreate(f.actor, input, randomUUID());
  await expect(
    service.requestAction(
      f.actor,
      row.id,
      { version: 1, action: "fulfill" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect((await service.requestDetail(f.actor, row.id)).status).toBe("Pending");
  expect(
    (await service.requestDetail(f.actor, row.id)).operations,
  ).toHaveLength(1);
});

/** Prepare metadata and an actual persisted runnable test for worker assertions. */
async function workerFixture() {
  const f = await fixture();
  const test = await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Synthetic contract",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      createdById: f.actor.userId,
      type: "ApiTest",
      testingType: "API",
      priority: "Medium",
      status: "Active",
      automationStatus: "Automated",
      framework: "Synthetic",
      coverageArea: "Contract",
      portfolio: "Demo",
      project: "Demo",
      tags: [],
      evidenceRequirements: [],
    },
  });
  await db.suiteMembership.create({
    data: { suiteId: f.suite.id, testId: test.id },
  });
  let data = await service.create(f.actor, f.input, randomUUID());
  data = await service.action(
    f.actor,
    data.id,
    "provision",
    { version: 1 },
    randomUUID(),
  );
  data = await service.action(
    f.actor,
    data.id,
    "mask",
    { version: 2 },
    randomUUID(),
  );
  return { ...f, data };
}
it("matches every explicit requirement using only a usable subset and ignores unused retired metadata", async () => {
  const f = await workerFixture();
  await db.testSuite.update({
    where: { id: f.suite.id },
    data: { testDataRequirements: ["type:Reference", "members"] },
  });
  await expect(
    repo.transaction((tx) =>
      service.planning(tx, f.actor, f.app.id, f.env.id, f.suite.id, []),
    ),
  ).rejects.toMatchObject({ code: "NOT_READY" });
  await db.dataSet.update({
    where: { id: f.data.id },
    data: { requirementKeys: ["members"] },
  });
  const unused = await service.create(
    f.actor,
    { ...f.input, code: randomUUID() },
    randomUUID(),
  );
  await service.action(
    f.actor,
    unused.id,
    "retire",
    { version: 1 },
    randomUUID(),
  );
  expect(
    await repo.transaction((tx) => service.environmentIssues(tx, f.env.id)),
  ).toEqual([]);
  expect(
    (
      await repo.transaction((tx) =>
        service.planning(tx, f.actor, f.app.id, f.env.id, f.suite.id, []),
      )
    ).map((x) => x.id),
  ).toEqual([f.data.id]);
});
it.each(["success", "expiry", "masking", "scope", "owner", "rollback"])(
  "actual worker %s commits consumption only with atomic results",
  async (mode) => {
    const execution = await import("../src/features/execution/service");
    const executionRepo = await import("../src/features/execution/repository");
    const jobs = await import("../src/platform/jobs");
    const { vi } = await import("vitest");
    const f = await workerFixture();
    let consumer = f.actor;
    let revokeScopeId: string | undefined;
    if (mode === "scope") {
      const role = await db.role.create({
        data: {
          name: randomUUID(),
          permissions: {
            create: ["execution", "environments", "testdata"].flatMap(
              (resource) =>
                ["View", "Execute"].map((permission) => ({
                  resource,
                  permission,
                })),
            ),
          },
        },
      });
      const user = await db.user.create({
        data: {
          email: randomUUID() + "@eqip.example",
          name: "Synthetic assigned consumer",
          passwordHash: "not a credential",
          roleId: role.id,
          status: "Active",
        },
      });
      const scope = await db.userScope.create({
        data: {
          userId: user.id,
          roleId: role.id,
          segmentId: insuranceId,
          applicationId: f.app.id,
        },
      });
      revokeScopeId = scope.id;
      const grants = await db.rolePermission.findMany({
        where: { roleId: role.id },
      });
      consumer = {
        ...f.actor,
        userId: user.id,
        platformAdmin: false,
        permissions: grants,
        scopes: [
          {
            id: scope.id,
            segmentId: insuranceId,
            segmentName: "",
            applicationId: f.app.id,
            applicationName: null,
            role: role.name,
            permissions: grants,
          },
        ],
      };
    }
    const queued = await execution.create(
      consumer,
      {
        applicationId: f.app.id,
        suiteId: f.suite.id,
        environmentId: f.env.id,
        datasetIds: [f.data.id],
      },
      randomUUID(),
    );
    expect(
      await db.executionDataSet.count({
        where: { executionId: queued.executionId, datasetId: f.data.id },
      }),
    ).toBe(1);
    const job = await jobs.claim(randomUUID());
    expect(job?.id).toBe(queued.jobId);
    if (mode === "expiry")
      await db.dataSet.update({
        where: { id: f.data.id },
        data: {
          refreshDate: new Date(Date.now() - 20000),
          expirationDate: new Date(Date.now() - 10000),
        },
      });
    if (mode === "masking")
      await db.dataSet.update({
        where: { id: f.data.id },
        data: { maskingStatus: "Unmasked" },
      });
    if (mode === "scope")
      await db.userScope.delete({ where: { id: revokeScopeId } });
    if (mode === "owner") {
      const role = await db.role.findUniqueOrThrow({
        where: { name: "Test Data Engineer" },
      });
      const user = await db.user.create({
        data: {
          email: randomUUID() + "@eqip.example",
          name: "Synthetic consumer",
          passwordHash: "not a credential",
          roleId: role.id,
          status: "Active",
        },
      });
      if (mode === "owner")
        await db.dataSet.update({
          where: { id: f.data.id },
          data: { ownerId: user.id },
        });
    }
    const spy =
      mode === "rollback"
        ? vi
            .spyOn(executionRepo, "saveRunnerEvidence")
            .mockRejectedValueOnce(
              new Error("Injected post-consumption failure"),
            )
        : null;
    try {
      await execution.run(job!);
    } finally {
      spy?.mockRestore();
      if (mode === "scope")
        await db.user.update({
          where: { id: f.actor.userId },
          data: { status: "Active" },
        });
    }
    const row = await db.execution.findUniqueOrThrow({
      where: { id: queued.executionId },
      include: { results: true, job: true, evidence: true },
    });
    expect(
      await db.usageHistory.count({ where: { executionId: row.id } }),
    ).toBe(mode === "success" ? 1 : 0);
    expect(
      row.results.every(
        (x) => x.status === (mode === "success" ? "PASSED" : "NOT_EXECUTED"),
      ),
    ).toBe(true);
    expect(row.evidence).toHaveLength(mode === "success" ? 1 : 0);
    expect(row.job?.status).toBe(
      mode === "success"
        ? "Completed"
        : mode === "rollback"
          ? "Queued"
          : "Failed",
    );
  },
);
it("persists request suite foreign keys and rejects missing references with no intake commit", async () => {
  const f = await fixture();
  const { ownerId, ...input } = f.input;
  const row = await service.requestCreate(f.actor, input, randomUUID());
  expect(
    await db.requestSuite.count({
      where: { requestId: row.id, suiteId: f.suite.id },
    }),
  ).toBe(1);
  await expect(
    db.dataRequest.update({
      where: { id: row.id },
      data: { suiteIds: [randomUUID()] },
    }),
  ).rejects.toThrow();
  expect((await service.requestDetail(f.actor, row.id)).suiteIds).toEqual([
    f.suite.id,
  ]);
});

it("propagates transitive dependency data unreadiness without revealing its catalog", async () => {
  const f = await workerFixture();
  const dep = await fixture();
  const envs = await import("../src/features/environments/service");
  const envRepo = await import("../src/features/environments/repository");
  await db.environmentDependency.create({
    data: { environmentId: f.env.id, dependencyId: dep.env.id },
  });
  const row = await envRepo.transaction((tx) =>
    envRepo.find(tx, f.actor, f.env.id),
  );
  expect(row).not.toBeNull();
  expect(
    await envRepo.transaction((tx) => envs.recursiveFindings(tx, row!)),
  ).toContain("Dependency not ready");
});
it("seeds only owned exact resources idempotently and projects safe application metadata", async () => {
  const seed = await import("../prisma/seed");
  const apps = await import("../src/features/applications/service");
  const f = await fixture();
  const reserved = seed.syntheticAssetApps[0];
  await db.application.upsert({
    where: { id: reserved.id },
    update: {},
    create: {
      ...reserved,
      description: seed.syntheticAppMarker,
      segmentId: insuranceId,
    },
  });
  await repo.transaction(async (tx) => {
    await seed.seedRepository(tx);
    await seed.seedEnvironments(tx);
    await seed.seedTestdata(tx);
  });
  const first = await db.dataSet.findMany({
    where: { applicationId: reserved.id },
    orderBy: { id: "asc" },
  });
  expect(first).toHaveLength(5);
  await db.dataSet.update({
    where: { id: first[0].id },
    data: { name: "Preserved user edit" },
  });
  await repo.transaction((tx) => seed.seedTestdata(tx));
  const second = await db.dataSet.findMany({
    where: { applicationId: reserved.id },
    orderBy: { id: "asc" },
  });
  expect(second.map((x) => x.id)).toEqual(first.map((x) => x.id));
  expect(second[0].name).toBe("Preserved user edit");
  const detail = await apps.getApplication(f.actor, reserved.id);
  expect(detail.datasets).toHaveLength(5);
  expect(
    detail.datasets.every(
      (x) => x.simulated && !Object.hasOwn(x, "outcomeDigest"),
    ),
  ).toBe(true);
  const hidden = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "",
        applicationId: reserved.id,
        applicationName: null,
        role: "Quality Engineer",
        permissions: [{ resource: "applications", permission: "View" }],
      },
    ],
  };
  expect((await apps.getApplication(hidden, reserved.id)).datasets).toEqual([]);
});

it("schedule arrays create FK mappings and scope mismatch rolls back an edit", async () => {
  const f = await workerFixture();
  const scheduling = await import("../src/features/scheduling/service");
  const row = await scheduling.create(
    f.actor,
    {
      name: "Synthetic data schedule",
      applicationId: f.app.id,
      suiteId: f.suite.id,
      ownerId: f.actor.userId,
      environment: "Synthetic QA",
      environmentId: f.env.id,
      datasetIds: [f.data.id],
      frequency: "Daily",
      timezone: "UTC",
      startTime: new Date(Date.now() + 60000).toISOString(),
      endTime: null,
      notificationRules: [],
      failureHandling: "Continue",
      retryLimit: 0,
      retryDelayMs: 1,
    },
    randomUUID(),
  );
  expect(
    await db.scheduleDataSet.count({
      where: { scheduleId: row.id, datasetId: f.data.id },
    }),
  ).toBe(1);
  await db.scheduleDataSet.deleteMany({ where: { scheduleId: row.id } });
  expect(
    (await db.schedule.findUniqueOrThrow({ where: { id: row.id } })).datasetIds,
  ).toEqual([]);
  await db.scheduleDataSet.create({
    data: { scheduleId: row.id, datasetId: f.data.id },
  });
  expect(
    (await db.schedule.findUniqueOrThrow({ where: { id: row.id } })).datasetIds,
  ).toEqual([f.data.id]);
  const second = await service.create(
    f.actor,
    { ...f.input, code: randomUUID() },
    randomUUID(),
  );
  await db.scheduleDataSet.update({
    where: {
      scheduleId_datasetId: { scheduleId: row.id, datasetId: f.data.id },
    },
    data: { datasetId: second.id },
  });
  expect(
    (await db.schedule.findUniqueOrThrow({ where: { id: row.id } })).datasetIds,
  ).toEqual([second.id]);
  await db.schedule.update({
    where: { id: row.id },
    data: { datasetIds: [f.data.id] },
  });

  await expect(
    db.schedule.update({
      where: { id: row.id },
      data: { datasetIds: [randomUUID()] },
    }),
  ).rejects.toThrow();
  expect(
    (await db.schedule.findUniqueOrThrow({ where: { id: row.id } })).datasetIds,
  ).toEqual([f.data.id]);
  await scheduling.action(
    f.actor,
    row.id,
    "disable",
    { version: row.version },
    randomUUID(),
  );
});

/** Revoke readiness after the real start transition, not before runner validation. */
it("loses masking between actual start and completion and commits no results or usage", async () => {
  const f = await workerFixture();
  const execution = await import("../src/features/execution/service");
  const jobs = await import("../src/platform/jobs");
  const queued = await execution.create(
    f.actor,
    {
      applicationId: f.app.id,
      suiteId: f.suite.id,
      environmentId: f.env.id,
      datasetIds: [f.data.id],
    },
    randomUUID(),
  );
  const job = await jobs.claim(randomUUID());
  expect(job?.id).toBe(queued.jobId);
  // Fixture-specific database hook exercises the actual two runner transactions.
  await db.$executeRawUnsafe(
    `CREATE FUNCTION test_revoke_masking() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='${queued.executionId}'::uuid AND NEW.status='In Progress' THEN UPDATE datasets SET masking_status='Unmasked' WHERE id='${f.data.id}'::uuid; END IF; RETURN NEW; END $$`,
  );
  await db.$executeRawUnsafe(
    "CREATE TRIGGER test_revoke_masking AFTER UPDATE ON executions FOR EACH ROW EXECUTE FUNCTION test_revoke_masking()",
  );
  try {
    await execution.run(job!);
  } finally {
    await db.$executeRawUnsafe(
      "DROP TRIGGER test_revoke_masking ON executions",
    );
    await db.$executeRawUnsafe("DROP FUNCTION test_revoke_masking()");
  }
  expect(
    await db.auditEvent.count({
      where: { entityId: queued.executionId, action: "ExecutionStarted" },
    }),
  ).toBe(1);
  const result = await db.execution.findUniqueOrThrow({
    where: { id: queued.executionId },
    include: { results: true, evidence: true, job: true },
  });
  expect(result.job?.status).toBe("Failed");
  expect(result.results.length).toBeGreaterThan(0);
  expect(
    result.results.every(
      (x) => x.status === "NOT_EXECUTED" && x.duration === null,
    ),
  ).toBe(true);
  expect(result.evidence).toHaveLength(0);
  expect(
    await db.usageHistory.count({ where: { executionId: result.id } }),
  ).toBe(0);
  expect(
    await db.auditEvent.count({
      where: { entityId: result.id, action: "ExecutionCompleted" },
    }),
  ).toBe(0);
});
it("synchronizes direct request and execution mapping insert update delete with compatibility DTOs", async () => {
  const f = await workerFixture();
  const { ownerId, ...input } = f.input;
  const req = await service.requestCreate(f.actor, input, randomUUID());
  const other = await db.testSuite.create({
    data: { ...f.suite, id: randomUUID(), code: randomUUID() },
  });
  await db.requestSuite.update({
    where: { requestId_suiteId: { requestId: req.id, suiteId: f.suite.id } },
    data: { suiteId: other.id },
  });
  expect(
    (await db.dataRequest.findUniqueOrThrow({ where: { id: req.id } }))
      .suiteIds,
  ).toEqual([other.id]);
  expect((await service.requestDetail(f.actor, req.id)).suiteIds).toEqual([
    other.id,
  ]);
  await db.requestSuite.deleteMany({ where: { requestId: req.id } });
  expect(
    (await db.dataRequest.findUniqueOrThrow({ where: { id: req.id } }))
      .suiteIds,
  ).toEqual([]);
  await db.requestSuite.create({
    data: { requestId: req.id, suiteId: f.suite.id },
  });
  expect((await service.requestDetail(f.actor, req.id)).suiteIds).toEqual([
    f.suite.id,
  ]);
  const execution = await import("../src/features/execution/service");
  const queued = await execution.create(
    f.actor,
    {
      applicationId: f.app.id,
      suiteId: f.suite.id,
      environmentId: f.env.id,
      datasetIds: [f.data.id],
    },
    randomUUID(),
  );
  await db.executionDataSet.deleteMany({
    where: { executionId: queued.executionId },
  });
  expect(
    (
      await db.execution.findUniqueOrThrow({
        where: { id: queued.executionId },
      })
    ).datasetIds,
  ).toEqual([]);
  await db.executionDataSet.create({
    data: { executionId: queued.executionId, datasetId: f.data.id },
  });
  expect(
    (
      await db.execution.findUniqueOrThrow({
        where: { id: queued.executionId },
      })
    ).datasetIds,
  ).toEqual([f.data.id]);
  const second = await fixture();
  await expect(
    db.requestSuite.update({
      where: { requestId_suiteId: { requestId: req.id, suiteId: f.suite.id } },
      data: { suiteId: second.suite.id },
    }),
  ).rejects.toThrow();
  expect((await service.requestDetail(f.actor, req.id)).suiteIds).toEqual([
    f.suite.id,
  ]);
});
it("rejects parent dataset suite application environment remaps and removal of consumed suite links", async () => {
  const f = await workerFixture();
  const other = await fixture();
  const execution = await import("../src/features/execution/service");
  await execution.create(
    f.actor,
    {
      applicationId: f.app.id,
      suiteId: f.suite.id,
      environmentId: f.env.id,
      datasetIds: [f.data.id],
    },
    randomUUID(),
  );
  await expect(
    db.dataSet.update({
      where: { id: f.data.id },
      data: { applicationId: other.app.id, environmentId: other.env.id },
    }),
  ).rejects.toThrow();
  await expect(
    db.testSuite.update({
      where: { id: f.suite.id },
      data: { applicationId: other.app.id },
    }),
  ).rejects.toThrow();
  const segment = await db.segment.findFirstOrThrow({
    where: { id: { not: insuranceId } },
  });
  await expect(
    db.application.update({
      where: { id: f.app.id },
      data: { segmentId: segment.id },
    }),
  ).rejects.toThrow();
  await expect(
    db.environment.update({
      where: { id: f.env.id },
      data: { segmentId: segment.id },
    }),
  ).rejects.toThrow();
  await expect(
    db.dataSetSuite.deleteMany({ where: { datasetId: f.data.id } }),
  ).rejects.toThrow();
  expect((await service.detail(f.actor, f.data.id)).suiteIds).toEqual([
    f.suite.id,
  ]);
});

it.each([
  [" code: DATA-1 ", true],
  ["code:data", false],
  ["code:DATA-10", false],
  [" TYPE: reference ", true],
  ["type:Ref", false],
  ["type:Member", false],
  [" MEMBERS ", true],
  ["member", false],
  ["Reference", false],
  ["DATA-1", false],
])(
  "matches exact normalized requirement %s => %s",
  async (requirement, expected) => {
    const f = await fixture();
    const row = await service.create(
      f.actor,
      { ...f.input, requirementKeys: [" Members "] },
      randomUUID(),
    );
    const persisted = await db.dataSet.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(service.matches({ ...persisted, code: "DATA-1" }, requirement)).toBe(
      expected,
    );
  },
);
