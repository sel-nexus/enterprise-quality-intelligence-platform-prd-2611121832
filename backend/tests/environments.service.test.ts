/** Verify policy and transaction behavior against isolated PostgreSQL. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import {
  insuranceId,
  seedEnvironments,
  syntheticAssetApps,
  syntheticAppMarker,
} from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/environments/service";
import * as repository from "../src/features/environments/repository";
/** Create independently owned resource and scoped authenticated fixture. */
async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Environment fixture",
      segmentId: insuranceId,
    },
  });
  const input = {
    code: randomUUID(),
    name: "Environment fixture QA",
    type: "QA",
    segmentId: insuranceId,
    ownerId: actor.userId,
    applicationIds: [app.id],
    availabilityStatus: "Available",
    healthStatus: "Healthy",
    currentReleaseId: null,
    activeUsers: 2,
    capacity: 10,
    maintenanceWindows: [],
    lastRefreshDate: new Date(Date.now() - 10000).toISOString(),
    dataRefreshStatus: "Current",
    dependencyIds: [],
    monitoringLink: "https://simulation.example/environments",
    monitoringSimulated: true,
    incidentHistory: [],
  };
  const row = await service.create(actor, input, randomUUID());
  await db.dataSet.create({data:{code:randomUUID(),name:"Environment test reference",applicationId:app.id,segmentId:insuranceId,environmentId:row.id,ownerId:actor.userId,dataType:"Reference",sourceSystem:"Synthetic",sensitivity:"Internal",synthetic:true,expirationDate:new Date(Date.now()+86400000),refreshDate:new Date(),provisioningStatus:"Available",outcomeDigest:"synthetic-fixture",recordCount:10}});
  return { actor, input, row, app };
}
/** Construct a future exclusive half-open booking. */
function booking(f: Awaited<ReturnType<typeof fixture>>, offset = 0) {
  return {
    environmentId: f.row.id,
    applicationId: f.app.id,
    ownerId: f.actor.userId,
    users: 3,
    startTime: new Date(Date.now() + 3600000 + offset).toISOString(),
    endTime: new Date(Date.now() + 7200000 + offset).toISOString(),
    purpose: "Synthetic service test",
    version: f.row.version,
  };
}
it("persists full fields and versioned readiness then rereads", async () => {
  const f = await fixture();
  const result = await service.readiness(
    f.actor,
    f.row.id,
    { version: 1 },
    randomUUID(),
  );
  expect(result.status).toBe("Ready");
  expect((await service.detail(f.actor, f.row.id)).readiness[0].id).toBe(
    result.id,
  );
  const edited = await service.patch(
    f.actor,
    f.row.id,
    { version: 1, healthStatus: "Degraded" },
    randomUUID(),
  );
  expect(edited.version).toBe(2);
  expect(
    (await service.readiness(f.actor, f.row.id, { version: 2 }, randomUUID()))
      .status,
  ).toBe("NotReady");
  await expect(
    service.readiness(f.actor, f.row.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
});
it("serializes simultaneous reservations and permits exact adjacent boundaries", async () => {
  const f = await fixture(),
    body = booking(f);
  const results = await Promise.allSettled([
    service.reserve(f.actor, body, randomUUID()),
    service.reserve(f.actor, body, randomUUID()),
  ]);
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((x) => x.status === "rejected")).toHaveLength(1);
  expect(
    await db.reservation.count({ where: { environmentId: f.row.id } }),
  ).toBe(1);
  await service.reserve(
    f.actor,
    {
      ...body,
      startTime: body.endTime,
      endTime: new Date(+new Date(body.endTime) + 3600000).toISOString(),
    },
    randomUUID(),
  );
  expect(
    await db.reservation.count({ where: { environmentId: f.row.id } }),
  ).toBe(2);
});
it("rolls back resource and reservation writes when their audit transaction fails", async () => {
  const f = await fixture();
  const invalidActor = { ...f.actor, userId: randomUUID() };
  const code = randomUUID();
  await expect(
    service.create(invalidActor, { ...f.input, code }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  expect(await db.environment.findUnique({ where: { code } })).toBeNull();
  await expect(
    service.reserve(invalidActor, booking(f), randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await db.reservation.count({ where: { environmentId: f.row.id } }),
  ).toBe(0);
});
it("rejects capacity, maintenance and stale reservations without persisting or auditing", async () => {
  const f = await fixture(),
    body = booking(f);
  const before = await db.auditEvent.count();
  await expect(
    service.reserve(f.actor, { ...body, users: 9 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.reserve(f.actor, { ...body, version: 99 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await service.patch(
    f.actor,
    f.row.id,
    {
      version: 1,
      maintenanceWindows: [
        { startTime: body.startTime, endTime: body.endTime, reason: "Refresh" },
      ],
    },
    randomUUID(),
  );
  await expect(
    service.reserve(f.actor, { ...body, version: 2 }, randomUUID()),
  ).rejects.toMatchObject({ code: "MAINTENANCE_CONFLICT" });
  expect(
    await db.reservation.count({ where: { environmentId: f.row.id } }),
  ).toBe(0);
  expect(await db.auditEvent.count()).toBe(before + 1);
});
it("preserves reservation history and forbids removing its mapping", async () => {
  const f = await fixture();
  const item = await service.reserve(f.actor, booking(f), randomUUID());
  const other = await db.application.create({
    data: { code: randomUUID(), name: "Second app", segmentId: insuranceId },
  });
  await expect(
    service.patch(
      f.actor,
      f.row.id,
      { version: 1, applicationIds: [other.id] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  const cancelled = await service.cancel(
    f.actor,
    item.id,
    { version: 1 },
    randomUUID(),
  );
  expect(cancelled.status).toBe("Cancelled");
  expect(
    (await db.reservation.findUniqueOrThrow({ where: { id: item.id } }))
      .version,
  ).toBe(2);
  await expect(
    service.cancel(f.actor, item.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
});
it("rejects dependency cycles and persists dependency readiness findings", async () => {
  const f = await fixture();
  const second = await service.create(
    f.actor,
    { ...f.input, code: randomUUID(), dependencyIds: [f.row.id] },
    randomUUID(),
  );
  await db.dataSet.create({data:{code:randomUUID(),name:"Dependency reference",applicationId:f.app.id,segmentId:insuranceId,environmentId:second.id,ownerId:f.actor.userId,dataType:"Reference",sourceSystem:"Synthetic",sensitivity:"Internal",synthetic:true,expirationDate:new Date(Date.now()+86400000),refreshDate:new Date(),provisioningStatus:"Available",outcomeDigest:"synthetic-fixture",recordCount:10}});
  await expect(
    service.patch(
      f.actor,
      f.row.id,
      { version: 1, dependencyIds: [second.id] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ code: "DEPENDENCY_CYCLE" });
  await service.patch(
    f.actor,
    f.row.id,
    { version: 1, healthStatus: "Unhealthy" },
    randomUUID(),
  );
  expect(
    (await service.readiness(f.actor, second.id, { version: 1 }, randomUUID()))
      .findings,
  ).toMatchObject({ issues: ["Dependency not ready"] });
});
it("detects incidents, absent data, exhaustion and active maintenance as not ready", async () => {
  const f = await fixture();
  const now = new Date();
  const row = await service.patch(
    f.actor,
    f.row.id,
    {
      version: 1,
      activeUsers: 10,
      lastRefreshDate: null,
      dataRefreshStatus: "Failed",
      incidentHistory: [
        {
          code: "SIM-1",
          summary: "Synthetic issue",
          status: "Open",
          occurredAt: new Date(+now - 2000).toISOString(),
          resolvedAt: null,
        },
      ],
      maintenanceWindows: [
        {
          startTime: new Date(+now - 1000).toISOString(),
          endTime: new Date(+now + 60000).toISOString(),
          reason: "Refresh",
        },
      ],
    },
    randomUUID(),
  );
  expect(
    service.findings(
      await repository.transaction((tx) =>
        repository.find(tx, f.actor, row.id).then((x) => x!),
      ),
    ),
  ).toEqual(
    expect.arrayContaining([
      "Open incident",
      "Data refresh not current",
      "Capacity exhausted",
      "Maintenance active",
    ]),
  );
});
it("enforces database FKs, checks and mapping relationships", async () => {
  const f = await fixture();
  await expect(
    db.environment.update({ where: { id: f.row.id }, data: { capacity: 0 } }),
  ).rejects.toBeDefined();
  await expect(
    db.environment.update({
      where: { id: f.row.id },
      data: { healthStatus: "Perfect" },
    }),
  ).rejects.toBeDefined();
  await expect(
    db.reservation.create({
      data: {
        ...booking(f),
        version: 1,
        startTime: new Date(),
        endTime: new Date(),
        applicationId: randomUUID(),
      },
    }),
  ).rejects.toBeDefined();
  expect(
    (await db.environment.findUniqueOrThrow({ where: { id: f.row.id } }))
      .capacity,
  ).toBe(10);
});
it("validates real mapped environment IDs for execution planning", async () => {
  const f = await fixture();
  expect(
    (
      await repository.transaction((tx) =>
        service.planning(tx, f.actor, f.row.id, f.app.id),
      )
    ).id,
  ).toBe(f.row.id);
  await expect(
    repository.transaction((tx) =>
      service.planning(tx, f.actor, f.row.id, randomUUID()),
    ),
  ).rejects.toMatchObject({ status: 422 });
  await service.patch(
    f.actor,
    f.row.id,
    { version: 1, healthStatus: "Unknown" },
    randomUUID(),
  );
  await expect(
    repository.transaction((tx) =>
      service.planning(tx, f.actor, f.row.id, f.app.id),
    ),
  ).rejects.toMatchObject({ status: 409 });
});
it("seed inserts only positively identified owned applications and preserves environment edits", async () => {
  for (const app of syntheticAssetApps)
    await db.application.upsert({
      where: { id: app.id },
      update: {},
      create: {
        ...app,
        segmentId: insuranceId,
        description: syntheticAppMarker,
      },
    });
  await db.$transaction(seedEnvironments);
  const env = await db.environment.findUniqueOrThrow({
    where: { code: syntheticAssetApps[0].code + "-QA-ENV" },
  });
  await db.environment.update({
    where: { id: env.id },
    data: { name: "User edited environment" },
  });
  const count = await db.environment.count();
  await db.$transaction(seedEnvironments);
  expect(await db.environment.count()).toBe(count);
  expect(
    (await db.environment.findUniqueOrThrow({ where: { id: env.id } })).name,
  ).toBe("User edited environment");
});

it("uses chronological offset instants rather than lexical time comparisons", async () => {
  const f = await fixture();
  const start = new Date(Date.now() + 86400000);
  const end = new Date(+start + 3600000);
  const shifted = new Date(+start + 7200000)
    .toISOString()
    .replace("Z", "+02:00");
  const item = await service.reserve(
    f.actor,
    { ...booking(f), startTime: shifted, endTime: end.toISOString() },
    randomUUID(),
  );
  expect(item.startTime.toISOString()).toBe(start.toISOString());
  expect(item.endTime.toISOString()).toBe(end.toISOString());
});
it("denies cancellation by a non-owner even with Edit and preserves the booking", async () => {
  const f = await fixture();
  const item = await service.reserve(f.actor, booking(f), randomUUID());
  const reader = await db.user.findUniqueOrThrow({
    where: { email: "reader@eqip.example" },
  });
  const other = {
    ...f.actor,
    userId: reader.id,
    platformAdmin: false,
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: f.app.name,
        role: "Environment Manager",
        permissions: ["View", "Edit"].map((permission) => ({
          resource: "environments",
          permission,
        })),
      },
    ],
  };
  await expect(
    service.cancel(other, item.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    (await db.reservation.findUniqueOrThrow({ where: { id: item.id } })).status,
  ).toBe("Reserved");
});

it("persists mapped execution and schedule UUID FKs without discarding descriptive metadata", async () => {
  const f = await fixture();
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Environment seam suite",
      type: "SmokeSuite",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  const execution = await db.execution.create({
    data: {
      suiteId: suite.id,
      applicationId: f.app.id,
      segmentId: insuranceId,
      actorId: f.actor.userId,
      environmentId: f.row.id,
      triggerType: "Manual",
      browser: "None",
      testingType: "API",
      businessUnit: "",
      vp: "",
      squad: "",
      buildNumber: "1",
      commitId: "",
      description: "Preserved descriptive environment metadata",
      scenario: "passed",
    },
  });
  expect(
    (await db.execution.findUniqueOrThrow({ where: { id: execution.id } }))
      .environmentId,
  ).toBe(f.row.id);
  await expect(
    db.execution.update({
      where: { id: execution.id },
      data: { environmentId: randomUUID() },
    }),
  ).rejects.toBeDefined();
  const schedule = await db.schedule.create({
    data: {
      name: "Mapped environment schedule",
      applicationId: f.app.id,
      suiteId: suite.id,
      ownerId: f.actor.userId,
      environment: "Legacy QA label",
      environmentId: f.row.id,
      frequency: "Once",
      timezone: "UTC",
      startTime: new Date(Date.now() + 3600000),
      triggerType: "Automated",
      notificationRules: [],
      failureHandling: "Continue",
      retryLimit: 0,
      retryDelayMs: 1000,
      status: "Disabled",
    },
  });
  const reread = await db.schedule.findUniqueOrThrow({
    where: { id: schedule.id },
  });
  expect(reread.environment).toBe("Legacy QA label");
  expect(reread.environmentId).toBe(f.row.id);
});

it("database exclusion rejects direct overlapping inserts and updates but accepts adjacent and cancelled windows", async () => {
  const f = await fixture();
  const { version, ...body } = booking(f);
  const data = { ...body, startTime: new Date(body.startTime), endTime: new Date(body.endTime) };
  const first = await db.reservation.create({ data });
  await expect(db.reservation.create({ data })).rejects.toBeDefined();
  const adjacent = await db.reservation.create({ data: { ...data, startTime: data.endTime, endTime: new Date(+data.endTime + 3600000) } });
  await expect(db.reservation.update({ where: { id: adjacent.id }, data: { startTime: data.startTime } })).rejects.toBeDefined();
  const cancelled = await db.reservation.create({ data: { ...data, status: "Cancelled" } });
  await expect(db.reservation.update({ where: { id: cancelled.id }, data: { status: "Reserved" } })).rejects.toBeDefined();
  expect(await db.reservation.count({ where: { environmentId: f.row.id, status: "Reserved" } })).toBe(2);
  expect(first.startTime).toEqual(data.startTime);
});
it("recursive readiness detects a grandchild incident and protects against direct database cycles", async () => {
  const f = await fixture();
  const child = await service.create(f.actor, { ...f.input, code: randomUUID(), dependencyIds: [f.row.id] }, randomUUID());
  const root = await service.create(f.actor, { ...f.input, code: randomUUID(), dependencyIds: [child.id] }, randomUUID());
  await service.patch(f.actor, f.row.id, { version: 1, dataRefreshStatus: "Failed" }, randomUUID());
  await db.dataSet.create({data:{code:randomUUID(),name:"Root reference",applicationId:f.app.id,segmentId:insuranceId,environmentId:root.id,ownerId:f.actor.userId,dataType:"Reference",sourceSystem:"Synthetic",sensitivity:"Internal",synthetic:true,expirationDate:new Date(Date.now()+86400000),refreshDate:new Date(),provisioningStatus:"Available",outcomeDigest:"synthetic-fixture",recordCount:10}});
  const result = await service.readiness(f.actor, root.id, { version: 1 }, randomUUID());
  expect(result).toMatchObject({ status: "NotReady", findings: { issues: ["Dependency not ready"], datasetStatus: "Ready" } });
  await db.environment.update({ where: { id: f.row.id }, data: { dataRefreshStatus: "Current" } });
  await db.environmentDependency.create({ data: { environmentId: f.row.id, dependencyId: root.id } });
  expect((await service.readiness(f.actor, root.id, { version: 1 }, randomUUID())).status).toBe("NotReady");
});
