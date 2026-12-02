/** Exercise the real administration HTTP boundary against isolated PostgreSQL. */
import { describe, it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
const app = createApp(),
  origin = config.origins[0];
async function session(email = "admin@eqip.example") {
  const l = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", origin)
    .send({ email, password: config.DEV_PASSWORD });
  expect(l.status).toBe(200);
  return { cookie: l.headers["set-cookie"][0], proof: l.body.csrfToken };
}
async function userInput() {
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Read Only User" },
  });
  return {
    name: "Synthetic API User",
    email: randomUUID() + "@eqip.example",
    roleId: role.id,
    status: "Active",
    authenticationSource: "Local",
    manager: null,
    vendorIndicator: false,
    accessReviewDate: "2035-01-01T00:00:00Z",
    password: config.DEV_PASSWORD,
    scopes: [{ roleId: role.id, segmentId: insuranceId, applicationId: null }],
  };
}
function mutate(
  auth: { cookie: string; proof: string },
  path: string,
  body: unknown,
  method: "post" | "patch" = "post",
) {
  return request(app)
    [method]("/api/v1" + path)
    .set("Cookie", auth.cookie)
    .set("Origin", origin)
    .set("X-CSRF-Token", auth.proof)
    .send(body);
}
describe("administration API", () => {
  it("creates, lists, details and patches full safe user DTOs with conflicts", async () => {
    const a = await session(),
      body = await userInput();
    const created = await mutate(a, "/users", body);
    expect(created.status).toBe(201);
    expect(created.body.scopes[0].segmentId).toBe(insuranceId);
    expect(JSON.stringify(created.body)).not.toMatch(/password|Hash/);
    const id = created.body.id;
    expect(
      (
        await request(app)
          .get("/api/v1/users/" + id)
          .set("Cookie", a.cookie)
          .expect(200)
      ).body.email,
    ).toBe(body.email);
    const list = await request(app)
      .get("/api/v1/users?q=" + body.email)
      .set("Cookie", a.cookie);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(
      (
        await mutate(
          a,
          "/users/" + id,
          { version: 1, manager: "New manager" },
          "patch",
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await mutate(
          a,
          "/users/" + id,
          { version: 1, name: "Stale writer" },
          "patch",
        )
      ).status,
    ).toBe(409);
    expect((await db.user.findUniqueOrThrow({ where: { id } })).manager).toBe(
      "New manager",
    );
  });
  it.each([
    "/users",
    "/roles",
    "/audit",
    "/platform/health",
    "/configuration/feature-flags",
    "/access-requests",
  ])("rejects unauthenticated %s", async (path) => {
    expect((await request(app).get("/api/v1" + path)).status).toBe(401);
  });
  it.each([
    "/users",
    "/roles",
    "/audit",
    "/platform/health",
    "/configuration/feature-flags",
    "/access-requests",
  ])("rejects unauthorized reader %s", async (path) => {
    const a = await session("reader@eqip.example");
    expect(
      (
        await request(app)
          .get("/api/v1" + path)
          .set("Cookie", a.cookie)
      ).status,
    ).toBe(403);
  });
  it("rejects missing CSRF, untrusted Origin, unknown fields and paging bounds", async () => {
    const a = await session(),
      body = await userInput();
    expect(
      (
        await request(app)
          .post("/api/v1/users")
          .set("Cookie", a.cookie)
          .set("Origin", origin)
          .send(body)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/v1/users")
          .set("Cookie", a.cookie)
          .set("Origin", "https://evil.example")
          .set("X-CSRF-Token", a.proof)
          .send(body)
      ).status,
    ).toBe(403);
    expect(
      (await mutate(a, "/users", { ...body, platformAdmin: true })).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .get("/api/v1/users?pageSize=101")
          .set("Cookie", a.cookie)
      ).status,
    ).toBe(422);
  });
  it("exposes 25 roles and ten classes and validates missing role/user IDs", async () => {
    const a = await session();
    const list = await request(app)
      .get("/api/v1/roles")
      .set("Cookie", a.cookie);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(25);
    expect(list.body.classes).toHaveLength(10);
    const id = list.body.items[0].id;
    expect(
      (
        await request(app)
          .get("/api/v1/roles/" + id)
          .set("Cookie", a.cookie)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/users/" + randomUUID())
          .set("Cookie", a.cookie)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get("/api/v1/roles/" + randomUUID())
          .set("Cookie", a.cookie)
      ).status,
    ).toBe(404);
  });
  it("records access approval, denies repeat decision and prevents self approval", async () => {
    const a = await session(),
      role = await db.role.findUniqueOrThrow({
        where: { name: "Read Only User" },
      });
    const intake = await db.accessRequest.create({
      data: {
        name: "Synthetic access applicant",
        email: randomUUID() + "@eqip.example",
        requestedRoleId: role.id,
        segmentId: insuranceId,
        reason: "Reviewed synthetic access",
      },
    });
    const body = {
      version: 1,
      decision: "Approved",
      reason: "Approved scoped synthetic access",
      password: config.DEV_PASSWORD,
      accessReviewDate: "2035-01-01T00:00:00Z",
    };
    expect(
      (await mutate(a, "/access-requests/" + intake.id + "/decision", body))
        .status,
    ).toBe(200);
    const u = await db.user.findUniqueOrThrow({
      where: { email: intake.email },
      include: { scopes: true },
    });
    expect(u.scopes[0].segmentId).toBe(insuranceId);
    expect(
      (await mutate(a, "/access-requests/" + intake.id + "/decision", body))
        .status,
    ).toBe(409);
    const own = await db.accessRequest.create({
      data: {
        name: "Alex Morgan",
        email: "admin@eqip.example",
        requestedRoleId: role.id,
        segmentId: insuranceId,
        reason: "Own access",
      },
    });
    expect(
      (await mutate(a, "/access-requests/" + own.id + "/decision", body))
        .status,
    ).toBe(403);
  });
  it("rejects intake without credentials and rolls back decision and audit", async () => {
    const a = await session(),
      role = await db.role.findUniqueOrThrow({
        where: { name: "Read Only User" },
      });
    const row = await db.accessRequest.create({
      data: {
        name: "Synthetic missing password",
        email: randomUUID() + "@eqip.example",
        requestedRoleId: role.id,
        segmentId: insuranceId,
        reason: "Missing initial credential",
      },
    });
    const count = await db.auditEvent.count();
    expect(
      (
        await mutate(a, "/access-requests/" + row.id + "/decision", {
          version: 1,
          decision: "Approved",
          reason: "Reviewed synthetic access",
          accessReviewDate: "2035-01-01T00:00:00Z",
        })
      ).status,
    ).toBe(422);
    expect(
      (await db.accessRequest.findUniqueOrThrow({ where: { id: row.id } }))
        .status,
    ).toBe("Pending");
    expect(await db.auditEvent.count()).toBe(count);
  });
  it("rejects and retains a reviewed decision reason", async () => {
    const a = await session(),
      role = await db.role.findFirstOrThrow();
    const row = await db.accessRequest.create({
      data: {
        name: "Synthetic rejected",
        email: randomUUID() + "@eqip.example",
        requestedRoleId: role.id,
        segmentId: insuranceId,
        reason: "Review request",
      },
    });
    const response = await mutate(
      a,
      "/access-requests/" + row.id + "/decision",
      {
        version: 1,
        decision: "Rejected",
        reason: "Insufficient scope justification",
      },
    );
    expect(response.status).toBe(200);
    expect(response.body.reviewerId).toBeTruthy();
    expect(response.body.decisionReason).toBe(
      "Insufficient scope justification",
    );
  });
  it("writes bounded settings, categorized audit and measured health", async () => {
    const a = await session();
    const key = "repository-import";
    const previous = await db.adminSetting.findFirst({
      where: { kind: "feature-flags", key },
    });
    try {
      await db.adminSetting.deleteMany({
        where: { kind: "feature-flags", key },
      });
      expect(
        (
          await mutate(a, "/configuration/feature-flags", {
            key,
            label: "Synthetic feature",
            enabled: false,
            version: 0,
          })
        ).status,
      ).toBe(201);
      const list = await request(app)
        .get("/api/v1/configuration/feature-flags")
        .set("Cookie", a.cookie);
      expect(list.status).toBe(200);
      expect(list.body.items.some((x: { key: string }) => x.key === key)).toBe(
        true,
      );
      const audit = await request(app)
        .get("/api/v1/audit?category=Configuration")
        .set("Cookie", a.cookie);
      expect(audit.status).toBe(200);
      expect(
        audit.body.items.some(
          (x: { action: string }) => x.action === "ConfigurationChanged",
        ),
      ).toBe(true);
      expect(JSON.stringify(audit.body)).not.toMatch(
        /passwordHash|tokenHash|csrfHash/,
      );
      const health = await request(app)
        .get("/api/v1/platform/health")
        .set("Cookie", a.cookie);
      expect(health.status).toBe(200);
      expect(health.body.database.latencyMs).toBeGreaterThanOrEqual(0);
      expect(
        (
          await mutate(a, "/configuration/retention", {
            key: "audit-history",
            label: "Retention",
            enabled: true,
            retentionDays: 20,
            version: 0,
          })
        ).status,
      ).toBe(422);
      expect((await mutate(a, "/configuration/arbitrary", {})).status).toBe(
        404,
      );
    } finally {
      await db.adminSetting.deleteMany({
        where: { kind: "feature-flags", key },
      });
      if (previous) await db.adminSetting.create({ data: previous });
    }
  });
  it("restricts delegated administrator to held scopes and prohibits escalation", async () => {
    const a = await session(),
      role = await db.role.findUniqueOrThrow({
        where: { name: "Program Manager" },
      });
    const previousGrants = await db.rolePermission.findMany({
      where: { roleId: role.id, resource: "admin" },
    });
    try {
      await db.rolePermission.createMany({
        data: ["View", "Administer"].map((permission) => ({
          roleId: role.id,
          resource: "admin",
          permission,
        })),
        skipDuplicates: true,
      });
      const created = await mutate(a, "/users", {
        ...(await userInput()),
        roleId: role.id,
        scopes: [
          { roleId: role.id, segmentId: insuranceId, applicationId: null },
        ],
      });
      expect(created.status).toBe(201);
      const login = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", origin)
        .send({ email: created.body.email, password: config.DEV_PASSWORD });
      expect(login.status).toBe(200);
      const scoped = {
        cookie: login.headers["set-cookie"][0],
        proof: login.body.csrfToken,
      };
      const list = await request(app)
        .get("/api/v1/users")
        .set("Cookie", scoped.cookie);
      expect(list.status).toBe(200);
      expect(
        list.body.items.some(
          (x: { role: string }) => x.role === "Platform Administrator",
        ),
      ).toBe(false);
      expect(
        (
          await request(app)
            .get("/api/v1/users?segmentId=10000000-0000-4000-8000-000000000002")
            .set("Cookie", scoped.cookie)
        ).status,
      ).toBe(403);
      expect(
        (
          await mutate(scoped, "/users", {
            ...(await userInput()),
            scopes: [
              {
                roleId: role.id,
                segmentId: "10000000-0000-4000-8000-000000000002",
                applicationId: null,
              },
            ],
          })
        ).status,
      ).toBe(403);
      await db.rolePermission.deleteMany({
        where: { roleId: role.id, resource: "admin" },
      });
      expect(
        (await request(app).get("/api/v1/users").set("Cookie", scoped.cookie))
          .status,
      ).toBe(403);
    } finally {
      await db.$transaction(async (tx) => {
        await tx.rolePermission.deleteMany({
          where: { roleId: role.id, resource: "admin" },
        });
        if (previousGrants.length)
          await tx.rolePermission.createMany({ data: previousGrants });
      });
    }
  });
});

