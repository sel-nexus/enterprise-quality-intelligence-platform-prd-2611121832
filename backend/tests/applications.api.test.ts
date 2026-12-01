/** Verify every inventory HTTP endpoint against real isolated PostgreSQL. */
import { describe, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
function record(overrides = {}) {
  return {
    code: randomUUID(),
    name: "Synthetic Inventory",
    description: "Synthetic test context",
    segmentId: insuranceId,
    productArea: "Claims",
    businessCapability: "Claims",
    businessOwnerId: null,
    technologyOwnerId: null,
    qeOwnerId: null,
    criticality: "High",
    tier: "Tier 1",
    lifecycleStage: "UAT",
    lifecycleStatus: "Active",
    technologyStack: ["React"],
    apiServiceRefs: [],
    dependencies: [],
    ownershipContacts: [],
    environmentRefs: [],
    testSuiteRefs: [],
    repositoryLink: null,
    pipelineLink: null,
    azureDevOpsProject: null,
    qtestProject: null,
    jiraAlignMapping: null,
    productionMonitoringLink: null,
    automationCoverage: 0,
    unitTestCoverage: 100,
    securityScanStatus: "NotAssessed",
    performanceTestStatus: "Pass",
    accessibilityTestStatus: "Warning",
    qualityScore: 69,
    applicationHealthScore: 100,
    ...overrides,
  };
}

/** Create a real cookie session and attach Origin and session-specific CSRF. */
async function session(email = "admin@eqip.example") {
  const app = createApp();
  const login = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email, password: config.DEV_PASSWORD });
  expect(login.status).toBe(200);
  const cookie = login.headers["set-cookie"][0];
  const csrf = login.body.csrfToken;
  return {
    app,
    cookie,
    csrf,
    call: (method: "get" | "post" | "patch" | "delete", path: string) =>
      request(app)
        [method]("/api/v1" + path)
        .set("Cookie", cookie)
        .set("Origin", config.origins[0])
        .set("X-CSRF-Token", csrf),
  };
}
describe("inventory API", () => {
  it("omits hidden shared catalogs and scalar refs consistently from application and asset HTTP responses", async () => {
    const admin = await session();
    const source = (await admin.call("post", "/applications").send(record())).body;
    const target = (await admin.call("post", "/applications").send(record())).body;
    const contact = await db.contact.create({ data: { name: "Hidden shared contact", role: "QE", email: `${randomUUID()}@eqip.example`, phone: "+1 555 0100", applications: { create: [source.id, target.id].map((applicationId) => ({ applicationId })) } } });
    const tech = await db.technology.create({ data: { name: randomUUID(), releaseVersion: "1", category: "Tool", framework: "Synthetic", applications: { create: [source.id, target.id].map((applicationId) => ({ applicationId })) } } });
    expect((await admin.call("patch", `/applications/${source.id}`).send({ version: 1, ownershipContacts: [contact.id], technologyRefs: [tech.id] })).status).toBe(200);
    // Dedicated persisted actor avoids altering the seeded identity fixtures.
    const base = await db.user.findUniqueOrThrow({ where: { email: "reader@eqip.example" } });
    const user = await db.user.create({ data: { email: `${randomUUID()}@eqip.example`, name: "Scoped asset reader", status: base.status, passwordHash: base.passwordHash, roleId: base.roleId, scopes: { create: { roleId: base.roleId, segmentId: insuranceId, applicationId: source.id } } } });
    const scoped = await session(user.email);
    for (const result of [(await scoped.call("get", `/applications/${source.id}`)).body, (await scoped.call("get", `/applications?q=${source.code}`)).body.items[0]]) {
      expect(result.contacts).toEqual([]); expect(result.technologies).toEqual([]);
      expect(result.ownershipContacts).toEqual([]); expect(result.technologyRefs).toEqual([]);
      expect(JSON.stringify(result)).not.toContain(target.id);
      expect(JSON.stringify(result)).not.toContain(contact.id);
      expect(JSON.stringify(result)).not.toContain(tech.id);
    }
    for (const [kind, id] of [["contacts", contact.id], ["technologies", tech.id]]) {
      const denied = await scoped.call("get", `/application-assets/${kind}/${id}`);
      expect(denied.status).toBe(403); expect(denied.body.error.code).toBe("FORBIDDEN");
      expect(JSON.stringify(denied.body)).not.toContain(target.id);
      expect((await scoped.call("get", `/application-assets/${kind}?applicationId=${source.id}`)).body.total).toBe(0);
      expect((await admin.call("get", `/application-assets/${kind}/${id}`)).body.applicationIds).toEqual(expect.arrayContaining([source.id, target.id]));
    }
    expect((await scoped.call("patch", `/applications/${source.id}`).send({ version: 2, name: "Unrelated" })).status).toBe(403);
    expect((await db.application.findUniqueOrThrow({ where: { id: source.id } })).ownershipContacts).toEqual([contact.id]);
  });
  it("validates segment fields, duplicate names, stale versions and list bounds", async () => {
    const s = await session();
    for (const body of [{}, { name: "x" }, { name: "Valid", admin: true }]) {
      const result = await s.call("post", "/segments").send(body);
      expect(result.status).toBe(422);
      expect(result.body.error.code).toBe("VALIDATION_ERROR");
    }
    const existing = await s.call("get", "/segments/" + insuranceId);
    const duplicate = await s
      .call("post", "/segments")
      .send({ name: existing.body.name });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("CONFLICT");
    const stale = await s
      .call("patch", "/segments/" + insuranceId)
      .send({ name: existing.body.name, version: existing.body.version + 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("VERSION_CONFLICT");
    const missing = await s
      .call("patch", "/segments/" + insuranceId)
      .send({ name: "Missing version" });
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");
    for (const query of [{ page: 0 }, { pageSize: 101 }, { sort: "unknown" }]) {
      const invalid = await s.call("get", "/segments").query(query);
      expect(invalid.status).toBe(422);
      expect(invalid.body.error.code).toBe("VALIDATION_ERROR");
    }
  });
  it("returns status and safe body for all nine endpoints and rereads writes", async () => {
    const s = await session();
    const seg = await s
      .call("post", "/segments")
      .send({ name: `API ${randomUUID()}` });
    expect(seg.status).toBe(201);
    expect(seg.body.version).toBe(1);
    const segments = await s
      .call("get", "/segments")
      .query({ q: seg.body.name });
    expect(segments.status).toBe(200);
    expect(segments.body.total).toBe(1);
    const detail = await s.call("get", "/segments/" + seg.body.id);
    expect(detail.status).toBe(200);
    expect(detail.body.name).toBe(seg.body.name);
    const segmentEdit = await s
      .call("patch", "/segments/" + seg.body.id)
      .send({ version: 1, name: seg.body.name + " edited" });
    expect(segmentEdit.status).toBe(200);
    expect(segmentEdit.body.version).toBe(2);
    const input = record({ segmentId: seg.body.id });
    const created = await s.call("post", "/applications").send(input);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject(input);
    const id = created.body.id;
    expect(
      (await db.application.findUniqueOrThrow({ where: { id } })).code,
    ).toBe(input.code);
    const list = await s
      .call("get", "/applications")
      .query({ q: input.code, pageSize: 1, sort: "qualityScore" });
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 1, page: 1, pageSize: 1 });
    expect(list.body.items[0].id).toBe(id);
    const get = await s.call("get", "/applications/" + id);
    expect(get.status).toBe(200);
    expect(get.body.name).toBe(input.name);
    expect(JSON.stringify(get.body)).not.toMatch(
      /passwordHash|tokenHash|csrfHash/,
    );
    const edit = await s
      .call("patch", "/applications/" + id)
      .send({ version: 1, name: "Edited API" });
    expect(edit.status).toBe(200);
    expect(edit.body.version).toBe(2);
    expect((await s.call("get", "/applications/" + id)).body.name).toBe(
      "Edited API",
    );
    const stale = await s
      .call("patch", "/applications/" + id)
      .send({ version: 1, name: "stale" });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("VERSION_CONFLICT");
    const duplicate = await s.call("post", "/applications").send(input);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("CONFLICT");
    const retainedUsage = await db.usageEvent.findMany({ where: { applicationId: id }, orderBy: { id: "asc" } });
    expect(retainedUsage.length).toBeGreaterThan(0);
    const retainedAudits = await db.auditEvent.findMany({ where: { applicationId: id }, orderBy: { id: "asc" } });
    const deleted = await s
      .call("delete", "/applications/" + id)
      .send({ version: 2 });
    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe("");
    expect(await db.application.findUnique({ where: { id } })).toBeNull();
    expect(await db.usageEvent.findMany({ where: { applicationId: id }, orderBy: { id: "asc" } })).toEqual(retainedUsage);
    expect(await db.auditEvent.findMany({ where: { id: { in: retainedAudits.map(x => x.id) } }, orderBy: { id: "asc" } })).toEqual(retainedAudits);
    expect((await s.call("get", "/applications/" + id)).status).toBe(404);
    const removed = await s.call("get", "/applications").query({ q: input.code });
    expect(removed.body.total).toBe(0);
    expect(removed.body.items).toEqual([]);
    expect((await s.call("delete", "/applications/" + id).send({ version: 2 })).status).toBe(404);
  });
  it.each([
    "/segments",
    "/applications",
    "/segments/10000000-0000-4000-8000-000000000001",
    "/applications/99999999-0000-4000-8000-000000000001",
  ])("requires authentication for %s", async (path) => {
    const r = await request(createApp())
      .get("/api/v1" + path)
      .set("X-Persona", "Platform Administrator");
    expect(r.status).toBe(401);
    expect(r.body.error.requestId).toBeTruthy();
  });
  it.each([
    {},
    { name: "x" },
    { qualityScore: 101 },
    { qualityScore: -1 },
    { qualityScore: "50" },
    { lifecycleStage: "Unknown" },
    { code: "" },
    { repositoryLink: "javascript:evil" },
    { version: 1 },
    { businessOwnerId: randomUUID() },
    { dependencies: [randomUUID()] },
  ])("rejects invalid application input %j", async (override) => {
    const s = await session();
    const body = Object.keys(override).length ? record(override) : {};
    const r = await s.call("post", "/applications").send(body);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toMatch(
      /VALIDATION_ERROR|INVALID_OWNER|INVALID_DEPENDENCY/,
    );
  });
  it.each([
    { page: 0 },
    { pageSize: 0 },
    { pageSize: 101 },
    { page: 1.5 },
    { sort: "passwordHash" },
    { direction: "sideways" },
    { segmentId: "bad" },
    { maxQuality: 101 },
    { minQuality: 80, maxQuality: 20 },
    { q: "x".repeat(201) },
    { unknown: "x" },
  ])("bounds list input %j", async (query) => {
    const s = await session();
    const r = await s.call("get", "/applications").query(query);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });
  it("rejects missing, malformed IDs, missing versions and production deletion", async () => {
    const s = await session();
    for (const kind of ["segments", "applications"]) {
      const missing = await s.call("get", `/${kind}/${randomUUID()}`);
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe("NOT_FOUND");
      const invalid = await s.call("get", `/${kind}/invalid`);
      expect(invalid.status).toBe(422);
      const patch = await s
        .call("patch", `/${kind}/${randomUUID()}`)
        .send({ version: 1, name: "Missing" });
      expect(patch.status).toBe(404);
    }
    const created = await s
      .call("post", "/applications")
      .send(record({ lifecycleStage: "Production" }));
    const id = created.body.id;
    expect(
      (
        await s
          .call("patch", "/applications/" + id)
          .send({ name: "No version" })
      ).status,
    ).toBe(422);
    const restricted = await s
      .call("delete", "/applications/" + id)
      .send({ version: 1 });
    expect(restricted.status).toBe(409);
    expect(restricted.body.error.code).toBe("RELATED_RECORDS");
    expect(
      (
        await s
          .call("delete", "/applications/" + randomUUID())
          .send({ version: 1 })
      ).status,
    ).toBe(404);
    await s
      .call("patch", "/applications/" + id)
      .send({ version: 1, lifecycleStage: "Retiring" });
    await s.call("delete", "/applications/" + id).send({ version: 2 });
  });
  it("enforces reader scopes, grant denial, CSRF and Origin", async () => {
    const admin = await session();
    const reader = await session("reader@eqip.example");
    const row = await admin
      .call("post", "/applications")
      .send(record({ segmentId: "10000000-0000-4000-8000-000000000002" }));
    const list = await reader
      .call("get", "/applications")
      .query({ q: row.body.code });
    expect(list.body.total).toBe(0);
    expect(list.body.insights.highCriticality.percentage).toBeNull();
    expect(
      (await reader.call("get", "/applications/" + row.body.id)).status,
    ).toBe(403);
    for (const [method, path, body] of [
      ["post", "/applications", record()],
      ["patch", "/applications/" + row.body.id, { version: 1, name: "Denied" }],
      ["delete", "/applications/" + row.body.id, { version: 1 }],
      ["post", "/segments", { name: "Denied" }],
      ["patch", "/segments/" + insuranceId, { name: "Denied", version: 1 }],
    ] as const) {
      const r = await reader.call(method, path).send(body);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("FORBIDDEN");
    }
    const noCsrf = await request(admin.app)
      .post("/api/v1/applications")
      .set("Cookie", admin.cookie)
      .set("Origin", config.origins[0])
      .send(record());
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("CSRF_DENIED");
    const foreign = await admin
      .call("post", "/applications")
      .set("Origin", "https://evil.example")
      .send(record());
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe("ORIGIN_DENIED");
    await admin
      .call("delete", "/applications/" + row.body.id)
      .send({ version: 1 });
  });
});

it("application HTTP KPI reads actual resource mappings rather than legacy descriptive refs", async () => {
  const f = await session();
  const app = (await f.call("post", "/applications").send(record())).body;
  const admin = await db.user.findUniqueOrThrow({ where: { email: "admin@eqip.example" } });
  await db.environment.create({ data: { code: randomUUID(), name: "HTTP KPI environment", type: "QA", segmentId: insuranceId, ownerId: admin.id, availabilityStatus: "Available", healthStatus: "Unknown", activeUsers: 0, capacity: 5, dataRefreshStatus: "Unknown", applications: { create: { applicationId: app.id } } } });
  const page = await f.call("get", `/applications?applicationId=${app.id}`);
  expect(page.status).toBe(200);
  expect(page.body.kpis.environments).toBe(1);
  expect(page.body.items[0].environmentCount).toBe(1);
});
