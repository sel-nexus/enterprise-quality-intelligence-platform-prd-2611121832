/** Verify personal service policies against actual PostgreSQL, never a mocked repository. */
import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/profile/service";
import { safePath } from "../src/features/profile/schema";
import { Actor } from "../src/types/contracts";
let actor: Actor;
beforeEach(async () => {
  const auth = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  actor = (await resolveSession(auth.token)).actor;
  await db.bookmark.deleteMany({ where: { userId: actor.userId } });
  await db.userPreference.deleteMany({ where: { userId: actor.userId } });
});
describe("personal workspace service", () => {
  it("persists own details without changing login, role or another identity", async () => {
    const old = await service.getProfile(actor);
    const other = await db.user.findUniqueOrThrow({
      where: { email: "admin@eqip.example" },
    });
    const p = await service.patchProfile(
      actor,
      {
        version: old.version,
        name: "Personal Name",
        contactEmail: "contact@eqip.example",
        contactPhone: "+1 555 0101",
      },
      randomUUID(),
    );
    expect(p.version).toBe(old.version + 1);
    expect(p.email).toBe(old.email);
    expect(p.role).toBe(old.role);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: actor.userId } }))
        .contactPhone,
    ).toBe("+1 555 0101");
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: other.id } })).name,
    ).toBe(other.name);
  });
  it.each(["roleId", "userId", "email", "status", "passwordHash", "scopes"])(
    "rejects privileged field %s",
    async (key) => {
      const p = await service.getProfile(actor);
      expect(() =>
        service.patchProfile(
          actor,
          { version: p.version, [key]: "forged" },
          randomUUID(),
        ),
      ).toThrow();
    },
  );
  it("fences concurrent same-version profile writes and preserves winner audit", async () => {
    const p = await service.getProfile(actor);
    const id = randomUUID();
    const outcomes = await Promise.allSettled([
      service.patchProfile(
        actor,
        { version: p.version, name: "First Name" },
        id,
      ),
      service.patchProfile(
        actor,
        { version: p.version, name: "Second Name" },
        id,
      ),
    ]);
    expect(outcomes.filter((v) => v.status === "fulfilled")).toHaveLength(1);
    expect(
      await db.auditEvent.count({
        where: { requestId: id, action: "ProfileUpdated" },
      }),
    ).toBe(1);
    expect((await service.getProfile(actor)).version).toBe(p.version + 1);
  });
  it("rereads preferences and bookmarks after actual writes and deletion", async () => {
    const p = await service.getPreferences(actor);
    const updated = await service.patchPreferences(
      actor,
      {
        version: p.version,
        dashboard: {
          view: "adoption",
          density: "compact",
          showInsights: false,
        },
        savedFilters: [{ name: "Overview filter", path: "/applications?q=claims" }],
      },
      randomUUID(),
    );
    expect(updated.version).toBe(2);
    expect((await service.getPreferences(actor)).dashboard.view).toBe(
      "adoption",
    );
    expect(
      (
        await db.userPreference.findUniqueOrThrow({
          where: { userId: actor.userId },
        })
      ).settings,
    ).toMatchObject({ dashboard: { density: "compact" } });
    const b = await service.createBookmark(
      actor,
      { name: "Overview", path: "/applications?q=claims" },
      randomUUID(),
    );
    expect((await service.getBookmarks(actor)).items).toContainEqual(b);
    await expect(
      service.deleteBookmark(actor, b.id, { version: 2 }, randomUUID()),
    ).rejects.toMatchObject({ status: 409 });
    await service.deleteBookmark(actor, b.id, { version: 1 }, randomUUID());
    expect(await db.bookmark.findUnique({ where: { id: b.id } })).toBeNull();
  });
  it("does not expose or delete another user bookmark", async () => {
    const admin = await login(
      { email: "admin@eqip.example", password: config.DEV_PASSWORD },
      undefined,
      randomUUID(),
    );
    const a = (await resolveSession(admin.token)).actor;
    await db.bookmark.deleteMany({
      where: { userId: a.userId, path: "/profile" },
    });
    const b = await service.createBookmark(
      a,
      { name: "Other owned", path: "/profile" },
      randomUUID(),
    );
    expect(
      (await service.getBookmarks(actor)).items.some((v) => v.id === b.id),
    ).toBe(false);
    await expect(
      service.deleteBookmark(actor, b.id, { version: 1 }, randomUUID()),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await db.bookmark.findUnique({ where: { id: b.id } }),
    ).not.toBeNull();
  });
  it("denies cross-scope and missing scope references before storing state", async () => {
    const foreign = await db.segment.findFirstOrThrow({
      where: { id: { notIn: actor.scopes.map((s) => s.segmentId) } },
    });
    await expect(
      service.createBookmark(
        actor,
        { name: "Foreign", path: "/applications?segmentId=" + foreign.id },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.patchPreferences(
        actor,
        { version: 1, favoriteApplicationIds: [randomUUID()] },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await db.bookmark.count({ where: { userId: actor.userId } })).toBe(
      0,
    );
  });
  it("rechecks retained actors after revocation and mismatched ownership", async () => {
    await db.session.update({
      where: { id: actor.sessionId },
      data: { revokedAt: new Date() },
    });
    await expect(service.getProfile(actor)).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      service.patchPreferences(
        actor,
        { version: 1, ai: { enabled: false, verbosity: "concise" } },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      service.getProfile({ ...actor, userId: randomUUID() }),
    ).rejects.toMatchObject({ status: 401 });
  });
  it("rechecks resource grants on saved reads after access removal", async () => {
    const scope = await db.userScope.findFirstOrThrow({
      where: { userId: actor.userId },
    });
    const b = await service.createBookmark(
      actor,
      {
        name: "Allowed app",
        path: "/applications?segmentId=" + scope.segmentId,
      },
      randomUUID(),
    );
    const old = await service.getPreferences(actor);
    await service.patchPreferences(
      actor,
      {
        version: old.version,
        savedFilters: [{ name: "Scoped", path: b.path }],
        favoriteSegmentIds: [scope.segmentId],
      },
      randomUUID(),
    );
    await db.userScope.delete({ where: { id: scope.id } });
    try {
      expect((await service.getBookmarks(actor)).items).toHaveLength(0);
      expect((await service.getPreferences(actor)).savedFilters).toHaveLength(
        0,
      );
      expect(
        (await service.getPreferences(actor)).favoriteSegmentIds,
      ).toHaveLength(0);
    } finally {
      const { id, userId, roleId, segmentId, applicationId } = scope;
      await db.userScope.create({
        data: { id, userId, roleId, segmentId, applicationId },
      });
    }
  });
  it("rolls back profile and preferences when PostgreSQL audit insertion fails", async () => {
    const p = await service.getProfile(actor);
    const old = await service.getPreferences(actor);
    const requestId = randomUUID();
    await db.$executeRawUnsafe(
      `CREATE FUNCTION profile_test_audit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id = '${requestId}' THEN RAISE EXCEPTION 'profile audit failure'; END IF; RETURN NEW; END $$`,
    );
    await db.$executeRawUnsafe(
      "CREATE TRIGGER profile_test_audit_fail BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION profile_test_audit_fail()",
    );
    try {
      await expect(
        service.patchProfile(
          actor,
          { version: p.version, name: "Rolled Back" },
          requestId,
        ),
      ).rejects.toThrow();
      await expect(
        service.patchPreferences(
          actor,
          {
            version: old.version,
            ai: { enabled: false, verbosity: "detailed" },
          },
          requestId,
        ),
      ).rejects.toThrow();
      expect((await service.getProfile(actor)).version).toBe(p.version);
      expect((await service.getPreferences(actor)).version).toBe(old.version);
    } finally {
      await db.$executeRawUnsafe(
        "DROP TRIGGER profile_test_audit_fail ON audit_events",
      );
      await db.$executeRawUnsafe("DROP FUNCTION profile_test_audit_fail()");
    }
  });
  it("enforces relational FK and positive version constraints in the actual database", async () => {
    await expect(
      db.bookmark.create({
        data: { userId: randomUUID(), name: "Bad owner", path: "/overview" },
      }),
    ).rejects.toThrow();
    await expect(
      db.bookmark.create({
        data: {
          userId: actor.userId,
          name: "Bad app",
          path: "/overview",
          applicationId: randomUUID(),
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.userPreference.create({ data: { userId: actor.userId, version: 0 } }),
    ).rejects.toThrow();
  });
  it.each([
    "https://evil.test",
    "//evil.test",
    "javascript:alert(1)",
    "/applications/../admin",
    "/applications%2f..%2fadmin",
    "/applications?redirect=https://evil.test",
    "/applications?q=%3Cscript%3E",
    "/applications?q=%27%3Bdrop+table+users",
    "/applications?segmentId=bad",
    "/applications?segmentId=10000000-0000-4000-8000-000000000001&segmentId=10000000-0000-4000-8000-000000000002",
    "/overview#evil",
    "/reports?category=unknown",
    "/overview?startDate=2026-02-31",
    "/overview?startDate=2026-04-02&endDate=2026-04-01",
    "/overview?constructor=x",
  ])("rejects unsafe URL %s", (path) => expect(safePath(path)).toBe(false));
});

it("accepts inert reports saved paths and rejects unknown categories, duplicate filters and public downloads", () => {
  expect(safePath("/reports?category=application&format=csv")).toBe(true);
  expect(safePath("/reports?category=unknown")).toBe(false);
  expect(safePath("/reports?category=application&category=executive")).toBe(false);
  expect(safePath("/exports/anything/download")).toBe(false);
});
