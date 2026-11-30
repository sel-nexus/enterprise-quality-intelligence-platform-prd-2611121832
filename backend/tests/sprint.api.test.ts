/** Verify every sprint HTTP endpoint against real PostgreSQL and authenticated sessions. */
import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID, createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
/** Establish real cookie and CSRF proofs. */
async function fixture(email = "admin@eqip.example") {
  const api = request.agent(createApp());
  const login = await api
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email, password: config.DEV_PASSWORD });
  expect(login.status).toBe(200);
  return { api, csrf: login.body.csrfToken, userId: login.body.user.id };
}
it.each(["requirements", "stories", "defects"] as const)(
  "persists %s list/detail/create/edit and rejects invalid, denied, duplicate, missing and stale",
  async (kind) => {
    const { api, csrf, userId } = await fixture();
    const app = await db.application.create({
      data: { code: randomUUID(), name: "API sprint", segmentId: insuranceId },
    });
    const common = {
      code: randomUUID(),
      name: "API record",
      description: "Synthetic",
      applicationId: app.id,
      ownerId: userId,
      portfolio: "CTO",
      project: "Demo",
      squad: "Squad",
      sprint: "Sprint 1",
      pi: 1,
      synthetic: true,
      status: kind === "defects" ? "Open" : "New",
    };
    const body =
      kind === "defects"
        ? {
            ...common,
            storyId: null,
            requirementId: null,
            testId: null,
            acherId: null,
            severity: "Medium",
            resolution: "",
          }
        : kind === "stories"
          ? {
              ...common,
              acceptanceCriteria: "Contract",
              requirementId: null,
              jiraKey: null,
              storyPoints: 1,
              automationBacklog: false,
            }
          : { ...common, acceptanceCriteria: "Contract" };
    const write = () =>
      api
        .post(`/api/v1/${kind}`)
        .set("Origin", config.origins[0])
        .set("X-CSRF-Token", csrf);
    const created = await write().send(body);
    expect(created.status).toBe(201);
    const id = created.body.id;
    expect((await api.get(`/api/v1/${kind}/${id}`)).body).toMatchObject({
      id,
      segmentId: insuranceId,
    });
    expect(
      (await api.get(`/api/v1/${kind}`).query({ applicationId: app.id })).body,
    ).toMatchObject({ total: 1, page: 1 });
    expect((await write().send(body)).status).toBe(409);
    for (const status of ["nonsense", kind === "defects" ? "New" : "Open"])
      expect((await api.get(`/api/v1/${kind}`).query({ status })).status).toBe(
        422,
      );
    expect(
      (
        await write().send({
          ...body,
          code: randomUUID(),
          applicationId: randomUUID(),
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await write().send({
          ...body,
          code: randomUUID(),
          ownerId: randomUUID(),
        })
      ).status,
    ).toBe(422);

    expect((await write().send({ ...body, pi: 0 })).status).toBe(422);
    expect(
      (await api.get(`/api/v1/${kind}`).query({ pageSize: 101 })).status,
    ).toBe(422);
    expect((await api.get(`/api/v1/${kind}/${randomUUID()}`)).status).toBe(404);
    const patch = () =>
      api
        .patch(`/api/v1/${kind}/${id}`)
        .set("Origin", config.origins[0])
        .set("X-CSRF-Token", csrf);
    expect((await patch().send({ version: 1, name: "Updated" })).status).toBe(
      200,
    );
    expect((await patch().send({ version: 1, name: "Stale" })).status).toBe(
      409,
    );
    expect((await patch().send({ name: "No version" })).status).toBe(422);
    const reader = await fixture("reader@eqip.example");
    expect(
      (
        await reader.api
          .post(`/api/v1/${kind}`)
          .set("Origin", config.origins[0])
          .set("X-CSRF-Token", reader.csrf)
          .send({ ...body, code: randomUUID() })
      ).status,
    ).toBe(403);

    expect((await reader.api.get(`/api/v1/${kind}/${id}`)).status).toBe(200);
    const segment = await db.segment.create({ data: { name: randomUUID() } });
    const hiddenApp = await db.application.create({
      data: {
        code: randomUUID(),
        name: "Hidden sprint",
        segmentId: segment.id,
      },
    });
    await db.userScope.create({
      data: {
        userId,
        segmentId: segment.id,
        roleId: (await db.role.findUniqueOrThrow({where:{name:"Platform Administrator"}})).id,
      },
    });
    const hidden = await write().send({
      ...body,
      code: randomUUID(),
      applicationId: hiddenApp.id,
    });
    expect(hidden.status).toBe(201);
    expect(
      (await reader.api.get(`/api/v1/${kind}/${hidden.body.id}`)).status,
    ).toBe(404);
    expect(
      (
        await reader.api
          .patch(`/api/v1/${kind}/${hidden.body.id}`)
          .set("Origin", config.origins[0])
          .set("X-CSRF-Token", reader.csrf)
          .send({ version: 1, name: "Hidden edit" })
      ).status,
    ).toBe(404);

    expect(
      (
        await reader.api
          .patch(`/api/v1/${kind}/${id}`)
          .set("Origin", config.origins[0])
          .set("X-CSRF-Token", reader.csrf)
          .send({ version: 2, name: "Denied" })
      ).status,
    ).toBe(403);
    const concurrent = await Promise.all(
      ["First", "Second"].map((name) => patch().send({ version: 2, name })),
    );
    expect(concurrent.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await api.get(`/api/v1/${kind}/${id}`)).body.version).toBe(3);
    expect((await request(createApp()).get(`/api/v1/${kind}`)).status).toBe(
      401,
    );
  },
);
it("scopes quality before aggregation, rejects invalid filters and verifies migration checksums", async () => {
  const { api } = await fixture();
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const app = await db.application.create({
    data: { name: "Hidden", code: randomUUID(), segmentId: segment.id },
  });
  const reader = await fixture("reader@eqip.example");
  expect(
    (
      await reader.api
        .get("/api/v1/sprints/quality")
        .query({ applicationId: app.id })
    ).body.totalStories,
  ).toBe(0);
  expect(
    (await api.get("/api/v1/sprints/quality").query({ status: "Open" })).status,
  ).toBe(422);
  expect(
    (await api.get("/api/v1/sprints/quality").query({ view: "invalid" }))
      .status,
  ).toBe(422);
  expect(
    (await request(createApp()).get("/api/v1/sprints/quality")).status,
  ).toBe(401);
  expect(
    (await api.get("/api/v1/sprints/quality").query({ applicationId: app.id }))
      .body.inSprintAutomationRate,
  ).toBeNull();
  const applied = await db.$queryRaw<
    { migration_name: string; checksum: string }[]
  >`SELECT migration_name,checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
  for (const migration of applied) {
    expect(
      createHash("sha256")
        .update(
          readFileSync(
            `prisma/migrations/${migration.migration_name}/migration.sql`,
          ),
        )
        .digest("hex"),
    ).toBe(migration.checksum);
  }
  expect(readdirSync("prisma/migrations")).toContain("0005_sprint");
});

it("links real requirements/stories/tests through HTTP and requeries metrics after link and defect edits", async () => {
  const { api, csrf, userId } = await fixture();
  const app = await db.application.create({
    data: { code: randomUUID(), name: "Linked API", segmentId: insuranceId },
  });
  const common = {
    code: randomUUID(),
    name: "Traceability",
    description: "Synthetic",
    applicationId: app.id,
    ownerId: userId,
    portfolio: "CTO",
    project: "Demo",
    squad: "Squad",
    sprint: "Sprint 6",
    pi: 6,
    synthetic: true,
    status: "New",
  };
  const post = (kind: string, body: unknown) =>
    api
      .post(`/api/v1/${kind}`)
      .set("Origin", config.origins[0])
      .set("X-CSRF-Token", csrf)
      .send(body);
  const req = await post("requirements", {
    ...common,
    acceptanceCriteria: "Contract",
  });
  expect(req.status).toBe(201);
  const story = await post("stories", {
    ...common,
    code: randomUUID(),
    acceptanceCriteria: "Contract",
    requirementId: req.body.id,
    jiraKey: `JIRA-${randomUUID()}`,
    storyPoints: 3,
    automationBacklog: false,
  });
  expect(story.status).toBe(201);
  const input = {
    code: randomUUID(),
    name: "Linked test",
    type: "ApiTest",
    testingType: "API",
    applicationId: app.id,
    ownerId: userId,
    priority: "High",
    status: "Active",
    automationStatus: "Automated",
    framework: "Vitest",
    coverageArea: "Contract",
    portfolio: "CTO",
    project: "Demo",
    tags: [],
    evidenceRequirements: [],
    linkedRequirementId: req.body.id,
    linkedStoryId: story.body.id,
    linkedReleaseId: null,
  };
  const test = await post("tests", input);
  expect(test.status).toBe(201);
  let quality = await api
    .get("/api/v1/sprints/quality")
    .query({ applicationId: app.id });
  expect(quality.body.categories.automatedOnly).toBe(1);
  const patch = (kind: string, id: string, body: unknown) =>
    api
      .patch(`/api/v1/${kind}/${id}`)
      .set("Origin", config.origins[0])
      .set("X-CSRF-Token", csrf)
      .send(body);
  expect(
    (await patch("tests", test.body.id, { version: 1, linkedStoryId: null }))
      .status,
  ).toBe(200);
  expect(
    (await api.get("/api/v1/sprints/quality").query({ applicationId: app.id }))
      .body.categories.noTests,
  ).toBe(1);
  expect(
    (
      await patch("tests", test.body.id, {
        version: 2,
        linkedStoryId: story.body.id,
      })
    ).status,
  ).toBe(200);
  const defect = await post("defects", {
    ...common,
    code: randomUUID(),
    status: "Open",
    storyId: story.body.id,
    requirementId: req.body.id,
    testId: test.body.id,
    acherId: null,
    severity: "High",
    resolution: "",
  });
  expect(defect.status).toBe(201);
  expect(
    (
      await patch("defects", defect.body.id, {
        version: 1,
        status: "Closed",
        acherId: `ACH-${randomUUID()}`,
      })
    ).status,
  ).toBe(200);
  quality = await api
    .get("/api/v1/sprints/quality")
    .query({ applicationId: app.id });
  expect(quality.body.defects.totals).toEqual({
    total: 1,
    open: 0,
    closed: 1,
    missingAcher: 0,
  });
  for (const squad of ["Alpha", "Beta"]) {
    expect((await post("defects", {...common, code:randomUUID(), squad, status:"Open", storyId:null, requirementId:null, testId:null, acherId:null, severity:"Low", resolution:""})).status).toBe(201);
  }
  const paginated = await api.get("/api/v1/sprints/quality").query({applicationId:app.id,page:2,pageSize:1});
  expect(paginated.status).toBe(200);
  expect(paginated.body.defects).toMatchObject({total:3,page:2,pageSize:1,totals:{total:3,open:2,closed:1,missingAcher:2}});
  expect(paginated.body.defects.items).toEqual([{squad:"Beta",total:1,open:1,closed:0,missingAcher:1}]);
  const reader = await fixture("reader@eqip.example");
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const hidden = await db.application.create({
    data: { code: randomUUID(), name: "Hidden", segmentId: segment.id },
  });
  const hiddenStory = await db.story.create({
    data: {
      ...common,
      code: randomUUID(),
      applicationId: hidden.id,
      acceptanceCriteria: "Hidden",
      requirementId: null,
      jiraKey: null,
      storyPoints: 1,
      automationBacklog: false,
    },
  });
  expect(
    (await reader.api.get(`/api/v1/stories/${hiddenStory.id}`)).status,
  ).toBe(404);
  expect(
    (
      await reader.api
        .patch(`/api/v1/stories/${hiddenStory.id}`)
        .set("Origin", config.origins[0])
        .set("X-CSRF-Token", reader.csrf)
        .send({ version: 1, name: "Hidden edit" })
    ).status,
  ).toBe(404);
  for (const bad of [
    { storyId: randomUUID() },
    { testId: randomUUID() },
    { requirementId: randomUUID() },
    { squad: "Wrong" },
    { pi: 5 },
    { project: "Wrong" },
  ]) {
    const response = await post("defects", {
      ...common,
      code: randomUUID(),
      status: "Open",
      storyId: story.body.id,
      requirementId: req.body.id,
      testId: test.body.id,
      acherId: null,
      severity: "High",
      resolution: "",
      ...bad,
    });
    expect(response.status).toBe(422);
  }

  expect(
    (
      await reader.api
        .get("/api/v1/stories")
        .query({ applicationId: hidden.id })
    ).body.total,
  ).toBe(0);
  expect(
    (
      await post("tests", {
        ...input,
        code: randomUUID(),
        linkedStoryId: hiddenStory.id,
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await api
        .patch(`/api/v1/stories/${story.body.id}`)
        .set("Origin", config.origins[0])
        .send({ version: 1, name: "No csrf" })
    ).status,
  ).toBe(403);
});
