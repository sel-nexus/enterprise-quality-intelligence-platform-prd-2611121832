/** Verify identity policy against persisted PostgreSQL state, never a mocked repository. */
import { describe, it, expect } from "vitest";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import * as identity from "../src/features/identity/service";
const credentials = {
  email: "reader@eqip.example",
  password: config.DEV_PASSWORD,
};
const intake = {
  name: "Synthetic Requester",
  email: "pending@eqip.example",
  requestedRole: "Platform Administrator",
  segmentId: insuranceId,
  reason: "Need a reviewed internal quality assignment.",
};
describe("identity service persistence and fail-closed policy", () => {
  it("persists only hashed session material and last login with an audit event", async () => {
    const result = await identity.login(
      credentials,
      undefined,
      "service-login",
    );
    const stored = await db.session.findUniqueOrThrow({
      where: { tokenHash: identity.hashToken(result.token) },
    });
    expect(stored.tokenHash).not.toBe(result.token);
    expect(stored.csrfHash).not.toBe(result.dto.csrfToken);
    expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now());
    const user = await db.user.findUniqueOrThrow({
      where: { email: credentials.email },
    });
    expect(user.lastLogin).not.toBeNull();
    expect(
      await db.auditEvent.count({
        where: { requestId: "service-login", action: "LoginSucceeded" },
      }),
    ).toBeGreaterThan(0);
    const restored = await identity.resolveSession(result.token);
    expect(restored.dto.user.id).toBe(user.id);
    expect(restored.dto.permissions).toEqual([]);
    expect(JSON.stringify(restored.dto)).not.toMatch(
      /passwordHash|tokenHash|csrfHash/,
    );
  });
  it("rotates a presented cookie and makes its previous token unusable", async () => {
    const first = await identity.login(credentials, undefined, "first");
    const second = await identity.login(credentials, first.token, "rotated");
    expect(second.token).not.toBe(first.token);
    await expect(identity.resolveSession(first.token)).rejects.toMatchObject({
      status: 401,
    });
    expect((await identity.resolveSession(second.token)).actor.userId).toBe(
      second.dto.user.id,
    );
  });
  it.each([undefined, "malformed", "x".repeat(43)])(
    "rejects missing or unknown session %s",
    async (token) => {
      await expect(identity.resolveSession(token)).rejects.toMatchObject({
        status: 401,
      });
    },
  );
  it("rejects an expired session at its absolute expiry", async () => {
    const result = await identity.login(credentials, undefined, "expiry");
    await db.session.update({
      where: { tokenHash: identity.hashToken(result.token) },
      data: {
        createdAt: new Date(Date.now() - 60000),
        expiresAt: new Date(Date.now() - 1),
      },
    });
    await expect(identity.resolveSession(result.token)).rejects.toMatchObject({
      status: 401,
    });
  });
  it("revokes logout durably and records the actor without deleting history", async () => {
    const result = await identity.login(credentials, undefined, "login-out");
    const { actor } = await identity.resolveSession(result.token);
    await identity.logout(actor, "service-logout");
    const stored = await db.session.findUniqueOrThrow({
      where: { id: actor.sessionId },
    });
    expect(stored.revokedAt).not.toBeNull();
    await expect(identity.resolveSession(result.token)).rejects.toMatchObject({
      status: 401,
    });
    expect(
      await db.auditEvent.count({
        where: {
          actorId: actor.userId,
          action: "Logout",
          requestId: "service-logout",
        },
      }),
    ).toBeGreaterThan(0);
  });
  it.each(["missing@eqip.example", credentials.email])(
    "rejects wrong credentials and audits denial without storing secrets for %s",
    async (email) => {
      await expect(
        identity.login(
          { email, password: "wrong-password" },
          undefined,
          "denial",
        ),
      ).rejects.toMatchObject({ status: 401 });
      expect(await db.session.count()).toBe(0);
      expect(
        await db.auditEvent.count({
          where: { requestId: "denial", action: "LoginDenied" },
        }),
      ).toBeGreaterThan(0);
    },
  );
  it.each(["Disabled", "Pending"] as const)(
    "rejects inactive %s identity and invalidates existing sessions",
    async (status) => {
      const result = await identity.login(credentials, undefined, "active");
      await db.user.update({
        where: { email: credentials.email },
        data: { status },
      });
      await expect(identity.resolveSession(result.token)).rejects.toMatchObject(
        { status: 401 },
      );
      await expect(
        identity.login(credentials, undefined, "inactive"),
      ).rejects.toMatchObject({ status: 401 });
    },
  );
  it("requires correct CSRF proof and isolates segment permissions", async () => {
    const result = await identity.login(credentials, undefined, "scope");
    const { actor } = await identity.resolveSession(result.token);
    expect(identity.checkCsrf(actor, result.dto.csrfToken)).toBe(true);
    expect(identity.checkCsrf(actor, undefined)).toBe(false);
    expect(identity.checkCsrf(actor, "x".repeat(64))).toBe(false);
    expect(identity.checkCsrf(actor, "short")).toBe(false);
    expect(identity.can(actor, "identity", "View", insuranceId)).toBe(true);
    expect(identity.can(actor, "identity", "Administer", insuranceId)).toBe(
      false,
    );
    expect(
      identity.can(
        actor,
        "identity",
        "View",
        "10000000-0000-4000-8000-000000000002",
      ),
    ).toBe(false);
  });
  it("resolves permission changes fresh from PostgreSQL rather than stale session data", async () => {
    const result = await identity.login(credentials, undefined, "fresh");
    const scope = await db.userScope.findFirstOrThrow({
      where: { userId: result.dto.user.id },
    });
    const auditor = await db.role.findUniqueOrThrow({
      where: { name: "Auditor" },
    });
    try {
      await db.userScope.update({
        where: { id: scope.id },
        data: { roleId: auditor.id },
      });
      expect(
        (await identity.resolveSession(result.token)).dto.scopes[0].role,
      ).toBe("Auditor");
    } finally {
      await db.userScope.update({
        where: { id: scope.id },
        data: { roleId: scope.roleId },
      });
    }
  });
  it("allows administrator identity grants globally but denies ungranted resources", async () => {
    const result = await identity.login(
      { email: "admin@eqip.example", password: config.DEV_PASSWORD },
      undefined,
      "admin",
    );
    const { actor } = await identity.resolveSession(result.token);
    expect(identity.can(actor, "identity", "Administer", "unassigned")).toBe(
      true,
    );
    expect(identity.can(actor, "unknown", "Administer", insuranceId)).toBe(
      false,
    );
  });
  it("constrains vendor access to explicit applications and demand resources", async () => {
    const result = await identity.login(credentials, undefined, "vendor-scope");
    const { actor } = await identity.resolveSession(result.token);
    const scoped = {
      ...actor,
      scopes: [
        {
          ...actor.scopes[0],
          applicationId: "assigned-app",
          role: "Vendor Partner",
          permissions: [{ resource: "demand", permission: "View" }],
        },
      ],
    };
    expect(
      identity.can(scoped, "demand", "View", insuranceId, "assigned-app"),
    ).toBe(true);
    expect(
      identity.can(scoped, "demand", "View", insuranceId, "foreign-app"),
    ).toBe(false);
    expect(identity.can(scoped, "demand", "View", insuranceId)).toBe(false);
  });
  it("stores administrator access requests as pending without granting a user or scope", async () => {
    const beforeUsers = await db.user.count();
    const beforeScopes = await db.userScope.count();
    const result = await identity.requestAccess(intake, "intake");
    const stored = await db.accessRequest.findUniqueOrThrow({
      where: { id: result.id },
    });
    expect(stored.status).toBe("Pending");
    expect(await db.user.count()).toBe(beforeUsers);
    expect(await db.userScope.count()).toBe(beforeScopes);
    await expect(
      identity.login(
        { email: intake.email, password: config.DEV_PASSWORD },
        undefined,
        "pending-login",
      ),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      identity.requestAccess(intake, "duplicate"),
    ).rejects.toMatchObject({ code: "P2002" });
  });
  it.each([
    [{ ...intake, requestedRole: "Made up role" }, 422],
    [{ ...intake, segmentId: "99999999-0000-4000-8000-000000000001" }, 404],
  ])(
    "rejects missing role or segment without writing intake",
    async (input, status) => {
      await expect(
        identity.requestAccess(input, "invalid-reference"),
      ).rejects.toMatchObject({ status });
      expect(await db.accessRequest.count()).toBe(0);
    },
  );
  it.each([
    {},
    { ...intake, reason: "short" },
    { ...intake, status: "Approved" },
    { ...intake, email: "bad" },
  ])("rejects invalid or privileged intake %j", async (input) => {
    await expect(identity.requestAccess(input, "invalid")).rejects.toThrow();
    expect(await db.accessRequest.count()).toBe(0);
  });
  it("prevents audit history edits and deletes at the database boundary", async () => {
    const event = await db.auditEvent.create({
      data: { action: "ImmutableTest", requestId: "immutable" },
    });
    await expect(
      db.auditEvent.update({
        where: { id: event.id },
        data: { action: "Changed" },
      }),
    ).rejects.toThrow();
    await expect(
      db.auditEvent.delete({ where: { id: event.id } }),
    ).rejects.toThrow();
    expect(
      (await db.auditEvent.findUniqueOrThrow({ where: { id: event.id } }))
        .action,
    ).toBe("ImmutableTest");
  });
});
