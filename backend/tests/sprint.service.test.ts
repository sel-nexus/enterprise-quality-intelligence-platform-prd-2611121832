/** Exercise persisted coverage, links, permission branches and empty denominators. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import {
  seedSprint,
  syntheticAssetApps,
  syntheticAppMarker,
  insuranceId,
} from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/sprint/service";
import * as repository from "../src/features/repository/service";
/** Prepare a distinct scoped fixture using a real authenticated actor. */
async function fixture() {
  const session = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(session.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Sprint fixture",
      segmentId: insuranceId,
    },
  });
  const base = {
    code: randomUUID(),
    name: "Sprint story",
    description: "Synthetic",
    applicationId: app.id,
    ownerId: actor.userId,
    portfolio: "CTO",
    project: "Demo",
    squad: "Squad",
    sprint: "Sprint 6",
    pi: 6,
    status: "InProgress",
    synthetic: true,
    acceptanceCriteria: "Contract",
    requirementId: null,
    jiraKey: null,
    storyPoints: 3,
    automationBacklog: true,
  };
  return { actor, app, base };
}
it("classifies non-overlapping story categories and requeries links and defect totals", async () => {
  const { actor, app, base } = await fixture();
  const story = await service.write(actor, "stories", base, randomUUID());
  let quality = await service.quality(actor, { applicationId: app.id });
  expect(quality.categories.noTests).toBe(1);
  expect(quality.inSprintAutomationRate).toBeNull();
  const input = {
    code: randomUUID(),
    name: "Linked",
    type: "ApiTest",
    testingType: "API",
    applicationId: app.id,
    ownerId: actor.userId,
    priority: "Medium",
    status: "Active",
    automationStatus: "Automated",
    framework: "Vitest",
    coverageArea: "Demo",
    portfolio: "CTO",
    project: "Demo",
    tags: [],
    evidenceRequirements: [],
    linkedRequirementId: null,
    linkedStoryId: story.id,
    linkedReleaseId: null,
  };
  const test = await repository.createTest(actor, input, randomUUID());
  quality = await service.quality(actor, { applicationId: app.id });
  expect(quality.categories).toEqual({
    automatedOnly: 1,
    noTests: 0,
    manual: 0,
    other: 0,
  });
  expect(quality.uniqueLinkedTests).toBe(1);
  expect(quality.inSprintAutomationRate).toBe(100);
  await repository.patchTest(
    actor,
    test.id,
    { version: 1, automationStatus: "NotFeasible" },
    randomUUID(),
  );
  expect(
    (await service.quality(actor, { applicationId: app.id })).categories.other,
  ).toBe(1);
  await repository.patchTest(
    actor,
    test.id,
    { version: 2, automationStatus: "Manual" },
    randomUUID(),
  );
  expect(
    (await service.quality(actor, { applicationId: app.id })).categories.manual,
  ).toBe(1);
  const {
    acceptanceCriteria,
    requirementId,
    jiraKey,
    storyPoints,
    automationBacklog,
    ...common
  } = base;
  const defect = await service.write(
    actor,
    "defects",
    {
      ...common,
      code: randomUUID(),
      status: "Open",
      storyId: story.id,
      requirementId: null,
      testId: test.id,
      acherId: null,
      severity: "High",
      resolution: "",
    },
    randomUUID(),
  );
  expect(
    (await service.quality(actor, { applicationId: app.id })).defects.totals,
  ).toEqual({ total: 1, open: 1, closed: 0, missingAcher: 1 });
  await service.write(
    actor,
    "defects",
    { version: 1, status: "Closed", acherId: "ACH-" + randomUUID() },
    randomUUID(),
    defect.id,
  );
  expect(
    (await service.quality(actor, { applicationId: app.id })).defects.totals,
  ).toEqual({ total: 1, open: 0, closed: 1, missingAcher: 0 });
  expect(
    (await service.quality(actor, { applicationId: app.id, view: "Jira" }))
      .totalStories,
  ).toBe(0);
});
it("rejects stale, unknown, missing, unauthorized and cross-scope references without partial audit", async () => {
  const { actor, app, base } = await fixture();
  const story = await service.write(actor, "stories", base, randomUUID());
  await service.write(
    actor,
    "stories",
    { version: 1, name: "Changed" },
    randomUUID(),
    story.id,
  );
  await expect(
    service.write(
      actor,
      "stories",
      { version: 1, name: "Stale" },
      randomUUID(),
      story.id,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.write(actor, "stories", { ...base, unknown: true }, randomUUID()),
  ).rejects.toBeDefined();
  await expect(
    service.detail(actor, "stories", randomUUID()),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    service.quality(
      { ...actor, platformAdmin: false, scopes: [], permissions: [] },
      {},
    ),
  ).rejects.toMatchObject({ status: 403 });
  const other = await db.application.create({
    data: { code: randomUUID(), name: "Other", segmentId: insuranceId },
  });
  const req = await service.write(
    actor,
    "requirements",
    {
      code: randomUUID(),
      name: "Requirement",
      description: "",
      applicationId: other.id,
      ownerId: actor.userId,
      portfolio: "CTO",
      project: "Demo",
      squad: "Squad",
      sprint: "Sprint 6",
      pi: 6,
      status: "New",
      synthetic: true,
      acceptanceCriteria: "Contract",
    },
    randomUUID(),
  );
  await expect(
    service.write(
      actor,
      "stories",
      { ...base, code: randomUUID(), requirementId: req.id },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  const requestId = randomUUID();
  await expect(
    service.write(actor, "stories", base, requestId),
  ).rejects.toMatchObject({ status: 409 });
  expect(await db.auditEvent.count({ where: { requestId } })).toBe(0);
  await expect(
    db.story.create({
      data: { ...base, code: randomUUID(), requirementId: req.id },
    }),
  ).rejects.toBeDefined();
  expect(
    (await service.list(actor, "stories", { applicationId: app.id })).total,
  ).toBe(1);
});
it("reports six PI cohorts, genuine unavailable gaps and no zero denominator", async () => {
  const { actor, app, base } = await fixture();
  for (let pi = 1; pi <= 6; pi++)
    await service.write(
      actor,
      "stories",
      {
        ...base,
        pi,
        sprint: `Sprint ${pi}`,
        code: randomUUID(),
        jiraKey: `JIRA-${randomUUID()}`,
        status: pi < 6 ? "Completed" : "InProgress",
      },
      randomUUID(),
    );
  const quality = await service.quality(actor, {
    applicationId: app.id,
    sprint: "Sprint 6",
  });
  expect(quality.totalStories).toBe(1);
  expect(quality.trends).toHaveLength(6);
  expect(quality.trends[0]).toMatchObject({
    completedStories: 1,
    jiraTickets: 1,
    automationBacklog: 1,
    inSprintAutomation: null,
  });
  expect(quality.jiraDelta).toBe(0);
  const empty = await service.quality(actor, {
    applicationId: app.id,
    squad: "Missing",
  });
  expect(empty.uniqueLinkedTests).toBe(0);
  expect(empty.dispositions.Manual.percentage).toBeNull();
  expect(empty.trends).toEqual([]);
});

it("seeds six synthetic PI inputs idempotently only in owned applications and preserves edits", async () => {
  const { actor } = await fixture();
  for (const reserved of syntheticAssetApps)
    await db.application.upsert({
      where: { id: reserved.id },
      update: {},
      create: {
        ...reserved,
        segmentId: insuranceId,
        description: syntheticAppMarker,
      },
    });
  await db.$transaction((tx) => seedSprint(tx));
  const before = await db.story.findMany({
    where: { applicationId: syntheticAssetApps[0].id },
  });
  expect(before.length).toBeGreaterThanOrEqual(24);
  const row = before[0];
  await db.story.update({
    where: { id: row.id },
    data: { name: "Preserved user edit" },
  });
  await db.$transaction((tx) => seedSprint(tx));
  expect(
    (await db.story.findUniqueOrThrow({ where: { id: row.id } })).name,
  ).toBe("Preserved user edit");
  expect(
    await db.story.count({
      where: { applicationId: syntheticAssetApps[0].id },
    }),
  ).toBe(before.length);
  const quality = await service.quality(actor, {
    applicationId: syntheticAssetApps[0].id,
    sprint: "Sprint 6",
  });
  expect(quality.synthetic).toBe(true);
  expect(quality.trends).toHaveLength(6);
  const snapshot = await db.sprintSnapshot.create({
    data: {
      code: randomUUID(),
      name: "Measured synthetic capture",
      description: "Synthetic measured cohort",
      applicationId: row.applicationId,
      ownerId: actor.userId,
      portfolio: row.portfolio,
      project: row.project,
      squad: row.squad,
      sprint: row.sprint,
      pi: row.pi,
      status: "Captured",
      synthetic: true,
      measuredAt: new Date(),
      source: "Synthetic persisted cohort",
      inputs: JSON.parse(JSON.stringify(quality)),
    },
  });
  expect(snapshot.inputs).toHaveProperty("totalStories");
});

it("partitions mixed dispositions, excludes retired tests and counts each linked test once", async () => {
  const { actor, app, base } = await fixture();
  const requirement = await service.write(
    actor,
    "requirements",
    {
      code: randomUUID(),
      name: "Req",
      description: "",
      applicationId: app.id,
      ownerId: actor.userId,
      portfolio: "CTO",
      project: "Demo",
      squad: "Squad",
      sprint: "Sprint 6",
      pi: 6,
      status: "New",
      acceptanceCriteria: "Contract",
    },
    randomUUID(),
  );
  const mixtures = [
    [],
    ["Automated"],
    ["Automated", "Manual", "NotRequired"],
    ["Automated", "NotFeasible"],
    ["NotRequired"],
    ["Retired"],
  ];
  for (const dispositions of mixtures) {
    const story = await service.write(
      actor,
      "stories",
      { ...base, code: randomUUID(), requirementId: requirement.id },
      randomUUID(),
    );
    for (const disposition of dispositions)
      await db.testCase.create({
        data: {
          code: randomUUID(),
          name: "Coverage",
          createdById: actor.userId,
          tags: [],
          evidenceRequirements: [],
          type: "ApiTest",
          testingType: "API",
          applicationId: app.id,
          ownerId: actor.userId,
          priority: "Medium",
          status: disposition === "Retired" ? "Retired" : "Active",
          automationStatus:
            disposition === "Retired"
              ? "Automated"
              : (disposition as
                  | "Automated"
                  | "Manual"
                  | "NotRequired"
                  | "NotFeasible"),
          framework: "Vitest",
          coverageArea: "Demo",
          portfolio: "CTO",
          project: "Demo",
          linkedRequirementId: requirement.id,
          linkedStoryId: story.id,
        },
      });
  }
  const q = await service.quality(actor, { applicationId: app.id });
  expect(q.categories).toEqual({
    noTests: 2,
    automatedOnly: 1,
    manual: 1,
    other: 2,
  });
  expect(q.uniqueLinkedTests).toBe(7);
  expect(q.dispositions).toEqual({
    Automated: { count: 3, percentage: 300 / 7 },
    Manual: { count: 1, percentage: 100 / 7 },
    NotRequired: { count: 2, percentage: 200 / 7 },
    NotFeasible: { count: 1, percentage: 100 / 7 },
  });
  expect(q.inSprintAutomationRate).toBe(75);
  expect(q.trends.at(-1)?.testCases).toBe(7);
});
it("paginates squads without reducing all-filter totals and filters scope before counting", async () => {
  const { actor, app, base } = await fixture();
  const {
    acceptanceCriteria,
    requirementId,
    jiraKey,
    storyPoints,
    automationBacklog,
    ...common
  } = base;
  for (const [squad, status, acherId] of [
    ["Alpha", "Open", null],
    ["Beta", "Closed", `ACH-${randomUUID()}`],
    ["Beta", "InProgress", null],
    ["Gamma", "Closed", null],
  ] as const)
    await service.write(
      actor,
      "defects",
      {
        ...common,
        code: randomUUID(),
        squad,
        status,
        acherId,
        requirementId: null,
        storyId: null,
        testId: null,
        severity: "High",
        resolution: "",
      },
      randomUUID(),
    );
  const totals = { total: 4, open: 2, closed: 2, missingAcher: 3 };
  for (let page = 1; page <= 4; page++) {
    const q = await service.quality(actor, {
      applicationId: app.id,
      page: String(page),
      pageSize: "1",
    });
    expect(q.defects).toMatchObject({ total: 3, page, pageSize: 1, totals });
    expect(q.defects.items.map((x) => x.squad)).toEqual(
      page <= 3 ? [["Alpha", "Beta", "Gamma"][page - 1]] : [],
    );
  }
  const filtered = await service.quality(actor, {
    applicationId: app.id,
    squad: "Beta",
  });
  expect(filtered.defects.totals).toEqual({
    total: 2,
    open: 1,
    closed: 1,
    missingAcher: 1,
  });
  const scoped = {
    ...actor,
    platformAdmin: false,
    permissions: [],
    scopes: actor.scopes
      .filter((x) => x.segmentId === insuranceId)
      .map((x) => ({
        ...x,
        applicationId: app.id,
        permissions: [{ resource: "repository", permission: "View" }],
      })),
  };
  expect(
    (await service.list(scoped, "defects", { page: "2", pageSize: "1" })).total,
  ).toBe(4);
  expect(
    (await service.list(scoped, "defects", { page: "2", pageSize: "1" })).items,
  ).toHaveLength(1);
});
