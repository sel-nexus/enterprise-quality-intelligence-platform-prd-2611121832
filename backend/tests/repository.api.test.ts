/** Exercise repository HTTP contracts using real cookie sessions and PostgreSQL. */
import { it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
/** Import tests require an enabled feature and restore the prior global setting. */
let importSetting: Awaited<ReturnType<typeof db.adminSetting.findFirst>>;
beforeEach(async () => {
  importSetting = await db.adminSetting.findFirst({
    where: { kind: "feature-flags", key: "repository-import" },
  });
  await db.adminSetting.deleteMany({
    where: { kind: "feature-flags", key: "repository-import" },
  });
  await db.adminSetting.create({
    data: {
      kind: "feature-flags",
      key: "repository-import",
      label: "Repository import fixture",
      enabled: true,
    },
  });
});
afterEach(async () => {
  await db.adminSetting.deleteMany({
    where: { kind: "feature-flags", key: "repository-import" },
  });
  if (importSetting) await db.adminSetting.create({ data: importSetting });
});
/** Authenticate a real user and attach mutation proofs. */
async function fixture(email = "admin@eqip.example") {
  const app = createApp();
  const login = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email, password: config.DEV_PASSWORD });
  expect(login.status).toBe(200);
  const application = await db.application.create({
    data: {
      code: randomUUID(),
      name: "HTTP repository",
      segmentId: insuranceId,
    },
  });
  const call = (method: "get" | "post" | "patch", path: string) =>
    request(app)
      [method]("/api/v1" + path)
      .set("Cookie", login.headers["set-cookie"][0])
      .set("Origin", config.origins[0])
      .set("X-CSRF-Token", login.body.csrfToken);
  const input = {
    code: randomUUID(),
    name: "HTTP test",
    type: "ApiTest",
    testingType: "API",
    applicationId: application.id,
    ownerId: login.body.user.id,
    priority: "Medium",
    status: "Active",
    automationStatus: "Automated",
    framework: "Vitest",
    coverageArea: "Contract",
    portfolio: "CTO",
    project: "Claims",
    tags: [],
    evidenceRequirements: [],
    linkedRequirementId: null,
    linkedStoryId: null,
    linkedReleaseId: null,
  };
  return { call, input, app };
}
it("persists CRUD/action/history responses and independent approval", async () => {
  const { call, input } = await fixture();
  const created = await call("post", "/tests").send(input);
  expect(created.status).toBe(201);
  const id = created.body.id;
  expect((await call("get", `/tests/${id}`).expect(200)).body.code).toBe(
    input.code,
  );
  expect(
    (
      await call("patch", `/tests/${id}`).send({
        version: 1,
        name: "Edited HTTP",
      })
    ).status,
  ).toBe(200);
  expect(
    (await call("patch", `/tests/${id}`).send({ version: 1, name: "Stale" }))
      .status,
  ).toBe(409);
  expect(
    (
      await call("post", `/tests/${id}/approve`).send({
        version: 2,
        reason: "Self",
      })
    ).status,
  ).toBe(403);
  const reviewer = await db.user.findUniqueOrThrow({
    where: { email: "reviewer@eqip.example" },
  });
  const review = await fixture("reviewer@eqip.example");
  expect(
    (
      await review
        .call("post", `/tests/${id}/approve`)
        .send({ version: 2, reason: "Independent review" })
    ).status,
  ).toBe(200);
  expect(
    (await db.testCase.findUniqueOrThrow({ where: { id } })).approvedById,
  ).toBe(reviewer.id);
  expect(
    (
      await call("post", `/tests/${id}/clone`).send({
        version: 3,
        reason: "Reuse",
        code: randomUUID(),
        name: "Copy",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call("post", `/tests/${id}/retire`).send({
        version: 3,
        reason: "Obsolete",
      })
    ).status,
  ).toBe(200);
  expect(
    (await call("get", `/tests/${id}/versions`).expect(200)).body.items,
  ).toHaveLength(4);
  expect(
    (
      await call(
        "get",
        `/tests?applicationId=${input.applicationId}&status=Retired`,
      ).expect(200)
    ).body.total,
  ).toBe(1);
});
it("rejects unauthenticated, invalid, duplicate, absent and atomic-import failures", async () => {
  const { call, input, app } = await fixture();
  expect((await request(app).get("/api/v1/tests")).status).toBe(401);
  for (const invalid of [
    {},
    { ...input, type: "Bad" },
    { ...input, priority: 4 },
    { ...input, version: 1 },
    { ...input, linkedReleaseId: randomUUID() },
  ])
    expect((await call("post", "/tests").send(invalid)).status).toBe(422);
  expect((await call("get", `/tests/${randomUUID()}`)).status).toBe(404);
  expect((await call("get", "/tests?pageSize=101")).status).toBe(422);
  expect(
    (await call("post", "/tests/import").send({ items: [input, input] }))
      .status,
  ).toBe(409);
  expect(await db.testCase.count({ where: { code: input.code } })).toBe(0);
  expect(
    (await call("post", "/tests/import").send({ items: [input] })).status,
  ).toBe(201);
  expect((await call("post", "/tests").send(input)).status).toBe(409);
  const reader = await fixture("reader@eqip.example");
  expect((await reader.call("post", "/tests").send(reader.input)).status).toBe(
    403,
  );
});
it("persists suite membership and enforces version and input contracts", async () => {
  const { call, input } = await fixture();
  const test = await call("post", "/tests").send(input);
  expect(test.status).toBe(201);
  const body = {
    code: randomUUID(),
    name: "HTTP suite",
    type: "SmokeSuite",
    applicationId: input.applicationId,
    ownerId: input.ownerId,
    testIds: [test.body.id],
    executionFrequency: "PerBuild",
    environmentRequirements: [],
    testDataRequirements: [],
    linkedReleaseIds: [],
  };
  const suite = await call("post", "/suites").send(body);
  expect(suite.status).toBe(201);
  expect(suite.body.automationCoverage).toBe(100);
  expect(suite.body.lastExecutionResult).toBeNull();
  expect(
    (await call("get", `/suites/${suite.body.id}`).expect(200)).body.testIds,
  ).toEqual([test.body.id]);
  expect(
    (
      await call("get", `/suites?applicationId=${input.applicationId}`).expect(
        200,
      )
    ).body.total,
  ).toBe(1);
  expect(
    (
      await call("patch", `/suites/${suite.body.id}`).send({
        version: 1,
        name: "Changed suite",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call("patch", `/suites/${suite.body.id}`).send({
        version: 1,
        name: "Stale",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call("post", "/suites").send({
        ...body,
        code: randomUUID(),
        testIds: [randomUUID()],
      })
    ).status,
  ).toBe(422);
  expect(
    await db.suiteMembership.count({ where: { suiteId: suite.body.id } }),
  ).toBe(1);
});

it("denies mutation without CSRF and hides tests in an unassigned segment", async () => {
  const { call, input, app } = await fixture();
  const other = await db.segment.create({ data: { name: randomUUID() } });
  const hiddenApp = await db.application.create({
    data: { name: "Hidden", code: randomUUID(), segmentId: other.id },
  });
  const created = await call("post", "/tests").send({
    ...input,
    applicationId: hiddenApp.id,
    ownerId: input.ownerId,
  });
  expect(created.status).toBe(422);
  expect((await request(app).post("/api/v1/tests").send(input)).status).toBe(
    401,
  );
  const login = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email: "admin@eqip.example", password: config.DEV_PASSWORD });
  expect(login.status).toBe(200);
  expect(
    (
      await request(app)
        .post("/api/v1/tests")
        .set("Cookie", login.headers["set-cookie"][0])
        .set("Origin", config.origins[0])
        .send(input)
    ).status,
  ).toBe(403);
  const reader = await fixture("reader@eqip.example");
  expect(
    (await reader.call("get", `/tests?segmentId=${other.id}`).expect(200)).body
      .total,
  ).toBe(0);
});

it("returns missing and invalid action statuses without committing side effects", async () => {
  const { call, input } = await fixture();
  const created = await call("post", "/tests").send(input);
  expect(created.status).toBe(201);
  const id = created.body.id;
  const before = await db.auditEvent.count();
  for (const op of ["approve", "clone", "retire"]) {
    const extra = op === "clone" ? { code: randomUUID(), name: "Clone" } : {};
    expect(
      (
        await call("post", `/tests/${randomUUID()}/${op}`).send({
          version: 1,
          reason: "Missing",
          ...extra,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("post", `/tests/${id}/${op}`).send({
          version: 2,
          reason: "Stale",
          ...extra,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("post", `/tests/${id}/${op}`).send({
          version: 1,
          reason: "",
          ...extra,
        })
      ).status,
    ).toBe(422);
  }
  expect(
    (
      await call("patch", `/tests/${randomUUID()}`).send({
        version: 1,
        name: "Missing",
      })
    ).status,
  ).toBe(404);
  expect((await call("get", `/tests/${randomUUID()}/versions`)).status).toBe(
    404,
  );
  expect((await call("get", `/suites/${randomUUID()}`)).status).toBe(404);
  expect(
    (
      await call("patch", `/suites/${randomUUID()}`).send({
        version: 1,
        name: "Missing",
      })
    ).status,
  ).toBe(404);
  expect(await db.auditEvent.count()).toBe(before);
  expect(await db.testVersion.count({ where: { testId: id } })).toBe(1);
});
it("rejects cross-application memberships and duplicate suites while retaining original membership", async () => {
  const { call, input } = await fixture();
  const test = await call("post", "/tests").send(input);
  expect(test.status).toBe(201);
  const other = await fixture();
  const foreign = await other.call("post", "/tests").send(other.input);
  expect(foreign.status).toBe(201);
  const body = {
    code: randomUUID(),
    name: "Scoped suite",
    type: "RegressionSuite",
    applicationId: input.applicationId,
    ownerId: input.ownerId,
    testIds: [test.body.id],
    executionFrequency: "Daily",
    environmentRequirements: ["QA"],
    testDataRequirements: [],
    linkedReleaseIds: [],
  };
  const suite = await call("post", "/suites").send(body);
  expect(suite.status).toBe(201);
  const before = await db.auditEvent.count();
  expect((await call("post", "/suites").send(body)).status).toBe(409);
  expect(
    (
      await call("patch", `/suites/${suite.body.id}`).send({
        version: 1,
        testIds: [foreign.body.id],
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await call("patch", `/suites/${suite.body.id}`).send({
        version: 1,
        testIds: [test.body.id, test.body.id],
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await call("patch", `/suites/${suite.body.id}`).send({
        version: 1,
        applicationId: other.input.applicationId,
      })
    ).status,
  ).toBe(409);
  expect(
    (await call("get", `/suites/${suite.body.id}`).expect(200)).body.testIds,
  ).toEqual([test.body.id]);
  expect(await db.auditEvent.count()).toBe(before);
});
it("rolls back valid-first invalid-reference imports including all snapshots and audit", async () => {
  const { call, input } = await fixture();
  const histories = await db.testVersion.count();
  const audits = await db.auditEvent.count();
  expect(
    (
      await call("post", "/tests/import").send({
        items: [input, { ...input, code: randomUUID(), ownerId: randomUUID() }],
      })
    ).status,
  ).toBe(422);
  expect(await db.testCase.count({ where: { code: input.code } })).toBe(0);
  expect(await db.testVersion.count()).toBe(histories);
  expect(await db.auditEvent.count()).toBe(audits);
});
it("hides genuinely persisted cross-scope detail, history, suites and metrics from reader and reviewer", async () => {
  const { call, input } = await fixture();
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const application = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Hidden repository",
      segmentId: segment.id,
    },
  });
  const owner = await db.user.findUniqueOrThrow({
    where: { email: "admin@eqip.example" },
  });
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Platform Administrator" },
  });
  const assignment = await db.userScope.create({
    data: { userId: owner.id, roleId: role.id, segmentId: segment.id },
  });
  try {
    const test = await call("post", "/tests").send({
      ...input,
      applicationId: application.id,
    });
    expect(test.status).toBe(201);
    const suite = await call("post", "/suites").send({
      code: randomUUID(),
      name: "Hidden suite",
      type: "SmokeSuite",
      applicationId: application.id,
      ownerId: owner.id,
      testIds: [test.body.id],
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    });
    expect(suite.status).toBe(201);
    for (const email of ["reader@eqip.example", "reviewer@eqip.example"]) {
      const restricted = await fixture(email);
      for (const path of [
        `/tests/${test.body.id}`,
        `/tests/${test.body.id}/versions`,
        `/suites/${suite.body.id}`,
      ])
        expect((await restricted.call("get", path)).status).toBe(404);
      expect(
        (
          await restricted
            .call("get", `/tests?applicationId=${application.id}`)
            .expect(200)
        ).body.metrics.active,
      ).toBe(0);
      expect(
        (
          await restricted
            .call("get", `/suites?applicationId=${application.id}`)
            .expect(200)
        ).body.total,
      ).toBe(0);
      expect(
        (
          await restricted
            .call("post", `/tests/${test.body.id}/approve`)
            .send({ version: 1, reason: "Hidden" })
        ).status,
      ).toBe(404);
    }
  } finally {
    await db.userScope.delete({ where: { id: assignment.id } });
  }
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

it("rejects every required test/suite field omission, type, empty and upper bound with exact errors and no writes", async () => {
  const { call, input } = await fixture();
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
  for (const [path, body, isSuite] of [
    ["/tests", input, false],
    ["/suites", suite, true],
  ] as const) {
    const before = await repositoryCounts();
    for (const invalid of invalidContracts(body, isSuite)) {
      const response = await call("post", path).send(invalid.body);
      expect(response.status, JSON.stringify(invalid)).toBe(422);
      expect(response.body.error).toEqual({
        code: "VALIDATION_ERROR",
        message: "Check the submitted fields.",
        fields: invalid.fields,
        requestId: expect.any(String),
      });
      expect(await repositoryCounts()).toEqual(before);
    }
  }
  const before = await repositoryCounts();
  for (const size of [0, 51]) {
    const response = await call("post", "/tests/import").send({
      items: Array(size).fill(null),
    });
    expect(response.status).toBe(422);
    expect(response.body.error).toEqual({
      code: "VALIDATION_ERROR",
      message: "Check the submitted fields.",
      fields: {
        items: [
          `Array must contain ${size === 0 ? "at least 1" : "at most 50"} element(s)`,
          ...Array(size).fill("Expected object, received null"),
        ],
      },
      requestId: expect.any(String),
    });
    expect(await repositoryCounts()).toEqual(before);
  }
  const oversized = await call("post", "/tests/import").send({
    items: Array.from({ length: 51 }, () => ({ ...input, code: randomUUID() })),
  });
  expect(oversized.status).toBe(413);
  expect(oversized.body.error).toEqual({
    code: "PAYLOAD_TOO_LARGE",
    message: "The request body is too large.",
    requestId: expect.any(String),
  });
  expect(await repositoryCounts()).toEqual(before);
  const valid = await call("post", "/tests").send({
    ...input,
    framework: "",
    tags: Array(50).fill("tag"),
    evidenceRequirements: Array(50).fill("evidence"),
  });
  expect(valid.status).toBe(201);
  expect(valid.body.tags).toHaveLength(50);
  expect((await call("post", "/suites").send(suite)).status).toBe(201);
});

it("filters owner/type/portfolio/project/inclusive dates with independent decoys before ascending/descending pagination", async () => {
  const { call, input } = await fixture();
  const create = async (body: unknown) => {
    const r = await call("post", "/tests").send(body);
    expect(r.status).toBe(201);
    return r.body;
  };
  const list = async (query: Record<string, string>) => {
    const r = await call("get", "/tests?" + new URLSearchParams(query));
    expect(r.status).toBe(200);
    return r.body;
  };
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

it("rejects required action/clone/version omissions and invalid patch versions with exact errors and no state changes", async () => {
  const { call, input } = await fixture();
  const created = await call("post", "/tests").send(input);
  expect(created.status).toBe(201);
  const id = created.body.id;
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
  const suiteResponse = await call("post", "/suites").send(suiteBody);
  expect(suiteResponse.status).toBe(201);
  const suiteId = suiteResponse.body.id;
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
    const method = "post" as const;
    const path = `/tests/${id}/${op}`;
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
        const response = await call(method, path).send(body);
        expect(response.status).toBe(422);
        expect(response.body.error).toEqual({
          code: "VALIDATION_ERROR",
          message: "Check the submitted fields.",
          fields,
          requestId: expect.any(String),
        });
        expect(await repositoryCounts()).toEqual(before);
      }
    for (const [value, message] of versions) {
      const body = { ...valid, version: value };
      const fields = { version: [message] };
      const response = await call(method, path).send(body);
      expect(response.status).toBe(422);
      expect(response.body.error).toEqual({
        code: "VALIDATION_ERROR",
        message: "Check the submitted fields.",
        fields,
        requestId: expect.any(String),
      });
      expect(await repositoryCounts()).toEqual(before);
    }
  }
  for (const resource of ["tests", "suites"] as const) {
    const method = "patch" as const;
    const path = `/${resource}/${resource === "tests" ? id : suiteId}`;
    for (const [value, message] of versions) {
      const body = { version: value, name: "Edit" };
      const fields = { version: [message] };
      const response = await call(method, path).send(body);
      expect(response.status).toBe(422);
      expect(response.body.error).toEqual({
        code: "VALIDATION_ERROR",
        message: "Check the submitted fields.",
        fields,
        requestId: expect.any(String),
      });
      expect(await repositoryCounts()).toEqual(before);
    }
    const body = { version: 1 };
    const fields = {};
    const response = await call(method, path).send(body);
    expect(response.status).toBe(422);
    expect(response.body.error).toEqual({
      code: "VALIDATION_ERROR",
      message: "Check the submitted fields.",
      fields,
      requestId: expect.any(String),
    });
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
  const { call, input } = await fixture();
  const test = (await call("post", "/tests").send(input).expect(201)).body;
  const suite = (
    await call("post", "/suites")
      .send({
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
      })
      .expect(201)
  ).body;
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
  const detail = (await call("get", `/suites/${suite.id}`).expect(200)).body;
  const list = (
    await call("get", `/suites?applicationId=${input.applicationId}`).expect(
      200,
    )
  ).body;
  expect(list.total).toBe(1);
  expect(list.items.map((x: { id: string }) => x.id)).toEqual([suite.id]);
  const expectedHistory = JSON.parse(
    JSON.stringify([records[1], records[2], records[0]]),
  );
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
  const { call, input } = await fixture();
  await call("post", "/tests").send(input).expect(201);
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
      const response = await call(
        "get",
        `/${kind}?` +
          new URLSearchParams({
            applicationId: input.applicationId,
            ...invalid.query,
          }),
      );
      expect(response.status).toBe(422);
      expect(response.body).toEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Check the submitted fields.",
          fields: invalid.fields,
          requestId: expect.any(String),
        },
      });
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