describe("all administration configuration categories", () => {
  it.each([
    "segments",
    "applications",
    "test-types",
    "quality-gates",
    "governance-rules",
    "notifications",
    "scheduler",
    "integrations",
    "reference-data",
    "feature-flags",
    "retention",
  ])("checks current grants and invalid commands for %s", async (kind) => {
    const a = await session(),
      denied = await session("reader@eqip.example");
    expect(
      (
        await request(app)
          .get("/api/v1/configuration/" + kind)
          .set("Cookie", a.cookie)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/configuration/" + kind)
          .set("Cookie", denied.cookie)
      ).status,
    ).toBe(403);
    expect(
      (await mutate(a, "/configuration/" + kind, { unknown: true })).status,
    ).toBe(422);
  });
  it("saves and retrieves global template DTOs and rejects undeclared channels", async () => {
    const a = await session();
    // Enum-defined global templates retain their identity and version across runs.
    const existing = await db.adminNotificationTemplate.findUnique({
      where: { trigger: "Capacity Alert" },
    });
    const body = {
      trigger: "Capacity Alert",
      enabled: true,
      channels: ["InApp"],
      message: "Capacity {entityId}",
      version: existing?.version ?? 0,
    };
    const row = await mutate(a, "/configuration/notifications", body);
    expect(row.status).toBe(201);
    expect(row.body).toMatchObject({
      trigger: body.trigger,
      channels: body.channels,
      message: body.message,
    });
    expect(row.body.version).toBe(body.version + 1);
    expect(
      (
        await mutate(a, "/configuration/notifications", {
          ...body,
          channels: ["SMS"],
        })
      ).status,
    ).toBe(422);
    expect((await mutate(a, "/configuration/notifications", body)).status).toBe(
      409,
    );
  });
});

