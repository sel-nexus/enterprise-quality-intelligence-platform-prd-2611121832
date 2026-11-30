/** Verify all gate branches and recommendations against persisted PostgreSQL definitions. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/releases/service";
import * as schema from "../src/features/releases/schema";
import * as repo from "../src/features/releases/repository";
/** Create an independent release fixture with real owners and application. */
export async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Release fixture",
      segmentId: insuranceId,
    },
  });
  const input = {
    code: randomUUID(),
    name: "Measured release",
    applicationId: app.id,
    segmentId: insuranceId,
    ownerId: actor.userId,
    qeOwnerId: actor.userId,
    releaseDate: "2030-01-01T00:00:00Z",
    suiteIds: [],
  };
  const row = await service.create(actor, input, randomUUID());
  return { auth, actor, app, input, row };
}
it.each(schema.names)(
  "evaluates all thresholds for persisted %s",
  async (name) => {
    const f = await fixture();
    const g = f.row.gates.find((x) => x.name === name)!;
    const signal = {
      value: 100,
      numerator: 1,
      denominator: 1,
      source: "Measured fixture",
      records: [],
    };
    expect(service.gateResult(g, signal).status).toBe("Pass");
    expect(service.gateResult(g, { ...signal, value: 90 }).status).toBe(
      "Warning",
    );
    expect(service.gateResult(g, { ...signal, value: 20 }).status).toBe("Fail");
    expect(service.gateResult(g, { ...signal, value: null }).availability).toBe(
      "Unavailable",
    );
    expect(service.gateResult({ ...g, applicable: false }, signal).status).toBe(
      "Not Applicable",
    );
  },
);
it("persists unavailable full components and immutable reread history", async () => {
  const f = await fixture();
  const result = await service.evaluate(
    f.actor,
    f.row.id,
    { version: 1 },
    randomUUID(),
  );
  expect(result.recommendation).toBe("Blocked");
  expect(result.overallReadinessScore).toBeNull();
  expect(result.evaluations[0].results).toHaveLength(16);
  const reread = await service.detail(f.actor, f.row.id);
  expect(reread.evaluations[0].snapshot).toEqual(
    result.evaluations[0].snapshot,
  );
  await expect(
    db.evaluation.update({
      where: { id: reread.evaluations[0].id },
      data: { recommendation: "Ready" },
    }),
  ).rejects.toThrow();
  await expect(
    service.evaluate(f.actor, f.row.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
});
it("covers every recommendation priority without fabricating waivers", async () => {
  const f = await fixture();
  const g = f.row.gates[0];
  const pass = service.gateResult(g, {
    value: 100,
    numerator: 1,
    denominator: 1,
    source: "Measured",
    records: [],
  });
  expect(service.recommend([pass], 0, 100)).toBe("Ready");
  expect(service.recommend([{ ...pass, status: "Warning" }], 0, 90)).toBe(
    "Ready with Risk",
  );
  expect(service.recommend([{ ...pass, status: "Fail" }], 0, 20)).toBe(
    "Not Ready",
  );
  expect(
    service.recommend(
      [{ ...pass, status: "Fail", waiverEligible: true }],
      0,
      20,
    ),
  ).toBe("Waiver Required");
  expect(service.recommend([pass], 1, 100)).toBe("Blocked");
  expect(
    service.recommend([{ ...pass, availability: "Unavailable" }], 0, null),
  ).toBe("Blocked");
});
it("separates configure/evaluate grants and hides foreign scopes", async () => {
  const f = await fixture();
  const viewer = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: "Fixture",
        role: "Scoped",
        permissions: [{ resource: "releases", permission: "View" }],
      },
    ],
  };
  await expect(
    service.evaluate(viewer, f.row.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.gatePatch(
      viewer,
      f.row.gates[0].id,
      { version: 1, weight: 2 },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.detail({ ...viewer, scopes: [] }, f.row.id),
  ).rejects.toMatchObject({ status: 404 });
  expect((await service.list({ ...viewer, scopes: [] }, {})).total).toBe(0);
});
it("rejects rule injection invalid thresholds missing owners and foreign suites", async () => {
  const f = await fixture();
  await expect(
    service.gatePatch(
      f.actor,
      f.row.gates[0].id,
      { version: 1, rule: "eval(process.env)" },
      randomUUID(),
    ),
  ).rejects.toThrow();
  await expect(
    service.gatePatch(
      f.actor,
      f.row.gates[0].id,
      { version: 1, warningThreshold: 101 },
      randomUUID(),
    ),
  ).rejects.toThrow();
  await expect(
    service.create(
      f.actor,
      { ...f.input, code: randomUUID(), ownerId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    service.create(
      f.actor,
      { ...f.input, code: randomUUID(), suiteIds: [randomUUID()] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
});
it("rolls back domain and evaluation writes on audit failure", async () => {
  const f = await fixture();
  const invalidActor = { ...f.actor, userId: randomUUID() };
  await expect(
    service.evaluate(invalidActor, f.row.id, { version: 1 }, randomUUID()),
  ).rejects.toThrow();
  expect(
    (await db.release.findUniqueOrThrow({ where: { id: f.row.id } })).version,
  ).toBe(1);
  expect(await db.evaluation.count({ where: { releaseId: f.row.id } })).toBe(0);
});
it("captures configuration changes without mutating prior snapshots", async () => {
  const f = await fixture();
  const first = await service.evaluate(
    f.actor,
    f.row.id,
    { version: 1 },
    randomUUID(),
  );
  const gate = f.row.gates[0];
  await service.gatePatch(
    f.actor,
    gate.id,
    { version: 1, weight: 2, applicable: false },
    randomUUID(),
  );
  const second = await service.evaluate(
    f.actor,
    f.row.id,
    { version: (await service.detail(f.actor, f.row.id)).version },
    randomUUID(),
  );
  expect(
    second.evaluations[0].results.find((x) => x.gateId === gate.id)?.status,
  ).toBe("Not Applicable");
  expect(second.evaluations[1].snapshot).toEqual(first.evaluations[0].snapshot);
  await expect(
    service.gatePatch(
      f.actor,
      gate.id,
      { version: 1, weight: 3 },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
});

it("measures linked test evidence and rereads same-application foreign keys", async () => {
  const f = await fixture();
  const test = await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Release planned test",
      type: "SecurityTest",
      testingType: "Regression",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      createdById: f.actor.userId,
      priority: "Medium",
      status: "Active",
      automationStatus: "Automated",
      framework: "Vitest",
      coverageArea: "Release",
      portfolio: "Fixture",
      project: "Fixture",
      tags: [],
      evidenceRequirements: ["Report"],
      linkedReleaseId: f.row.id,
    },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Release suite",
      type: "RegressionSuite",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
      memberships: { create: { testId: test.id } },
    },
  });
  await service.patch(
    f.actor,
    f.row.id,
    { version: 1, suiteIds: [suite.id] },
    randomUUID(),
  );
  const row = await service.detail(f.actor, f.row.id);
  const input = await repo.transaction((tx) => repo.inputs(tx, row));
  expect(service.signals(row, input).planning.value).toBe(100);
  expect(service.signals(row, input).automation.value).toBe(0);
  expect(service.signals(row, input).evidence.value).toBe(0);
  expect(
    (await db.testCase.findUniqueOrThrow({ where: { id: test.id } }))
      .linkedReleaseId,
  ).toBe(f.row.id);
  const other = await db.application.create({
    data: { code: randomUUID(), name: "Foreign app", segmentId: insuranceId },
  });
  await expect(
    db.testCase.update({
      where: { id: test.id },
      data: { applicationId: other.id },
    }),
  ).rejects.toThrow();
  const foreignSuite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Foreign suite",
      type: "SmokeSuite",
      applicationId: other.id,
      ownerId: f.actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  await expect(
    service.patch(
      f.actor,
      f.row.id,
      { version: 2, suiteIds: [foreignSuite.id] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect((await service.detail(f.actor, f.row.id)).version).toBe(2);
});

it("persists Ready, Ready with Risk, Not Ready and Waiver Required under configured measured evidence", async () => {
  const f = await fixture();
  await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Planned active",
      type: "ManualTestCase",
      testingType: "Functional",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      createdById: f.actor.userId,
      priority: "Medium",
      status: "Active",
      automationStatus: "Manual",
      framework: "",
      coverageArea: "Fixture",
      portfolio: "Fixture",
      project: "Fixture",
      tags: [],
      evidenceRequirements: [],
      linkedReleaseId: f.row.id,
    },
  });
  await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Planned draft",
      type: "ManualTestCase",
      testingType: "Functional",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      createdById: f.actor.userId,
      priority: "Medium",
      status: "Draft",
      automationStatus: "Manual",
      framework: "",
      coverageArea: "Fixture",
      portfolio: "Fixture",
      project: "Fixture",
      tags: [],
      evidenceRequirements: [],
      linkedReleaseId: f.row.id,
    },
  });
  const planning = f.row.gates.find((x) => x.rule === "planning")!;
  for (const gate of f.row.gates.filter((x) => x.rule !== "planning"))
    await service.gatePatch(
      f.actor,
      gate.id,
      { version: 1, applicable: false },
      randomUUID(),
    );
  let g = await service.gatePatch(
    f.actor,
    planning.id,
    { version: 1, passThreshold: 50, warningThreshold: 40 },
    randomUUID(),
  );
  let row = await service.evaluate(
    f.actor,
    f.row.id,
    { version: (await service.detail(f.actor, f.row.id)).version },
    randomUUID(),
  );
  expect(row.recommendation).toBe("Ready");
  expect(row.overallReadinessScore).toBe(50);
  g = await service.gatePatch(
    f.actor,
    planning.id,
    { version: g.version, passThreshold: 100, warningThreshold: 40 },
    randomUUID(),
  );
  row = await service.evaluate(
    f.actor,
    f.row.id,
    { version: (await service.detail(f.actor, f.row.id)).version },
    randomUUID(),
  );
  expect(row.recommendation).toBe("Ready with Risk");
  g = await service.gatePatch(
    f.actor,
    planning.id,
    { version: g.version, warningThreshold: 80 },
    randomUUID(),
  );
  row = await service.evaluate(
    f.actor,
    f.row.id,
    { version: (await service.detail(f.actor, f.row.id)).version },
    randomUUID(),
  );
  expect(row.recommendation).toBe("Not Ready");
  await service.gatePatch(
    f.actor,
    planning.id,
    { version: g.version, waiverEligible: true },
    randomUUID(),
  );
  row = await service.evaluate(
    f.actor,
    f.row.id,
    { version: (await service.detail(f.actor, f.row.id)).version },
    randomUUID(),
  );
  expect(row.recommendation).toBe("Waiver Required");
  const reread = await db.release.findUniqueOrThrow({
    where: { id: f.row.id },
  });
  expect(reread.recommendation).toBe("Waiver Required");
  expect(await db.evaluation.count({ where: { releaseId: f.row.id } })).toBe(4);
});

/** Create persisted planned assets without an execution or synthetic healthy score. */
async function planned(f: Awaited<ReturnType<typeof fixture>>, linked = true) {
  return db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Integrity planned",
      type: "ManualTestCase",
      testingType: "Functional",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      createdById: f.actor.userId,
      priority: "Medium",
      status: "Active",
      automationStatus: "Manual",
      framework: "",
      coverageArea: "Fixture",
      portfolio: "Fixture",
      project: "Fixture",
      tags: [],
      evidenceRequirements: [],
      linkedReleaseId: linked ? f.row.id : null,
    },
  });
}
/** Read measured evidence through the actual release transaction. */
async function measured(f: Awaited<ReturnType<typeof fixture>>) {
  const row = await service.detail(f.actor, f.row.id);
  const input = await repo.transaction((tx) => repo.inputs(tx, row));
  return service.signals(row, input);
}
it("uses suite-side links and counts uncovered stories and requirements, not tests", async () => {
  const f = await fixture();
  const test = await planned(f, false);
  const base = {
    applicationId: f.app.id,
    ownerId: f.actor.userId,
    portfolio: "Fixture",
    project: "Fixture",
    squad: "Fixture",
    sprint: "1",
    pi: 1,
    status: "New",
    description: "Fixture",
    acceptanceCriteria: "Fixture",
  };
  const requirement = await db.requirement.create({
    data: { ...base, code: randomUUID(), name: "Covered requirement" },
  });
  const uncovered = await db.requirement.create({
    data: { ...base, code: randomUUID(), name: "Uncovered requirement" },
  });
  const story = await db.story.create({
    data: {
      ...base,
      code: randomUUID(),
      name: "Covered story",
      requirementId: requirement.id,
      storyPoints: 1,
      automationBacklog: false,
    },
  });
  await db.story.create({
    data: {
      ...base,
      code: randomUUID(),
      name: "Uncovered story",
      requirementId: uncovered.id,
      storyPoints: 1,
      automationBacklog: false,
    },
  });
  await db.testCase.update({
    where: { id: test.id },
    data: { linkedStoryId: story.id },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Suite-side link",
      type: "SmokeSuite",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [f.row.id],
      memberships: { create: { testId: test.id } },
    },
  });
  expect(
    await db.releaseSuite.count({
      where: { releaseId: f.row.id, suiteId: suite.id },
    }),
  ).toBe(1);
  let m = await measured(f);
  expect(m.planning.denominator).toBe(1);
  expect(m.coverage).toMatchObject({ numerator: 2, denominator: 4, value: 50 });
  await planned(f);
  m = await measured(f);
  expect(m.planning.denominator).toBe(2);
  expect(m.coverage.value).toBe(50);
  await db.testCase.update({
    where: { id: test.id },
    data: { status: "Draft" },
  });
  expect((await measured(f)).coverage.value).toBe(0);
});
it("synchronizes relation inserts deletes and parent remaps and rejects foreign suites", async () => {
  const f = await fixture();
  const other = await fixture();
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Sync fixture",
      type: "SmokeSuite",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  await db.releaseSuite.create({
    data: { releaseId: f.row.id, suiteId: suite.id },
  });
  expect(
    (await db.testSuite.findUniqueOrThrow({ where: { id: suite.id } }))
      .linkedReleaseIds,
  ).toEqual([f.row.id]);
  const second = await service.create(
    f.actor,
    { ...f.input, code: randomUUID() },
    randomUUID(),
  );
  await db.releaseSuite.update({
    where: { releaseId_suiteId: { releaseId: f.row.id, suiteId: suite.id } },
    data: { releaseId: second.id },
  });
  expect(
    (await db.testSuite.findUniqueOrThrow({ where: { id: suite.id } }))
      .linkedReleaseIds,
  ).toEqual([second.id]);
  await expect(
    db.testSuite.update({
      where: { id: suite.id },
      data: { applicationId: other.app.id },
    }),
  ).rejects.toThrow();
  await expect(
    db.testSuite.update({
      where: { id: suite.id },
      data: { linkedReleaseIds: [other.row.id] },
    }),
  ).rejects.toThrow();
  await db.releaseSuite.delete({
    where: { releaseId_suiteId: { releaseId: second.id, suiteId: suite.id } },
  });
  expect(
    (await db.testSuite.findUniqueOrThrow({ where: { id: suite.id } }))
      .linkedReleaseIds,
  ).toEqual([]);
});
it("rejects cross-release gate results even between releases of the same application", async () => {
  const f = await fixture();
  const other = await service.create(
    f.actor,
    { ...f.input, code: randomUUID() },
    randomUUID(),
  );
  const evaluated = await service.evaluate(
    f.actor,
    f.row.id,
    { version: f.row.version },
    randomUUID(),
  );
  const result = evaluated.evaluations[0].results[0];
  await expect(
    db.$executeRaw`INSERT INTO gate_results(id,evaluation_id,release_id,gate_id,gate_version,status,availability,value,reason,definition,evidence) VALUES(${randomUUID()}::uuid,${evaluated.evaluations[0].id}::uuid,${f.row.id}::uuid,${other.gates[0].id}::uuid,1,'Pass','Measured',100,'corrupt','{}','{}')`,
  ).rejects.toThrow();
  await expect(
    db.$executeRaw`INSERT INTO gate_results(id,evaluation_id,release_id,gate_id,gate_version,status,availability,value,reason,definition,evidence) VALUES(${randomUUID()}::uuid,${evaluated.evaluations[0].id}::uuid,${other.id}::uuid,${other.gates[0].id}::uuid,1,'Pass','Measured',100,'corrupt','{}','{}')`,
  ).rejects.toThrow();
  await expect(
    db.gateResult.update({
      where: { id: result.id },
      data: { status: "Pass" },
    }),
  ).rejects.toThrow();
  await expect(
    db.gateDefinition.update({
      where: { id: other.gates[0].id },
      data: { releaseId: f.row.id, version: 2 },
    }),
  ).rejects.toThrow();
});
it("captures every unevaluated edit immutably, invalidates cached summaries and rejects stale evaluation", async () => {
  const f = await fixture();
  await planned(f);
  for (const g of f.row.gates.filter((g) => g.rule !== "planning"))
    await service.gatePatch(
      f.actor,
      g.id,
      { version: 1, applicable: false },
      randomUUID(),
    );
  let row = await service.detail(f.actor, f.row.id);
  row = await service.evaluate(
    f.actor,
    row.id,
    { version: row.version },
    randomUUID(),
  );
  expect(row.recommendation).toBe("Ready");
  const before = row.evaluations[0].snapshot;
  const g = f.row.gates.find((g) => g.rule === "planning")!;
  await service.gatePatch(
    f.actor,
    g.id,
    { version: 1, weight: 2 },
    randomUUID(),
  );
  const edited = await service.detail(f.actor, row.id);
  expect(edited.overallReadinessScore).toBeNull();
  expect(edited.recommendation).toBe("Blocked");
  expect(edited.qualityGateStatus).toBe("Unavailable");
  await expect(
    service.evaluate(f.actor, row.id, { version: row.version }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await service.gatePatch(
    f.actor,
    g.id,
    { version: 2, weight: 3 },
    randomUUID(),
  );
  const history = await db.gateConfigHistory.findMany({
    where: { gateId: g.id },
    orderBy: { version: "asc" },
  });
  expect(history.map((x) => x.version)).toEqual([1, 2, 3]);
  expect(history.map((x) => (x.snapshot as { weight: number }).weight)).toEqual(
    [1, 2, 3],
  );
  await expect(
    db.gateConfigHistory.delete({
      where: { gateId_version: { gateId: g.id, version: 2 } },
    }),
  ).rejects.toThrow();
  row = await service.detail(f.actor, row.id);
  row = await service.evaluate(
    f.actor,
    row.id,
    { version: row.version },
    randomUUID(),
  );
  expect(row.recommendation).toBe("Ready");
  expect(row.evaluations[1].snapshot).toEqual(before);
  row = await service.patch(
    f.actor,
    row.id,
    { version: row.version, name: "Changed config" },
    randomUUID(),
  );
  expect(row.overallReadinessScore).toBeNull();
});

it("reuses recursive readiness and current-owner requirement matching after revocation and dependency incident", async () => {
  const f = await fixture();
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Test Data Engineer" },
  });
  const owner = await db.user.create({
    data: {
      email: randomUUID() + "@eqip.example",
      name: "Scoped data owner",
      status: "Active",
      roleId: role.id,
      passwordHash: "fixture-not-a-login",
    },
  });
  const scope = await db.userScope.create({
    data: {
      userId: owner.id,
      roleId: role.id,
      segmentId: insuranceId,
      applicationId: f.app.id,
    },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Data requirement suite",
      type: "SmokeSuite",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: ["reference"],
      linkedReleaseIds: [f.row.id],
    },
  });
  const envData = {
    code: randomUUID(),
    name: "Root QA",
    type: "QA",
    segmentId: insuranceId,
    ownerId: f.actor.userId,
    availabilityStatus: "Available",
    healthStatus: "Healthy",
    activeUsers: 0,
    capacity: 10,
    lastRefreshDate: new Date(),
    dataRefreshStatus: "Current",
  };
  const root = await db.environment.create({
    data: { ...envData, applications: { create: { applicationId: f.app.id } } },
  });
  const dependency = await db.environment.create({
    data: {
      ...envData,
      code: randomUUID(),
      name: "Dependency QA",
      applications: { create: { applicationId: f.app.id } },
    },
  });
  await db.environmentDependency.create({
    data: { environmentId: root.id, dependencyId: dependency.id },
  });
  const data = {
    code: randomUUID(),
    name: "Matched data",
    applicationId: f.app.id,
    segmentId: insuranceId,
    environmentId: root.id,
    ownerId: owner.id,
    dataType: "Reference",
    sourceSystem: "Synthetic",
    sensitivity: "Internal",
    synthetic: true,
    expirationDate: new Date(Date.now() + 86400000),
    refreshDate: new Date(),
    provisioningStatus: "Available",
    outcomeDigest: "synthetic-fixture",
    recordCount: 10,
    requirementKeys: ["reference"],
  };
  await db.dataSet.create({
    data: { ...data, suites: { create: { suiteId: suite.id } } },
  });
  await db.dataSet.create({
    data: {
      ...data,
      code: randomUUID(),
      environmentId: dependency.id,
      suites: { create: { suiteId: suite.id } },
    },
  });
  let m = await measured(f);
  expect(m.environment.value).toBe(100);
  expect(m.data.value).toBe(100);
  await db.userScope.delete({ where: { id: scope.id } });
  m = await measured(f);
  expect(m.data.value).toBe(0);
  expect(m.environment.value).toBe(0);
  await db.userScope.create({
    data: {
      userId: owner.id,
      roleId: role.id,
      segmentId: insuranceId,
      applicationId: f.app.id,
    },
  });
  await db.environment.update({
    where: { id: dependency.id },
    data: {
      incidentHistory: [
        {
          code: randomUUID(),
          summary: "Outage",
          status: "Open",
          occurredAt: new Date().toISOString(),
          resolvedAt: null,
        },
      ],
    },
  });
  m = await measured(f);
  expect(m.data.value).toBe(100);
  expect(m.environment.value).toBe(0);
  const row = await service.detail(f.actor, f.row.id);
  const inputs = await repo.transaction((tx) => repo.inputs(tx, row));
  expect(
    inputs.environmentFindings.find((x) => x.id === root.id)?.issues,
  ).toContain("Dependency not ready");
});
it("retains current release environment mappings and rejects application segment moves through service and DB", async () => {
  const f = await fixture();
  const segment = await db.segment.findFirstOrThrow({
    where: { id: { not: insuranceId } },
  });
  const applications = await import("../src/features/applications/service");
  await expect(
    applications.patchApplication(
      f.actor,
      f.app.id,
      { version: 1, segmentId: segment.id },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    db.application.update({
      where: { id: f.app.id },
      data: { segmentId: segment.id },
    }),
  ).rejects.toThrow();
  await expect(
    db.release.update({
      where: { id: f.row.id },
      data: { segmentId: segment.id },
    }),
  ).rejects.toThrow();
  const env = await db.environment.create({
    data: {
      code: randomUUID(),
      name: "Retained release env",
      type: "QA",
      segmentId: insuranceId,
      ownerId: f.actor.userId,
      availabilityStatus: "Available",
      healthStatus: "Healthy",
      capacity: 10,
      dataRefreshStatus: "Current",
      applications: { create: { applicationId: f.app.id } },
    },
  });
  await db.environment.update({
    where: { id: env.id },
    data: { currentReleaseId: f.row.id },
  });
  await expect(
    db.applicationEnvironment.delete({
      where: {
        applicationId_environmentId: {
          applicationId: f.app.id,
          environmentId: env.id,
        },
      },
    }),
  ).rejects.toThrow();
  await expect(
    db.environment.update({
      where: { id: env.id },
      data: { segmentId: segment.id },
    }),
  ).rejects.toThrow();
  expect(
    await db.applicationEnvironment.count({
      where: { applicationId: f.app.id, environmentId: env.id },
    }),
  ).toBe(1);
});

it("suite service replaces authoritative release links and invalidates removed release summaries", async () => {
  const f = await fixture();
  await planned(f);
  const repository = await import("../src/features/repository/service");
  const suite = await repository.writeSuite(
    f.actor,
    {
      code: randomUUID(),
      name: "Service linked suite",
      type: "SmokeSuite",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      testIds: [],
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [f.row.id],
    },
    randomUUID(),
  );
  expect(suite.linkedReleaseIds).toEqual([f.row.id]);
  expect(
    (await service.detail(f.actor, f.row.id)).suites.map((x) => x.suiteId),
  ).toContain(suite.id);
  for (const g of f.row.gates.filter((g) => g.rule !== "planning"))
    await service.gatePatch(
      f.actor,
      g.id,
      { version: 1, applicable: false },
      randomUUID(),
    );
  let row = await service.detail(f.actor, f.row.id);
  row = await service.evaluate(
    f.actor,
    row.id,
    { version: row.version },
    randomUUID(),
  );
  expect(row.recommendation).toBe("Ready");
  const edited = await repository.writeSuite(
    f.actor,
    { version: suite.version, linkedReleaseIds: [] },
    randomUUID(),
    suite.id,
  );
  expect(edited.linkedReleaseIds).toEqual([]);
  expect(
    await db.releaseSuite.count({
      where: { releaseId: f.row.id, suiteId: suite.id },
    }),
  ).toBe(0);
  expect(
    (await service.detail(f.actor, row.id)).overallReadinessScore,
  ).toBeNull();
});

it("deduplicates current governance reviewers and excludes approvals after current grant revocation",async()=>{
 const f=await fixture(); const governance=await import("../src/features/governance/service"); const auth=await login({email:"reviewer@eqip.example",password:config.DEV_PASSWORD},undefined,randomUUID()); const reviewer=(await resolveSession(auth.token)).actor;
 for(let i=0;i<2;i++){const a=await governance.create(f.actor,"approvals",{code:randomUUID(),name:"Duplicate reviewer",segmentId:insuranceId,applicationId:f.app.id,releaseId:f.row.id,reviewerId:reviewer.userId,justification:"Review",expiresAt:"2035-01-01T00:00:00Z"},randomUUID());await governance.decide(reviewer,"approvals",a.id,{version:1,decision:"Approved",reason:"Reviewed"},randomUUID());}
 const current=await service.detail(f.actor,f.row.id); const input=await repo.transaction(tx=>repo.inputs(tx,current)); expect(service.signals({...current,requiredApprovals:2},input).approvals.value).toBe(50);
 const role=await db.role.findUniqueOrThrow({where:{name:"Release Manager"}}); const grant=await db.rolePermission.findFirstOrThrow({where:{roleId:role.id,resource:"governance",permission:"Approve"}}); await db.rolePermission.deleteMany({where:grant});
 try { const changed=await repo.transaction(tx=>repo.inputs(tx,current));expect(service.signals({...current,requiredApprovals:2},changed).approvals.value).toBe(0); }
 finally {await db.rolePermission.create({data:grant});}
});
