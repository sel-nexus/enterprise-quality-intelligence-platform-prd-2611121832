/** Verify actual PostgreSQL administration invariants and transaction rollback. */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/admin/service";
import { featureEnabled, valueEnabled } from "../src/features/admin/repository";
import * as repositoryService from "../src/features/repository/service";
import * as integrationService from "../src/features/integrations/service";
import { testSchema } from "../src/features/repository/schema";
async function actor(email = "admin@eqip.example") {
  const l = await login(
    { email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return (await resolveSession(l.token)).actor;
}
async function input() {
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Read Only User" },
  });
  return {
    name: "Synthetic Admin Fixture",
    email: randomUUID() + "@eqip.example",
    roleId: role.id,
    status: "Active",
    authenticationSource: "Local",
    manager: "Synthetic Manager",
    vendorIndicator: false,
    accessReviewDate: "2035-01-01T00:00:00Z",
    password: config.DEV_PASSWORD,
    scopes: [{ roleId: role.id, segmentId: insuranceId, applicationId: null }],
  };
}
describe("administration service", () => {
  it("creates complete safe identities and revokes their sessions on assignment change", async () => {
    const a = await actor();
    const body = await input();
    const u = await service.createUser(a, body, randomUUID());
    expect(u.manager).toBe(body.manager);
    expect(u.scopes).toHaveLength(1);
    expect(JSON.stringify(u)).not.toMatch(/password|Hash/);
    const l = await login(
      { email: body.email, password: body.password },
      undefined,
      randomUUID(),
    );
    await service.patchUser(
      a,
      u.id,
      { version: u.version, scopes: [] },
      randomUUID(),
    );
    await expect(resolveSession(l.token)).rejects.toMatchObject({
      status: 401,
    });
    expect(
      await db.auditEvent.count({
        where: { entityId: u.id, action: "UserChanged" },
      }),
    ).toBe(1);
  });
  it("rejects last administrator disable without mutation or audit", async () => {
    const a = await actor();
    const old = await db.user.findUniqueOrThrow({ where: { id: a.userId } });
    const count = await db.auditEvent.count();
    await expect(
      service.patchUser(
        a,
        a.userId,
        {
          version: old.version,
          status: "Disabled",
          accessReviewDate: "2035-01-01T00:00:00Z",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "LAST_ADMIN" });
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: a.userId } })).status,
    ).toBe("Active");
    expect(await db.auditEvent.count()).toBe(count);
  });
  it("allows only one concurrent same-version update and rolls back the loser", async () => {
    const a = await actor();
    const u = await service.createUser(a, await input(), randomUUID());
    const writes = await Promise.allSettled([
      service.patchUser(
        a,
        u.id,
        { version: 1, name: "First writer" },
        randomUUID(),
      ),
      service.patchUser(
        a,
        u.id,
        { version: 1, name: "Second writer" },
        randomUUID(),
      ),
    ]);
    expect(writes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(
      (writes.find((x) => x.status === "rejected") as PromiseRejectedResult)
        .reason.status,
    ).toBe(409);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: u.id } })).version,
    ).toBe(2);
  });
  it("rechecks revoked current session even when passed a previously valid actor", async () => {
    const a = await actor();
    await db.session.update({
      where: { id: a.sessionId },
      data: { revokedAt: new Date() },
    });
    await expect(
      service.createUser(a, await input(), randomUUID()),
    ).rejects.toMatchObject({ status: 401 });
  });
  it("rejects invalid application/segment assignments and review dates", async () => {
    const a = await actor(),
      body = await input();
    await expect(
      service.createUser(
        a,
        {
          ...body,
          scopes: [{ ...body.scopes[0], applicationId: randomUUID() }],
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_ASSIGNMENT" });
    await expect(
      service.createUser(
        a,
        { ...body, accessReviewDate: "2000-01-01T00:00:00Z" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_REVIEW" });
    expect(
      await db.user.findUnique({ where: { email: body.email } }),
    ).toBeNull();
  });
  it("denies reader administration and safe scoped directory metadata", async () => {
    const a = await actor("reader@eqip.example");
    await expect(service.users(a, {})).rejects.toMatchObject({ status: 403 });
    await expect(service.audit(a, {})).rejects.toMatchObject({ status: 403 });
    await expect(service.health(a)).rejects.toMatchObject({ status: 403 });
  });
  it("persists bounded retention without purging history and detects stale policy", async () => {
    const a = await actor(),
      count = await db.auditEvent.count();
    const current = await db.adminSetting.findUnique({
      where: { kind_key: { kind: "retention", key: "audit-history" } },
    });
    const version = current?.version ?? 0;
    const row = (await service.configuration(
      a,
      "retention",
      {
        key: "audit-history",
        label: "Audit retention",
        enabled: true,
        retentionDays: 365,
        version,
      },
      randomUUID(),
    )) as { version: number };
    expect(row.version).toBe(version + 1);
    expect(await db.auditEvent.count()).toBe(count + 1);
    await expect(
      service.configuration(
        a,
        "retention",
        {
          key: "audit-history",
          label: "Audit retention",
          enabled: true,
          retentionDays: 365,
          version,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it.each([29, 3651, -1])(
    "rejects retention bounds %s",
    async (retentionDays) => {
      await expect(
        service.configuration(
          await actor(),
          "retention",
          {
            key: "audit-history",
            label: "Audit retention",
            enabled: true,
            retentionDays,
            version: 0,
          },
          randomUUID(),
        ),
      ).rejects.toBeDefined();
    },
  );
  it("changes held role grants and revokes affected sessions immediately", async () => {
    const a = await actor(),
      role = await db.role.findUniqueOrThrow({
        where: { name: "Developer" },
        include: { permissions: true },
      });
    const u = await service.createUser(
      a,
      {
        ...(await input()),
        roleId: role.id,
        scopes: [
          { segmentId: insuranceId, applicationId: null, roleId: role.id },
        ],
      },
      randomUUID(),
    );
    const l = await login(
      { email: u.email, password: config.DEV_PASSWORD },
      undefined,
      randomUUID(),
    );
    await service.patchRole(
      a,
      role.id,
      {
        version: role.version,
        permissions: [{ resource: "applications", permission: "View" }],
      },
      randomUUID(),
    );
    await expect(resolveSession(l.token)).rejects.toMatchObject({
      status: 401,
    });
    expect(await db.rolePermission.count({ where: { roleId: role.id } })).toBe(
      1,
    );
  });
  it("prevents role self escalation and read-only privilege assignment", async () => {
    const a = await actor();
    const admin = await db.role.findUniqueOrThrow({
      where: { name: "Platform Administrator" },
      include: { permissions: true },
    });
    await expect(
      service.patchRole(
        a,
        admin.id,
        {
          version: admin.version,
          permissions: [
            ...admin.permissions.map(({ resource, permission }) => ({
              resource,
              permission,
            })),
            { resource: "capacity", permission: "Administer" },
          ],
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    const reader = await db.role.findUniqueOrThrow({
      where: { name: "Read Only User" },
    });
    await expect(
      service.patchRole(
        a,
        reader.id,
        {
          version: reader.version,
          permissions: [{ resource: "admin", permission: "Administer" }],
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "READ_ONLY" });
  });
  it("denies direct database cross-segment foreign keys", async () => {
    const u = await db.user.findFirstOrThrow();
    const role = await db.role.findFirstOrThrow();
    await expect(
      db.userScope.create({
        data: {
          userId: u.id,
          roleId: role.id,
          segmentId: "10000000-0000-4000-8000-000000000002",
          applicationId: "20000000-0000-4000-8000-000000000001",
        },
      }),
    ).rejects.toBeDefined();
  });
  it("reports missing and measured running worker evidence", async () => {
    const a = await actor();
    await db.workerHeartbeat.deleteMany();
    expect((await service.health(a)).status).toBe("Degraded");
    await db.workerHeartbeat.create({
      data: {
        id: "admin-health-fixture",
        status: "Running",
        seenAt: new Date(),
      },
    });
    const h = await service.health(a);
    expect(h.status).toBe("Ready");
    expect(h.database.latencyMs).toBeGreaterThanOrEqual(0);
    await db.workerHeartbeat.update({
      where: { id: "admin-health-fixture" },
      data: { seenAt: new Date(0) },
    });
    expect((await service.health(a)).worker.status).toBe("Unavailable");
  });
  it("rolls back identity creation when its audit insert fails", async () => {
    const a = await actor(),
      body = await input();
    await db.$executeRawUnsafe(
      "CREATE FUNCTION admin_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='UserCreated' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$",
    );
    await db.$executeRawUnsafe(
      "CREATE TRIGGER admin_fixture_fail BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION admin_fixture_fail()",
    );
    try {
      await expect(
        service.createUser(a, body, randomUUID()),
      ).rejects.toBeDefined();
      expect(
        await db.user.findUnique({ where: { email: body.email } }),
      ).toBeNull();
    } finally {
      await db.$executeRawUnsafe(
        "DROP TRIGGER admin_fixture_fail ON audit_events",
      );
      await db.$executeRawUnsafe("DROP FUNCTION admin_fixture_fail()");
    }
  });
  it("delegates typed segment configuration and rejects arbitrary fields", async () => {
    const a = await actor();
    const row = (await service.configuration(
      a,
      "segments",
      { name: "Synthetic Admin Segment " + randomUUID() },
      randomUUID(),
    )) as { id: string };
    expect(
      await db.segment.findUnique({ where: { id: row.id } }),
    ).not.toBeNull();
    await expect(
      service.configuration(
        a,
        "segments",
        { name: "Injected segment", secret: "not-accepted" },
        randomUUID(),
      ),
    ).rejects.toBeDefined();
  });
});

/** Create a complete synthetic repository fixture without relying on unrelated feature seeding. */
async function testFixture() {
  const a = await actor();
  const app = await db.application.create({
    data: { name: "Admin synthetic application", segmentId: insuranceId },
  });
  return db.testCase.create({
    data: {
      code: "ADMIN-" + randomUUID(),
      name: "Admin policy fixture",
      type: "ManualTestCase",
      testingType: "Functional",
      applicationId: app.id,
      ownerId: a.userId,
      createdById: a.userId,
      priority: "Medium",
      status: "Draft",
      automationStatus: "Manual",
      framework: "",
      coverageArea: "Policy",
      portfolio: "Synthetic",
      project: "Synthetic",
      tags: [],
      evidenceRequirements: [],
      linkedRequirementId: null,
      linkedStoryId: null,
      linkedReleaseId: null,
    },
  });
}
describe("operational administration completion", () => {
  it.each(["feature-flags", "reference-data", "test-types", "retention"])(
    "rejects unknown or malformed %s commands",
    async (kind) => {
      await expect(
        service.configuration(
          await actor(),
          kind,
          {
            key: "unknown",
            label: "Unknown",
            enabled: true,
            value: "Unknown",
            version: 0,
          },
          randomUUID(),
        ),
      ).rejects.toBeDefined();
    },
  );
  it("enforces test and classification policies in typed repository writes and preserves history", async () => {
    const a = await actor(),
      old = await testFixture();
    const body = Object.fromEntries(
      Object.keys(testSchema.shape).map((k) => [k, old[k as keyof typeof old]]),
    );
    const key = old.type.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
    await service.configuration(
      a,
      "test-types",
      {
        key,
        label: "Test policy",
        enabled: false,
        value: old.type,
        version: 0,
      },
      randomUUID(),
    );
    try {
      await expect(
        repositoryService.createTest(
          a,
          { ...body, code: "POLICY-" + randomUUID() },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "DISABLED_REFERENCE" });
      expect(
        await db.testCase.findUnique({ where: { id: old.id } }),
      ).not.toBeNull();
      expect(await valueEnabled(db, "test-types", key)).toBe(false);
    } finally {
      await db.adminSetting.deleteMany({ where: { kind: "test-types", key } });
    }
    const ref = old.testingType
      .replace(/([a-z])([A-Z])/g, "$1-$2")
      .toLowerCase();
    await service.configuration(
      a,
      "reference-data",
      {
        key: ref,
        label: "Classification",
        enabled: false,
        value: old.testingType,
        version: 0,
      },
      randomUUID(),
    );
    try {
      await expect(
        repositoryService.createTest(
          a,
          { ...body, code: "POLICY-" + randomUUID() },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "DISABLED_REFERENCE" });
    } finally {
      await db.adminSetting.deleteMany({
        where: { kind: "reference-data", key: ref },
      });
    }
  });
  it("defaults runtime switches on and rejects import when explicitly disabled", async () => {
    const a = await actor();
    await db.adminSetting.deleteMany({
      where: { kind: "feature-flags", key: "repository-import" },
    });
    expect(await featureEnabled(db, "repository-import")).toBe(true);
    await service.configuration(
      a,
      "feature-flags",
      { key: "repository-import", label: "Import", enabled: false, version: 0 },
      randomUUID(),
    );
    const old = await testFixture();
    const body = Object.fromEntries(
      Object.keys(testSchema.shape).map((k) => [k, old[k as keyof typeof old]]),
    );
    try {
      await expect(
        repositoryService.importTests(
          a,
          { items: [{ ...body, code: "IMPORT-" + randomUUID() }] },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ code: "FEATURE_DISABLED" });
    } finally {
      await db.adminSetting.deleteMany({
        where: { kind: "feature-flags", key: "repository-import" },
      });
    }
  });
  it("applies global notification text and routing during delivery without changing own preferences", async () => {
    const a = await actor();
    await db.notificationEvent.updateMany({
      where: { processedAt: null },
      data: { processedAt: new Date() },
    });
    const row = (await service.configuration(
      a,
      "notifications",
      {
        trigger: "Integration Sync Failure",
        enabled: true,
        channels: ["InApp"],
        message: "Alert {trigger} for {entityId}",
        version: 0,
      },
      randomUUID(),
    )) as { version: number };
    const event = await db.notificationEvent.create({
      data: {
        sourceKey: randomUUID(),
        resource: "integrations",
        trigger: "Integration Sync Failure",
        segmentId: insuranceId,
        entityId: randomUUID(),
      },
    });
    await integrationService.deliver();
    const delivered = await db.notification.findMany({
      where: { eventId: event.id },
    });
    expect(delivered.length).toBeGreaterThan(0);
    expect(
      delivered.every(
        (x) =>
          x.channel === "InApp" &&
          x.message ===
            `Alert Integration Sync Failure for ${event.entityId}` &&
          x.templateVersion === row.version,
      ),
    ).toBe(true);
    await expect(
      service.configuration(
        a,
        "notifications",
        {
          trigger: "Integration Sync Failure",
          enabled: true,
          channels: ["InApp"],
          message: "Stale",
          version: 0,
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await db.adminNotificationTemplate.deleteMany({
      where: { trigger: "Integration Sync Failure" },
    });
  });
  it("retains one administrator under concurrent distinct self-disable requests", async () => {
    const a = await actor();
    const role = await db.role.findUniqueOrThrow({
      where: { name: "Platform Administrator" },
    });
    const u = await service.createUser(
      a,
      { ...(await input()), roleId: role.id, scopes: [] },
      randomUUID(),
    );
    const b = await actor(u.email),
      old = await db.user.findUniqueOrThrow({ where: { id: a.userId } });
    try {
      const results = await Promise.allSettled([
        service.patchUser(
          a,
          a.userId,
          {
            version: old.version,
            status: "Disabled",
            accessReviewDate: "2035-01-01T00:00:00Z",
          },
          randomUUID(),
        ),
        service.patchUser(
          b,
          b.userId,
          { version: u.version, status: "Disabled" },
          randomUUID(),
        ),
      ]);
      expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(
        (results.find((x) => x.status === "rejected") as PromiseRejectedResult)
          .reason.code,
      ).toBe("LAST_ADMIN");
      expect(
        await db.user.count({ where: { status: "Active", roleId: role.id } }),
      ).toBe(1);
    } finally {
      await db.user.update({
        where: { id: a.userId },
        data: { status: "Active" },
      });
      await db.user.update({
        where: { id: u.id },
        data: {
          status: "Disabled",
          roleId: (
            await db.role.findUniqueOrThrow({
              where: { name: "Read Only User" },
            })
          ).id,
        },
      });
    }
  });
  it("fences concurrent access decisions and rejects expired review dates atomically", async () => {
    const a = await actor(),
      role = await db.role.findUniqueOrThrow({
        where: { name: "Read Only User" },
      });
    const row = await db.accessRequest.create({
      data: {
        name: "Concurrent applicant",
        email: randomUUID() + "@eqip.example",
        requestedRoleId: role.id,
        segmentId: insuranceId,
        reason: "Synthetic review",
      },
    });
    await expect(
      service.decide(
        a,
        row.id,
        {
          version: 1,
          decision: "Approved",
          reason: "Reviewed synthetic request",
          password: config.DEV_PASSWORD,
          accessReviewDate: "2000-01-01T00:00:00Z",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_REVIEW" });
    expect(
      (await db.accessRequest.findUniqueOrThrow({ where: { id: row.id } }))
        .status,
    ).toBe("Pending");
    const results = await Promise.allSettled(
      ["First decision reason", "Second decision reason"].map((reason) =>
        service.decide(
          a,
          row.id,
          { version: 1, decision: "Rejected", reason },
          randomUUID(),
        ),
      ),
    );
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(
      (results.find((x) => x.status === "rejected") as PromiseRejectedResult)
        .reason.status,
    ).toBe(409);
  });
});