/** Exercise each delegated edit with durable version/audit state and exact owning grants. */
describe("delegated configuration final acceptance", () => {
  it.each([
    ["segments", "segments", "Edit"],
    ["applications", "applications", "Edit"],
    ["quality-gates", "releases", "Configure"],
    ["governance-rules", "governance", "Configure"],
    ["scheduler", "scheduling", "Edit"],
    ["integrations", "integrations", "Configure"],
  ])(
    "persists %s edits, rejects stale versions and revoked source grants",
    async (kind, resource, permission) => {
      const a = await session();
      const owner = await db.user.findUniqueOrThrow({
        where: { email: "admin@eqip.example" },
      });
      const application = await db.application.create({
        data: {
          code: randomUUID(),
          name: "Final delegated fixture",
          segmentId: insuranceId,
        },
      });
      const suite = await db.testSuite.create({
        data: {
          code: randomUUID(),
          name: "Final suite",
          type: "RegressionSuite",
          applicationId: application.id,
          ownerId: owner.id,
          executionFrequency: "OnDemand",
          environmentRequirements: [],
          testDataRequirements: [],
          linkedReleaseIds: [],
        },
      });
      let id: string, version: number, change: Record<string, unknown>;
      switch (kind) {
        case "segments": {
          const row = await db.segment.create({ data: { name: randomUUID() } });
          id = row.id;
          version = row.version;
          change = { name: "Final synthetic segment " + randomUUID() };
          break;
        }
        case "applications":
          id = application.id;
          version = application.version;
          change = { description: "Final delegated application edit" };
          break;
        case "quality-gates": {
          const release = await db.release.create({
            data: {
              code: randomUUID(),
              name: "Final release",
              applicationId: application.id,
              segmentId: insuranceId,
              ownerId: owner.id,
              qeOwnerId: owner.id,
              releaseDate: new Date("2035-01-01T00:00:00Z"),
            },
          });
          const row = await db.gateDefinition.create({
            data: {
              releaseId: release.id,
              name: "Test Planning Complete",
              rule: "planning",
              component: "Quality",
            },
          });
          id = row.id;
          version = row.version;
          change = { weight: 2 };
          break;
        }
        case "governance-rules": {
          const row = await db.procedure.create({
            data: {
              code: randomUUID(),
              name: "Final procedure",
              description: "Synthetic policy",
              segmentId: application.segmentId,
              applicationId: application.id,
              ownerId: owner.id,
              complianceRule: "Evidence",
              requiredEvidence: [],
              applicableTestTypes: [],
              applicableReleaseTypes: [],
            },
          });
          id = row.id;
          version = row.version;
          change = { description: "Final delegated governance edit" };
          break;
        }
        case "scheduler": {
          const row = await db.schedule.create({
            data: {
              name: "Final schedule",
              applicationId: application.id,
              suiteId: suite.id,
              ownerId: owner.id,
              environment: "Synthetic",
              frequency: "Once",
              timezone: "UTC",
              startTime: new Date("2035-01-01T00:00:00Z"),
              triggerType: "Automated",
              notificationRules: [],
              failureHandling: "Continue",
              retryLimit: 0,
              retryDelayMs: 1000,
            },
          });
          id = row.id;
          version = row.version;
          change = { name: "Final delegated schedule edit" };
          break;
        }
        default: {
          const row = await db.integration.create({
            data: {
              name: randomUUID(),
              systemType: "Work Management",
              segmentId: insuranceId,
              ownerId: owner.id,
              dataObjects: ["Requirements"],
            },
          });
          id = row.id;
          version = row.version;
          change = { retryLimit: 3 };
        }
      }
      const body = { id, version, ...change };
      const edited = await mutate(a, "/configuration/" + kind, body);
      expect(edited.status).toBe(201);
      expect(edited.body).toMatchObject({
        id,
        version: version + 1,
        ...change,
      });
      if (kind === "applications") {
        expect(
          await db.application.findUniqueOrThrow({ where: { id } }),
        ).toMatchObject({
          description: change.description,
          segmentId: application.segmentId,
          version: version + 1,
        });
        // Explicitly retaining segment_id still invokes the reverse-mapping guard.
        // Its table-specific expressions must not resolve team-only record fields.
        await db.$executeRaw`UPDATE applications SET segment_id=segment_id WHERE id=${id}::uuid`;
        expect(
          await db.application.findUniqueOrThrow({ where: { id } }),
        ).toMatchObject({
          description: change.description,
          segmentId: application.segmentId,
          version: version + 1,
        });
      }
      const detail = await request(app)
        .get("/api/v1/configuration/" + kind + "/" + id + "?q=absent&page=99")
        .set("Cookie", a.cookie);
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({
        id,
        version: version + 1,
        ...change,
      });
      const count = await db.auditEvent.count();
      expect(
        await db.auditEvent.count({
          where: { entityId: id, requestId: edited.headers["x-request-id"] },
        }),
      ).toBeGreaterThan(0);
      expect((await mutate(a, "/configuration/" + kind, body)).status).toBe(
        409,
      );
      expect(await db.auditEvent.count()).toBe(count);
      const grant = await db.rolePermission.findFirstOrThrow({
        where: { roleId: owner.roleId, resource, permission },
      });
      await db.rolePermission.delete({
        where: {
          roleId_resource_permission: {
            roleId: grant.roleId,
            resource: grant.resource,
            permission: grant.permission,
          },
        },
      });
      try {
        const denied = await mutate(a, "/configuration/" + kind, {
          ...body,
          version: version + 1,
        });
        expect(denied.status).toBe(403);
        expect(await db.auditEvent.count()).toBe(count);
      } finally {
        await db.rolePermission.create({ data: grant });
      }
      const after = await request(app)
        .get("/api/v1/configuration/" + kind + "/" + id)
        .set("Cookie", a.cookie);
      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({ version: version + 1, ...change });
    },
  );
  it.each([
    "test-types",
    "reference-data",
    "feature-flags",
    "retention",
    "notifications",
  ])(
    "resolves off-page %s detail and rejects cross-kind/missing identities",
    async (kind) => {
      const a = await session(),
        denied = await session("reader@eqip.example");
      const row =
        kind === "notifications"
          ? await db.adminNotificationTemplate.create({
              data: {
                trigger: "Final synthetic trigger " + randomUUID(),
                message: "Synthetic",
                channels: ["InApp"],
                enabled: true,
              },
            })
          : await db.adminSetting.create({
              data: {
                kind,
                key: randomUUID(),
                label: "Final detail",
                enabled: true,
              },
            });
      const url = "/api/v1/configuration/" + kind + "/" + row.id;
      expect(
        (
          await request(app)
            .get(url + "?page=100&q=absent")
            .set("Cookie", a.cookie)
            .expect(200)
        ).body.id,
      ).toBe(row.id);
      expect(
        (await request(app).get(url).set("Cookie", denied.cookie)).status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .get("/api/v1/configuration/" + kind + "/" + randomUUID())
            .set("Cookie", a.cookie)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get("/api/v1/configuration/arbitrary/" + row.id)
            .set("Cookie", a.cookie)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get("/api/v1/configuration/segments/" + row.id)
            .set("Cookie", a.cookie)
        ).status,
      ).toBe(404);
    },
  );
});

