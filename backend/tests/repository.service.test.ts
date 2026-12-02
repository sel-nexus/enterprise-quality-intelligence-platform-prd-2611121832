import { ZodError } from "zod";
/** Verify repository transitions and rollback against real PostgreSQL. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import {
  seed,
  seedRepository,
  syntheticAssetApps,
  syntheticAppMarker,
  insuranceId,
} from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/repository/service";
/** Resolve a real session and create isolated application input. */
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
      name: "Repository fixture",
      segmentId: insuranceId,
    },
  });
  const input = {
    code: randomUUID(),
    name: "Coverage test",
    type: "ManualTestCase",
    testingType: "Functional",
    applicationId: app.id,
    ownerId: actor.userId,
    priority: "High",
    status: "Active",
    automationStatus: "Manual",
    framework: "",
    coverageArea: "Claims",
    portfolio: "CTO",
    project: "Claims",
    tags: [],
    evidenceRequirements: ["Screenshot"],
    linkedRequirementId: null,
    linkedStoryId: null,
    linkedReleaseId: null,
  };
  return { actor, app, input };
}
it("creates, edits, versions, clones and retires without losing snapshots", async () => {
  const { actor, input } = await fixture();
  const row = await service.createTest(actor, input, randomUUID());
  const edited = await service.patchTest(
    actor,
    row.id,
    { version: 1, name: "Changed" },
    randomUUID(),
  );
  expect(edited.version).toBe(2);
  await expect(
    service.patchTest(
      actor,
      row.id,
      { version: 1, name: "Stale" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.action(
      actor,
      row.id,
      "approve",
      { version: 2, reason: "Review" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  const clone = await service.action(
    actor,
    row.id,
    "clone",
    { version: 2, reason: "Reuse", code: randomUUID(), name: "Clone" },
    randomUUID(),
  );
  expect(clone.id).not.toBe(row.id);
  expect(clone.approvalStatus).toBe("Pending");
  await service.action(
    actor,
    row.id,
    "retire",
    { version: 2, reason: "Obsolete" },
    randomUUID(),
  );
  expect(
    (await db.testCase.findUniqueOrThrow({ where: { id: row.id } })).status,
  ).toBe("Retired");
  expect((await service.versions(actor, row.id)).items).toHaveLength(3);
  expect(
    (
      await db.testVersion.findFirstOrThrow({
        where: { testId: row.id, version: 1 },
      })
    ).snapshot,
  ).toMatchObject({ name: "Coverage test" });
  await expect(
    service.patchTest(actor, row.id, { version: 3, name: "No" }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
});
it("rolls back an entire duplicate import and its audit/history", async () => {
  const { actor, input } = await fixture();
  const count = await db.auditEvent.count();
  await expect(
    service.importTests(actor, { items: [input, input] }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  expect(await db.testCase.count({ where: { code: input.code } })).toBe(0);
  expect(await db.auditEvent.count()).toBe(count);
  await expect(
    service.importTests(
      actor,
      {
        items: [
          input,
          { ...input, code: randomUUID(), applicationId: randomUUID() },
        ],
      },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(await db.testCase.count({ where: { code: input.code } })).toBe(0);
  expect(
    (await service.importTests(actor, { items: [input] }, randomUUID())).items,
  ).toHaveLength(1);
});
it("denies hidden counts/detail, invalid owners, traceability and distinct maintenance grants", async () => {
  const { actor, input } = await fixture();
  const row = await service.createTest(actor, input, randomUUID());
  const hidden = {
    ...actor,
    platformAdmin: false,
    permissions: [],
    scopes: [],
  };
  expect((await service.list(hidden, "tests", {})).total).toBe(0);
  await expect(service.detail(hidden, "tests", row.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    service.createTest(hidden, { ...input, code: randomUUID() }, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.createTest(
      actor,
      { ...input, code: randomUUID(), ownerId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    service.createTest(
      actor,
      { ...input, linkedStoryId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toThrow();
  await expect(
    service.createTest(actor, { ...input, type: "Unknown" }, randomUUID()),
  ).rejects.toThrow();
  const read = {
    ...actor,
    scopes: [],
    permissions: actor.permissions.filter((p) => p.permission === "View"),
  };
  await expect(
    service.patchTest(
      read,
      row.id,
      { version: 1, name: "Denied" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
});
it("links real suite tests, computes coverage and rejects duplicate/cross-application membership", async () => {
  const { actor, input, app } = await fixture();
  const test = await service.createTest(actor, input, randomUUID());
  const body = {
    code: randomUUID(),
    name: "Regression",
    type: "RegressionSuite",
    applicationId: app.id,
    ownerId: actor.userId,
    testIds: [test.id],
    executionFrequency: "Daily",
    environmentRequirements: ["QA"],
    testDataRequirements: ["Synthetic claims"],
    linkedReleaseIds: [],
  };
  const suite = await service.writeSuite(actor, body, randomUUID());
  expect(suite.automationCoverage).toBe(0);
  expect(suite.passRate).toBeNull();
  expect(
    await db.applicationSuite.count({ where: { suiteId: suite.id } }),
  ).toBe(1);
  const changed = await service.writeSuite(
    actor,
    { version: 1, name: "Renamed" },
    randomUUID(),
    suite.id,
  );
  expect(changed.version).toBe(2);
  await expect(
    service.writeSuite(
      actor,
      { version: 1, name: "Stale" },
      randomUUID(),
      suite.id,
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.writeSuite(
      actor,
      { ...body, code: randomUUID(), testIds: [test.id, test.id] },
      randomUUID(),
    ),
  ).rejects.toThrow();
  await expect(
    service.writeSuite(
      actor,
      { ...body, code: randomUUID(), testIds: [randomUUID()] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(await service.detail(actor, "suites", suite.id)).toMatchObject({
    name: "Renamed",
  });
  expect(
    (await service.list(actor, "suites", { applicationId: app.id })).total,
  ).toBe(1);
});

it("supports every asset type and rejects missing required fields and strict enum branches", async () => {
  const { actor, input } = await fixture();
  for (const type of [
    "ManualTestCase",
    "AutomatedTestCase",
    "RegressionSuite",
    "SmokeSuite",
    "SanitySuite",
    "ApiTest",
    "PerformanceTest",
    "SecurityTest",
    "AccessibilityTest",
    "EndToEndTest",
    "ComponentTest",
    "SyntheticMonitoringTest",
    "AiGeneratedTest",
  ]) {
    const row = await service.createTest(
      actor,
      { ...input, code: randomUUID(), type },
      randomUUID(),
    );
    expect(
      (await db.testCase.findUniqueOrThrow({ where: { id: row.id } })).type,
    ).toBe(type);
  }
  for (const patch of [
    { status: "Retired" },
    { automationStatus: "Unknown" },
    { priority: 2 },
    { ownerId: "bad" },
    { lastExecutionResult: "Passed" },
  ])
    await expect(
      service.createTest(actor, { ...input, ...patch }, randomUUID()),
    ).rejects.toThrow();
  const { name, ...missing } = input;
  await expect(
    service.createTest(actor, missing, randomUUID()),
  ).rejects.toThrow();
});

/** Resolve the seeded independent reviewer without changing policy in a test. */
async function reviewerActor() {
  const session = await login(
    { email: "reviewer@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return (await resolveSession(session.token)).actor;
}
it("enforces immutable history UPDATE and DELETE and database self-approval constraints", async () => {
  const { actor, input } = await fixture();
  const row = await service.createTest(actor, input, randomUUID());
  const history = await db.testVersion.findFirstOrThrow({
    where: { testId: row.id },
  });
  await expect(
    db.testVersion.update({
      where: { id: history.id },
      data: { reason: "Tampered" },
    }),
  ).rejects.toThrow("append-only");
  await expect(
    db.testVersion.delete({ where: { id: history.id } }),
  ).rejects.toThrow("append-only");
  await expect(
    db.testCase.update({
      where: { id: row.id },
      data: { approvedById: actor.userId },
    }),
  ).rejects.toThrow();
  expect(
    await db.testVersion.findUniqueOrThrow({ where: { id: history.id } }),
  ).toEqual(history);
  expect(
    (await db.testCase.findUniqueOrThrow({ where: { id: row.id } }))
      .approvedById,
  ).toBeNull();
});
it("rejects stale actions, duplicate clones, missing actions and scope moves with no history or audit", async () => {
  const { actor, input } = await fixture();
  const row = await service.createTest(actor, input, randomUUID());
  const audits = await db.auditEvent.count();
  for (const op of ["approve", "retire", "clone"] as const) {
    const body = {
      version: 2,
      reason: "Stale",
      ...(op === "clone" ? { code: randomUUID(), name: "Clone" } : {}),
    };
    await expect(
      service.action(actor, row.id, op, body, randomUUID()),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.action(
        actor,
        randomUUID(),
        op,
        { ...body, version: 1 },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 404 });
  }
  await expect(
    service.action(
      actor,
      row.id,
      "clone",
      { version: 1, reason: "Duplicate", code: row.code, name: "Duplicate" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.patchTest(
      actor,
      row.id,
      { version: 1, applicationId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409, code: "SCOPE_IMMUTABLE" });
  expect((await service.versions(actor, row.id)).items).toHaveLength(1);
  expect(await db.auditEvent.count()).toBe(audits);
});
it("derives suite approval, resets it after test edits and excludes retired members from coverage", async () => {
  const { actor, input } = await fixture();
  const review = await reviewerActor();
  const test = await service.createTest(actor, input, randomUUID());
  const body = {
    code: randomUUID(),
    name: "Derived",
    type: "SmokeSuite",
    applicationId: input.applicationId,
    ownerId: actor.userId,
    testIds: [test.id],
    executionFrequency: "OnDemand",
    environmentRequirements: [],
    testDataRequirements: [],
    linkedReleaseIds: [],
  };
  const suite = await service.writeSuite(actor, body, randomUUID());
  expect(suite.approvalStatus).toBe("Pending");
  await service.action(
    review,
    test.id,
    "approve",
    { version: 1, reason: "Independent" },
    randomUUID(),
  );
  expect((await service.detail(actor, "suites", suite.id)).approvalStatus).toBe(
    "Approved",
  );
  await expect(
    service.action(
      review,
      test.id,
      "approve",
      { version: 2, reason: "Again" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  const edited = await service.patchTest(
    actor,
    test.id,
    { version: 2, name: "New content" },
    randomUUID(),
  );
  expect(edited.approvedById).toBeNull();
  expect(edited.approvedAt).toBeNull();
  expect(edited.approvalReason).toBeNull();
  expect((await service.detail(actor, "suites", suite.id)).approvalStatus).toBe(
    "Pending",
  );
  await service.action(
    actor,
    test.id,
    "retire",
    { version: 3, reason: "Obsolete" },
    randomUUID(),
  );
  const retired = await service.detail(actor, "suites", suite.id);
  expect(retired.testIds).toEqual([test.id]);
  expect(retired.automationCoverage).toBeNull();
  await expect(
    service.writeSuite(
      actor,
      { version: 1, name: "Cannot retain retired member" },
      randomUUID(),
      suite.id,
    ),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    service.action(
      review,
      test.id,
      "approve",
      { version: 4, reason: "Retired" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
});
it("rejects owner and latest-editor self approval independently of creator", async () => {
  const { actor, input } = await fixture();
  const review = await reviewerActor();
  const owned = await service.createTest(
    actor,
    { ...input, ownerId: review.userId },
    randomUUID(),
  );
  await expect(
    service.action(
      review,
      owned.id,
      "approve",
      { version: 1, reason: "Own" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403, code: "SELF_APPROVAL" });
  const edited = await service.createTest(
    actor,
    { ...input, code: randomUUID() },
    randomUUID(),
  );
  const manager = await db.role.findUniqueOrThrow({
    where: { name: "Quality Engineer" },
  });
  const assignment = await db.userScope.create({
    data: { userId: review.userId, roleId: manager.id, segmentId: insuranceId },
  });
  try {
    const refreshed = await reviewerActor();
    await service.patchTest(
      refreshed,
      edited.id,
      { version: 1, name: "Reviewer edited" },
      randomUUID(),
    );
    await expect(
      service.action(
        refreshed,
        edited.id,
        "approve",
        { version: 2, reason: "Own edit" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403, code: "SELF_APPROVAL" });
  } finally {
    await db.userScope.delete({ where: { id: assignment.id } });
  }
  expect((await service.versions(actor, owned.id)).items).toHaveLength(1);
  expect((await service.versions(actor, edited.id)).items).toHaveLength(2);
});
it("computes all dispositions and application/type shares before pagination and after filters", async () => {
  const { actor, input } = await fixture();
  for (const [index, automationStatus] of [
    "Manual",
    "Automated",
    "NotRequired",
    "NotFeasible",
  ].entries())
    await service.createTest(
      actor,
      {
        ...input,
        code: randomUUID(),
        automationStatus,
        testingType: index === 0 ? "Smoke" : "Functional",
      },
      randomUUID(),
    );
  await service.createTest(
    actor,
    { ...input, code: randomUUID(), status: "Draft" },
    randomUUID(),
  );
  const page = await service.list(actor, "tests", {
    applicationId: input.applicationId,
    pageSize: "1",
  });
  expect(page.items).toHaveLength(1);
  expect(page.total).toBe(5);
  expect(page.metrics?.active).toBe(4);
  expect(page.metrics?.dispositions).toEqual(
    Object.fromEntries(
      ["Manual", "Automated", "NotRequired", "NotFeasible"].map((k) => [
        k,
        { count: 1, percentage: 25 },
      ]),
    ),
  );
  expect(page.metrics?.eligibleAutomation).toBe(50);
  expect(page.metrics?.testBedAutomation).toBe(25);
  expect(page.metrics?.byApplication[0]).toMatchObject({
    total: 4,
    share: 100,
    manualPercentage: 25,
  });
  expect(page.metrics?.testingTypes.Smoke).toBe(1);
  const filtered = await service.list(actor, "tests", {
    applicationId: input.applicationId,
    automationStatus: "Manual",
    testingType: "Smoke",
  });
  expect(filtered.total).toBe(1);
  expect(filtered.metrics?.testBedAutomation).toBe(0);
  const empty = await service.list(actor, "tests", {
    applicationId: input.applicationId,
    project: "Absent",
  });
  expect(empty.metrics?.testBedAutomation).toBeNull();
});
it("seeds repository pairs and independent reviewer idempotently while preserving edited fixtures", async () => {
  await seed();
  const review = await reviewerActor();
  expect(review.platformAdmin).toBe(false);
  expect(
    review.scopes.some(
      (s) =>
        s.segmentId === insuranceId &&
        s.permissions.some(
          (p) => p.resource === "repository" && p.permission === "Approve",
        ),
    ),
  ).toBe(true);
  const user = await db.user.findUniqueOrThrow({
    where: { id: review.userId },
  });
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
  await db.$transaction((tx) => seedRepository(tx));
  const tests = await db.testCase.findMany({
    where: { code: { in: syntheticAssetApps.map((a) => `${a.code}-TEST`) } },
  });
  expect(tests).toHaveLength(2);
  const { actor } = await fixture();
  await service.patchTest(
    actor,
    tests[0].id,
    { version: tests[0].version, name: "Preserved synthetic edit" },
    randomUUID(),
  );
  const before = await db.testVersion.count();
  const scopes = await db.userScope.count({ where: { userId: user.id } });
  const grants = await db.rolePermission.count();
  await seed();
  await db.$transaction((tx) => seedRepository(tx));
  await db.$transaction((tx) => seedRepository(tx));
  expect(await db.testVersion.count()).toBe(before);
  expect(await db.rolePermission.count()).toBe(grants);
  expect(await db.userScope.count({ where: { userId: user.id } })).toBe(scopes);
  expect(
    (await db.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash,
  ).toBe(user.passwordHash);
  expect(
    (await db.testCase.findUniqueOrThrow({ where: { id: tests[0].id } })).name,
  ).toBe("Preserved synthetic edit");
  expect(
    await db.testSuite.count({
      where: { code: { in: syntheticAssetApps.map((a) => `${a.code}-SUITE`) } },
    }),
  ).toBe(2);
});

/** Read all write-side tables to prove rejected contracts have no effects. */
async function repositoryCounts() {
  return Promise.all([
    db.testCase.count(),
    db.testSuite.count(),
    db.testVersion.count(),
    db.auditEvent.count(),
    db.suiteMembership.count(),
    db.applicationSuite.count(),
    db.releaseSuite.count(),
  ]);
}
/** Explicit invalid values cover every required field, including nullable links. */
function invalidContracts(input: Record<string, unknown>, suite: boolean) {
  const cases: Array<{
    body: Record<string, unknown>;
    fields: Record<string, string[]>;
  }> = [];
  const enums: Record<string, string[]> = {
    type: suite
      ? ["RegressionSuite", "SmokeSuite", "SanitySuite"]
      : [
          "ManualTestCase",
          "AutomatedTestCase",
          "RegressionSuite",
          "SmokeSuite",
          "SanitySuite",
          "ApiTest",
          "PerformanceTest",
          "SecurityTest",
          "AccessibilityTest",
          "EndToEndTest",
          "ComponentTest",
          "SyntheticMonitoringTest",
          "AiGeneratedTest",
        ],
    testingType: [
      "Functional",
      "EndToEnd",
      "Negative",
      "Performance",
      "Regression",
      "Security",
      "Smoke",
      "Other",
      "NotTagged",
      "Accessibility",
      "API",
      "Component",
      "Sanity",
    ],
    priority: ["High", "Medium", "Low"],
    status: ["Draft", "Active"],
    automationStatus: ["Automated", "Manual", "NotRequired", "NotFeasible"],
    executionFrequency: [
      "OnDemand",
      "Daily",
      "Weekly",
      "PerBuild",
      "PerRelease",
    ],
  };
  for (const key of Object.keys(input)) {
    const missing = { ...input };
    delete missing[key];
    cases.push({ body: missing, fields: { [key]: ["Required"] } });
    const array = Array.isArray(input[key]);
    const expected = enums[key]
      ? enums[key].map((v) => `'${v}'`).join(" | ")
      : array
        ? "array"
        : "string";
    cases.push({
      body: { ...input, [key]: 42 },
      fields: { [key]: [`Expected ${expected}, received number`] },
    });
    if (array) {
      cases.push({
        body: { ...input, [key]: [42] },
        fields: { [key]: ["Expected string, received number"] },
      });
      const uuid = ["testIds", "linkedReleaseIds"].includes(key);
      cases.push({
        body: { ...input, [key]: [""] },
        fields: {
          [key]: [
            uuid
              ? "Invalid uuid"
              : "String must contain at least 1 character(s)",
          ],
        },
      });
      const max = uuid ? 100 : 50;
      cases.push({
        body: {
          ...input,
          [key]: Array.from({ length: max + 1 }, () =>
            uuid ? randomUUID() : "entry",
          ),
        },
        fields: { [key]: [`Array must contain at most ${max} element(s)`] },
      });
    } else if (!enums[key] && key !== "framework") {
      cases.push({
        body: { ...input, [key]: "" },
        fields: {
          [key]: [
            key.endsWith("Id")
              ? "Invalid uuid"
              : "String must contain at least 1 character(s)",
          ],
        },
      });
    } else if (enums[key]) {
      cases.push({
        body: { ...input, [key]: "" },
        fields: {
          [key]: [`Invalid enum value. Expected ${expected}, received ''`],
        },
      });
    }
    if (!array && !enums[key] && !key.endsWith("Id")) {
      cases.push({
        body: { ...input, [key]: "x".repeat(201) },
        fields: { [key]: ["String must contain at most 200 character(s)"] },
      });
    }
  }
  return cases;
}

it("validates all required test/suite fields and import 0/51 before writing any repository state", async () => {
  const { actor, input } = await fixture();
  const suite = {
    code: randomUUID(),
    name: "Validation suite",
    type: "SmokeSuite",
    applicationId: input.applicationId,
    ownerId: input.ownerId,
    testIds: [],
    executionFrequency: "OnDemand",
    environmentRequirements: [],
    testDataRequirements: [],
    linkedReleaseIds: [],
  };
  for (const [body, isSuite] of [
    [input, false],
    [suite, true],
  ] as const) {
    const before = await repositoryCounts();
    for (const invalid of invalidContracts(body, isSuite)) {
      try {
        await (isSuite
          ? service.writeSuite(actor, invalid.body, randomUUID())
          : service.createTest(actor, invalid.body, randomUUID()));
        throw new Error("Accepted invalid contract");
      } catch (error) {
        expect(error).toBeInstanceOf(ZodError);
        expect((error as ZodError).flatten().fieldErrors).toEqual(
          invalid.fields,
        );
      }
      expect(await repositoryCounts()).toEqual(before);
    }
  }
  const before = await repositoryCounts();
  for (const size of [0, 51]) {
    await expect(
      service.importTests(
        actor,
        {
          items: Array.from({ length: size }, () => ({
            ...input,
            code: randomUUID(),
          })),
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({
      issues: [
        expect.objectContaining({
          path: ["items"],
          message: `Array must contain ${size === 0 ? "at least 1" : "at most 50"} element(s)`,
        }),
      ],
    });
    expect(await repositoryCounts()).toEqual(before);
  }
  const valid = await service.createTest(
    actor,
    {
      ...input,
      framework: "",
      tags: Array(50).fill("tag"),
      evidenceRequirements: Array(50).fill("evidence"),
    },
    randomUUID(),
  );
  expect(valid.tags).toHaveLength(50);
  expect(valid.framework).toBe("");
  expect(
    (await service.writeSuite(actor, suite, randomUUID())).testIds,
  ).toEqual([]);
});

it("filters owner/type/portfolio/project/inclusive dates with independent decoys before ascending/descending pagination", async () => {
  const { actor, input } = await fixture();
  const create = (body: unknown) =>
    service.createTest(actor, body, randomUUID());
  const list = (query: Record<string, string>) =>
    service.list(actor, "tests", query);
  const reviewer = await db.user.findUniqueOrThrow({
    where: { email: "reviewer@eqip.example" },
  });
  const base = { ...input, portfolio: "Filter CTO", project: "Filter project" };
  const prefix = randomUUID();
  const a = await create({ ...base, code: `${prefix}-Z`, name: "Alpha" });
  const b = await create({ ...base, code: `${prefix}-A`, name: "Beta" });
  const decoys = [
    { ownerId: reviewer.id },
    { type: "SecurityTest" },
    { portfolio: "Other CTO" },
    { project: "Other project" },
  ];
  for (const patch of decoys) {
    const decoy = await create({
      ...base,
      ...patch,
      code: randomUUID(),
      name: "Decoy",
    });
    await db.testCase.update({
      where: { id: decoy.id },
      data: { createdAt: new Date("2026-02-15T00:00:00.000Z") },
    });
  }
  const old = await create({ ...base, code: randomUUID(), name: "Old" });
  const future = await create({ ...base, code: randomUUID(), name: "Future" });
  for (const [id, date] of [
    [a.id, "2026-02-01T00:00:00.000Z"],
    [b.id, "2026-02-28T23:59:59.000Z"],
    [old.id, "2026-01-31T23:59:59.000Z"],
    [future.id, "2026-03-01T00:00:00.000Z"],
  ])
    await db.testCase.update({
      where: { id },
      data: { createdAt: new Date(date) },
    });
  const query = {
    applicationId: input.applicationId,
    ownerId: input.ownerId,
    type: input.type,
    portfolio: base.portfolio,
    project: base.project,
    startDate: "2026-02-01T00:00:00.000Z",
    endDate: "2026-02-28T23:59:59.000Z",
    sort: "name",
    direction: "asc",
    pageSize: "1",
  };
  const first = await list(query);
  expect(first.items.map((x: { id: string }) => x.id)).toEqual([a.id]);
  expect(first.total).toBe(2);
  expect(first.page).toBe(1);
  const second = await list({ ...query, page: "2" });
  expect(second.items.map((x: { id: string }) => x.id)).toEqual([b.id]);
  expect(second.total).toBe(2);
  const desc = await list({ ...query, direction: "desc" });
  expect(desc.items.map((x: { id: string }) => x.id)).toEqual([b.id]);
  expect((await list({ ...query, page: "3" })).items).toEqual([]);
  // Deliberately oppose name order so ignoring either sort key cannot pass.
  await db.testCase.update({
    where: { id: a.id },
    data: { updatedAt: new Date("2026-04-02T00:00:00.000Z") },
  });
  await db.testCase.update({
    where: { id: b.id },
    data: { updatedAt: new Date("2026-04-01T00:00:00.000Z") },
  });
  const before = await repositoryCounts();
  const persisted = await db.testCase.findMany({
    where: { applicationId: input.applicationId },
    orderBy: { id: "asc" },
  });
  for (const sort of ["code", "updatedAt"]) {
    for (const direction of ["asc", "desc"]) {
      const expected = direction === "asc" ? [b.id, a.id] : [a.id, b.id];
      for (const [index, id] of expected.entries()) {
        const page = await list({
          ...query,
          sort,
          direction,
          page: String(index + 1),
        });
        expect(page.items.map((x: { id: string }) => x.id)).toEqual([id]);
        expect(page.total).toBe(2);
        expect(page.page).toBe(index + 1);
        expect(page.pageSize).toBe(1);
      }
      const empty = await list({ ...query, sort, direction, page: "3" });
      expect(empty.items).toEqual([]);
      expect(empty.total).toBe(2);
    }
  }
  const { startDate, endDate, ...unbounded } = query;
  for (const [bounds, expected] of [
    [{ startDate }, [a.id, b.id, future.id]],
    [{ endDate }, [a.id, b.id, old.id]],
    [{}, [a.id, b.id, future.id, old.id]],
    [{ startDate, endDate: startDate }, [a.id]],
  ] as const) {
    const page = await list({ ...unbounded, ...bounds, pageSize: "100" });
    expect(page.items.map((x: { id: string }) => x.id)).toEqual(expected);
    expect(page.total).toBe(expected.length);
  }
  expect(await repositoryCounts()).toEqual(before);
  expect(
    await db.testCase.findMany({
      where: { applicationId: input.applicationId },
      orderBy: { id: "asc" },
    }),
  ).toEqual(persisted);
});

it("reads mixed Passed Failed Queued persisted executions and zero/null durations through suite detail and list", async () => {
  const { actor, input } = await fixture();
  const test = await service.createTest(actor, input, randomUUID());
  const suite = await service.writeSuite(
    actor,
    {
      code: randomUUID(),
      name: "Execution metrics",
      type: "SmokeSuite",
      applicationId: input.applicationId,
      ownerId: input.ownerId,
      testIds: [test.id],
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
    randomUUID(),
  );
  const records = [];
  for (const [index, status] of ["Passed", "Failed", "Queued"].entries()) {
    records.push(
      await db.execution.create({
        data: {
          suiteId: suite.id,
          applicationId: input.applicationId,
          segmentId: insuranceId,
          actorId: actor.userId,
          triggerType: "Manual",
          browser: "Chrome",
          testingType: "Smoke",
          businessUnit: "Insurance",
          vp: "Fixture",
          squad: "Repository",
          buildNumber: `mixed-${index}`,
          commitId: "fixture",
          description: "Persisted metric fixture",
          scenario: status.toLowerCase(),
          status,
          duration: index === 0 ? 0 : index === 1 ? 200 : null,
          startTime: index === 2 ? null : new Date("2026-02-01T00:00:00Z"),
          endTime: index === 2 ? null : new Date("2026-02-01T00:00:00.200Z"),
          createdAt: new Date(`2026-02-0${index + 1}T00:00:00Z`),
        },
      }),
    );
  }
  const audits = await db.auditEvent.count();
  for (const actual of [
    await service.detail(actor, "suites", suite.id),
    (
      await service.list(actor, "suites", {
        applicationId: input.applicationId,
      })
    ).items[0],
  ]) {
    expect(actual).toMatchObject({
      lastExecutionResult: "Queued",
      passRate: 100 / 3,
      failureRate: 100 / 3,
      averageDuration: 100,
      executionAvailability: "Persisted simulated execution",
    });
    expect(actual).toHaveProperty("executionHistory", [...records].reverse());
  }
  expect(await db.auditEvent.count()).toBe(audits);
});

it("rejects required action/clone/version omissions and invalid patch versions with exact errors and no state changes", async () => {
  const { actor, input } = await fixture();
  const created = await service.createTest(actor, input, randomUUID());
  const id = created.id;
  const suiteBody = {
    code: randomUUID(),
    name: "Action suite",
    type: "SmokeSuite",
    applicationId: input.applicationId,
    ownerId: input.ownerId,
    testIds: [id],
    executionFrequency: "OnDemand",
    environmentRequirements: [],
    testDataRequirements: [],
    linkedReleaseIds: [],
  };
  const suiteId = (await service.writeSuite(actor, suiteBody, randomUUID())).id;
  const before = await repositoryCounts();
  const versions: Array<[unknown, string]> = [
    [undefined, "Required"],
    ["1", "Expected number, received string"],
    [0, "Number must be greater than 0"],
    [-1, "Number must be greater than 0"],
    [1.5, "Expected integer, received float"],
    [null, "Expected number, received null"],
  ];
  for (const op of ["approve", "retire", "clone"] as const) {
    const work = (body: unknown) =>
      service.action(actor, id, op, body, randomUUID());
    const valid = {
      version: 1,
      reason: "Review",
      ...(op === "clone" ? { code: randomUUID(), name: "Clone" } : {}),
    };
    const fieldsToTest =
      op === "clone" ? ["reason", "code", "name"] : ["reason"];
    for (const key of fieldsToTest)
      for (const [value, message] of [
        [undefined, "Required"],
        [42, "Expected string, received number"],
        ["", "String must contain at least 1 character(s)"],
        [" ", "String must contain at least 1 character(s)"],
        ["x".repeat(201), "String must contain at most 200 character(s)"],
      ] as const) {
        const body = { ...valid, [key]: value };
        const fields = { [key]: [message] };
        try {
          await work(body);
          throw new Error("Accepted invalid action");
        } catch (error) {
          expect(error).toBeInstanceOf(ZodError);
          expect((error as ZodError).flatten().fieldErrors).toEqual(fields);
        }
        expect(await repositoryCounts()).toEqual(before);
      }
    for (const [value, message] of versions) {
      const body = { ...valid, version: value };
      const fields = { version: [message] };
      try {
        await work(body);
        throw new Error("Accepted invalid action");
      } catch (error) {
        expect(error).toBeInstanceOf(ZodError);
        expect((error as ZodError).flatten().fieldErrors).toEqual(fields);
      }
      expect(await repositoryCounts()).toEqual(before);
    }
  }
  for (const resource of ["tests", "suites"] as const) {
    const work = (body: unknown) =>
      resource === "tests"
        ? service.patchTest(actor, id, body, randomUUID())
        : service.writeSuite(actor, body, randomUUID(), suiteId);
    for (const [value, message] of versions) {
      const body = { version: value, name: "Edit" };
      const fields = { version: [message] };
      try {
        await work(body);
        throw new Error("Accepted invalid action");
      } catch (error) {
        expect(error).toBeInstanceOf(ZodError);
        expect((error as ZodError).flatten().fieldErrors).toEqual(fields);
      }
      expect(await repositoryCounts()).toEqual(before);
    }
    const body = { version: 1 };
    const fields = {};
    try {
      await work(body);
      throw new Error("Accepted invalid action");
    } catch (error) {
      expect(error).toBeInstanceOf(ZodError);
      expect((error as ZodError).flatten().fieldErrors).toEqual(fields);
    }
    expect(await repositoryCounts()).toEqual(before);
  }
  expect((await db.testCase.findUniqueOrThrow({ where: { id } })).version).toBe(
    1,
  );
  expect(
    (await db.testSuite.findUniqueOrThrow({ where: { id: suiteId } })).version,
  ).toBe(1);
});

it("keeps populated all-null-duration suite history available and newest status ordered exactly in detail/list", async () => {
  const { actor, input } = await fixture();
  const test = await service.createTest(actor, input, randomUUID());
  const suite = await service.writeSuite(
    actor,
    {
      code: randomUUID(),
      name: "All-null execution metrics",
      type: "SmokeSuite",
      applicationId: input.applicationId,
      ownerId: input.ownerId,
      testIds: [test.id],
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
    randomUUID(),
  );
  const records = [];
  // Insert out of chronological order: latest is neither first nor last insertion.
  for (const [status, date] of [
    ["Passed", "2026-02-01T00:00:00.000Z"],
    ["Queued", "2026-02-03T00:00:00.000Z"],
    ["Failed", "2026-02-02T00:00:00.000Z"],
  ]) {
    records.push(
      await db.execution.create({
        data: {
          suiteId: suite.id,
          applicationId: input.applicationId,
          segmentId: insuranceId,
          actorId: input.ownerId,
          triggerType: "Manual",
          browser: "Chrome",
          testingType: "Smoke",
          businessUnit: "Insurance",
          vp: "Fixture",
          squad: "Repository",
          buildNumber: randomUUID(),
          commitId: "fixture",
          description: "All-null persisted history",
          scenario: status.toLowerCase(),
          status,
          duration: null,
          startTime: null,
          endTime: null,
          createdAt: new Date(date),
        },
      }),
    );
  }
  const before = await repositoryCounts();
  const detail = await service.detail(actor, "suites", suite.id);
  const list = await service.list(actor, "suites", {
    applicationId: input.applicationId,
  });
  expect(list.total).toBe(1);
  expect(list.items.map((x: { id: string }) => x.id)).toEqual([suite.id]);
  const expectedHistory = [records[1], records[2], records[0]];
  for (const actual of [detail, list.items[0]]) {
    expect(actual.testIds).toEqual([test.id]);
    expect(actual.lastExecutionResult).toBe("Queued");
    expect(actual.averageDuration).toBeNull();
    expect(actual.passRate).toBe(100 / 3);
    expect(actual.failureRate).toBe(100 / 3);
    expect(actual.executionAvailability).toBe("Persisted simulated execution");
    expect(actual.executionHistory).toEqual(expectedHistory);
  }
  expect(await repositoryCounts()).toEqual(before);
  expect(
    await db.execution.findMany({
      where: { suiteId: suite.id },
      orderBy: { createdAt: "desc" },
    }),
  ).toEqual([records[1], records[2], records[0]]);
});

it("rejects independently malformed and reversed date bounds with exact errors and no repository writes", async () => {
  const { actor, input } = await fixture();
  await service.createTest(actor, input, randomUUID());
  const before = await repositoryCounts();
  const persisted = await db.testCase.findMany({
    where: { applicationId: input.applicationId },
    orderBy: { id: "asc" },
  });
  const cases: Array<{
    query: Record<string, string>;
    fields: Record<string, string[]>;
    formErrors: string[];
  }> = [
    {
      query: { startDate: "bad" },
      fields: { startDate: ["Invalid datetime"] },
      formErrors: [],
    },
    {
      query: { endDate: "bad" },
      fields: { endDate: ["Invalid datetime"] },
      formErrors: [],
    },
    {
      query: { startDate: "2026-02-30T00:00:00.000Z" },
      fields: { startDate: ["Invalid datetime"] },
      formErrors: [],
    },
    {
      query: { endDate: "2026-02-30T00:00:00.000Z" },
      fields: { endDate: ["Invalid datetime"] },
      formErrors: [],
    },
    {
      query: {
        startDate: "2026-03-01T00:00:00.000Z",
        endDate: "2026-02-01T00:00:00.000Z",
      },
      fields: {},
      formErrors: ["Invalid date range"],
    },
  ];
  for (const kind of ["tests", "suites"] as const) {
    for (const invalid of cases) {
      try {
        await service.list(actor, kind, {
          applicationId: input.applicationId,
          ...invalid.query,
        });
        throw new Error("Accepted invalid date bounds");
      } catch (error) {
        expect(error).toBeInstanceOf(ZodError);
        expect((error as ZodError).flatten()).toEqual({
          fieldErrors: invalid.fields,
          formErrors: invalid.formErrors,
        });
      }
      expect(await repositoryCounts()).toEqual(before);
      expect(
        await db.testCase.findMany({
          where: { applicationId: input.applicationId },
          orderBy: { id: "asc" },
        }),
      ).toEqual(persisted);
    }
  }
});