/** PATCH role contracts go through auth, Origin, CSRF and real PostgreSQL. */
describe("role grant mutation HTTP API", () => {
  it("persists replacement grants, increments version, audits, revokes sessions and rejects stale writes", async () => {
    const a = await session();
    const role = await db.role.findUniqueOrThrow({
      where: { name: "Developer" },
      include: { permissions: true },
    });
    const user = await db.user.findUniqueOrThrow({
      where: { email: "reader@eqip.example" },
    });
    const affectedSessions = await db.session.findMany({
      where: {
        user: {
          OR: [{ roleId: role.id }, { scopes: { some: { roleId: role.id } } }],
        },
      },
    });
    const permissions = [{ resource: "applications", permission: "View" }];
    try {
      await db.user.update({
        where: { id: user.id },
        data: { roleId: role.id },
      });
      const affected = await session(user.email);
      const before = await db.auditEvent.count({
        where: { action: "RoleChanged", entityId: role.id },
      });
      const edited = await mutate(
        a,
        "/roles/" + role.id,
        { version: role.version, permissions },
        "patch",
      );
      expect(edited.status).toBe(200);
      expect(edited.body).toEqual({
        id: role.id,
        name: role.name,
        version: role.version + 1,
        permissions: permissions.map((g) => ({ ...g, roleId: role.id })),
      });
      expect(
        await db.role.findUniqueOrThrow({
          where: { id: role.id },
          include: { permissions: true },
        }),
      ).toEqual(edited.body);
      expect(
        await db.auditEvent.count({
          where: {
            action: "RoleChanged",
            entityId: role.id,
            requestId: edited.headers["x-request-id"],
          },
        }),
      ).toBe(1);
      expect(
        await db.auditEvent.count({
          where: { action: "RoleChanged", entityId: role.id },
        }),
      ).toBe(before + 1);
      expect(
        (
          await request(app)
            .get("/api/v1/auth/me")
            .set("Cookie", affected.cookie)
        ).status,
      ).toBe(401);
      const sessions = await db.session.findMany({
        where: { userId: user.id },
      });
      expect(sessions.length).toBeGreaterThan(0);
      expect(sessions.every((x) => x.revokedAt !== null)).toBe(true);
      const stale = await mutate(
        a,
        "/roles/" + role.id,
        {
          version: role.version,
          permissions: [],
        },
        "patch",
      );
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe("CONFLICT");
      expect(
        await db.role.findUniqueOrThrow({
          where: { id: role.id },
          include: { permissions: true },
        }),
      ).toEqual(edited.body);
      expect(
        await db.auditEvent.count({
          where: { action: "RoleChanged", entityId: role.id },
        }),
      ).toBe(before + 1);
    } finally {
      await db.$transaction(async (tx) => {
        await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
        if (role.permissions.length)
          await tx.rolePermission.createMany({ data: role.permissions });
        await tx.role.update({
          where: { id: role.id },
          data: { version: role.version },
        });
        await tx.session.deleteMany({ where: { userId: user.id } });
        await tx.user.update({ where: { id: user.id }, data: user });
        for (const row of affectedSessions)
          await tx.session.update({
            where: { id: row.id },
            data: { revokedAt: row.revokedAt },
          });
      });
    }
    expect(
      await db.role.findUniqueOrThrow({
        where: { id: role.id },
        include: { permissions: true },
      }),
    ).toEqual(role);
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toEqual(
      user,
    );
  });

  it("rejects invalid, denied, unauthenticated, unsafe and missing role commands without mutation or audit", async () => {
    const a = await session(),
      denied = await session("reader@eqip.example");
    const role = await db.role.findUniqueOrThrow({
      where: { name: "Developer" },
      include: { permissions: true },
    });
    const path = "/roles/" + role.id;
    const body = {
      version: role.version,
      permissions: [{ resource: "applications", permission: "View" }],
    };
    const before = await db.auditEvent.count({
      where: { action: "RoleChanged" },
    });
    for (const invalid of [
      { ...body, version: 0 },
      { ...body, unknown: true },
      { ...body, permissions: [{ resource: "unknown", permission: "View" }] },
      {
        ...body,
        permissions: [{ resource: "applications", permission: "Root" }],
      },
      { ...body, permissions: [...body.permissions, ...body.permissions] },
      { permissions: body.permissions },
    ]) {
      const response = await mutate(a, path, invalid, "patch");
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    }
    const forbidden = await mutate(denied, path, body, "patch");
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");
    expect(
      (
        await request(app)
          .patch("/api/v1" + path)
          .send(body)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .patch("/api/v1" + path)
          .set("Cookie", a.cookie)
          .set("Origin", origin)
          .send(body)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch("/api/v1" + path)
          .set("Cookie", a.cookie)
          .set("Origin", "https://evil.example")
          .set("X-CSRF-Token", a.proof)
          .send(body)
      ).status,
    ).toBe(403);
    const missing = await mutate(a, "/roles/" + randomUUID(), body, "patch");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");
    expect((await mutate(a, "/roles/not-a-uuid", body, "patch")).status).toBe(
      422,
    );
    const readerRole = await db.role.findUniqueOrThrow({
      where: { name: "Read Only User" },
      include: { permissions: true },
    });
    const readOnly = await mutate(
      a,
      "/roles/" + readerRole.id,
      {
        version: readerRole.version,
        permissions: [{ resource: "applications", permission: "Edit" }],
      },
      "patch",
    );
    expect(readOnly.status).toBe(422);
    expect(readOnly.body.error.code).toBe("READ_ONLY");
    expect(
      await db.role.findUniqueOrThrow({
        where: { id: role.id },
        include: { permissions: true },
      }),
    ).toEqual(role);
    expect(
      await db.role.findUniqueOrThrow({
        where: { id: readerRole.id },
        include: { permissions: true },
      }),
    ).toEqual(readerRole);
    expect(
      await db.auditEvent.count({ where: { action: "RoleChanged" } }),
    ).toBe(before);
  });
});
