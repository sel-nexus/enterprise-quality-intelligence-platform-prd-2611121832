/** Exercise all seven personal endpoints through real session/CSRF HTTP and PostgreSQL. */
import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
let app = createApp();
let cookie: string, csrf: string, userId: string;
beforeEach(async () => {
  app = createApp();
  const r = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email: "reader@eqip.example", password: config.DEV_PASSWORD });
  expect(r.status).toBe(200);
  cookie = r.headers["set-cookie"][0];
  csrf = r.body.csrfToken;
  userId = r.body.user.id;
  await db.bookmark.deleteMany({ where: { userId } });
  await db.userPreference.deleteMany({ where: { userId } });
});
/** Bind a test request to the authenticated browser-equivalent security context. */
function call(method: "get" | "post" | "patch" | "delete", path: string) {
  return request(app)
    [method]("/api/v1" + path)
    .set("Cookie", cookie)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", csrf);
}
describe("profile API", () => {
  it("returns safe fields and writes own profile with stale 409 and actual requery", async () => {
    const p = await call("get", "/profile");
    expect(p.status).toBe(200);
    expect(JSON.stringify(p.body)).not.toMatch(/passwordHash|tokenHash/);
    const result = await call("patch", "/profile").send({
      version: p.body.version,
      name: "API Personal Name",
      contactEmail: "api@eqip.example",
    });
    expect(result.status).toBe(200);
    expect((await call("get", "/profile")).body.name).toBe("API Personal Name");
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: userId } })).contactEmail,
    ).toBe("api@eqip.example");
    expect(
      (
        await call("patch", "/profile").send({
          version: p.body.version,
          name: "Stale",
        })
      ).status,
    ).toBe(409);
    expect(
      await db.auditEvent.count({
        where: {
          action: "ProfileUpdated",
          requestId: result.headers["x-request-id"],
        },
      }),
    ).toBe(1);
  });
  it("writes and rereads prefs, creates lists deletes bookmark and checks stale preferences", async () => {
    const p = await call("get", "/preferences");
    expect(p.status).toBe(200);
    const updated = await call("patch", "/preferences").send({
      version: p.body.version,
      defaultLandingPage: "/profile",
      ai: { enabled: false, verbosity: "detailed" },
      savedFilters: [{ name: "Claims", path: "/applications?q=claims" }],
    });
    expect(updated.status).toBe(200);
    expect((await call("get", "/preferences")).body.defaultLandingPage).toBe(
      "/profile",
    );
    expect(
      (
        await call("patch", "/preferences").send({
          version: p.body.version,
          defaultLandingPage: "/overview",
        })
      ).status,
    ).toBe(409);
    const b = await call("post", "/bookmarks").send({
      name: "Claims",
      path: "/applications?q=claims",
    });
    expect(b.status).toBe(201);
    expect((await call("get", "/bookmarks")).body.items).toContainEqual(b.body);
    expect(
      (
        await call("post", "/bookmarks").send({
          name: "Duplicate",
          path: b.body.path,
        })
      ).status,
    ).toBe(409);
    expect(
      (await call("delete", "/bookmarks/" + b.body.id).send({ version: 9 }))
        .status,
    ).toBe(409);
    expect(
      (await call("delete", "/bookmarks/" + b.body.id).send({ version: 1 }))
        .status,
    ).toBe(204);
    expect(
      await db.bookmark.findUnique({ where: { id: b.body.id } }),
    ).toBeNull();
  });
  it.each(["/profile", "/preferences", "/bookmarks"])(
    "requires auth and rejects userId query on %s",
    async (path) => {
      expect((await request(app).get("/api/v1" + path)).status).toBe(401);
      expect((await call("get", path + "?userId=" + userId)).status).toBe(422);
    },
  );
  it.each([
    ["patch", "/profile", { version: 1, name: "No CSRF" }],
    ["patch", "/preferences", { version: 1, defaultLandingPage: "/profile" }],
    ["post", "/bookmarks", { name: "No CSRF", path: "/profile" }],
  ] as const)("requires CSRF on %s %s", async (method, path, body) => {
    expect(
      (
        await request(app)
          [method]("/api/v1" + path)
          .set("Cookie", cookie)
          .set("Origin", config.origins[0])
          .send(body)
      ).status,
    ).toBe(403);
  });
  it.each([
    { version: 1, roleId: "admin" },
    { version: 1, userId: "other" },
    { version: 1, name: "" },
    { version: 1, contactEmail: "invalid" },
    { version: 1, contactPhone: "<script>" },
    { name: "Missing version" },
  ])("validates profile fields %j", async (body) =>
    expect((await call("patch", "/profile").send(body)).status).toBe(422),
  );
  it.each([
    "//external.test",
    "/overview?next=https://evil.test",
    "/overview?q=%3Cscript%3E",
    "/reports?next=https://evil.test",
    "/overview?applicationId=bad",
  ])("rejects unsafe bookmark %s", async (path) => {
    expect(
      (await call("post", "/bookmarks").send({ name: "Unsafe", path })).status,
    ).toBe(422);
    expect(await db.bookmark.count({ where: { userId } })).toBe(0);
  });
  it("rejects cross-scope without leaking labels or writing favorites", async () => {
    const foreign = await db.segment.findFirstOrThrow({
      where: { scopes: { none: { userId } } },
    });
    const r = await call("post", "/bookmarks").send({
      name: "Foreign",
      path: "/applications?segmentId=" + foreign.id,
    });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).not.toContain(foreign.name);
    expect(
      (
        await call("patch", "/preferences").send({
          version: 1,
          favoriteSegmentIds: [foreign.id],
        })
      ).status,
    ).toBe(403);
  });
  it("rejects forged role headers and denied destinations", async () => {
    expect(
      (
        await call("post", "/bookmarks")
          .set("X-Role", "Platform Administrator")
          .send({ name: "Privileged", path: "/admin" })
      ).status,
    ).toBe(403);
  });
  it("rejects bookmark owner injection and missing or malformed delete IDs", async () => {
    expect(
      (
        await call("post", "/bookmarks").send({
          name: "Injected",
          path: "/profile",
          userId,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(
          "delete",
          "/bookmarks/00000000-0000-4000-8000-000000000099",
        ).send({ version: 1 })
      ).status,
    ).toBe(404);
    expect(
      (await call("delete", "/bookmarks/bad").send({ version: 1 })).status,
    ).toBe(422);
  });
  it("rejects cookie replay after logout and preserves preferences across a new login", async () => {
    await call("patch", "/preferences").send({
      version: 1,
      defaultLandingPage: "/profile",
    });
    expect((await call("post", "/auth/logout")).status).toBe(200);
    expect((await call("get", "/profile")).status).toBe(401);
    const auth = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", config.origins[0])
      .send({ email: "reader@eqip.example", password: config.DEV_PASSWORD });
    cookie = auth.headers["set-cookie"][0];
    csrf = auth.body.csrfToken;
    expect((await call("get", "/preferences")).body.defaultLandingPage).toBe(
      "/profile",
    );
  });
  it.each([
    "/applications?tab=Application+Map&criticality=High&page=2&pageSize=10&sort=qualityScore",
    "/repository?tab=tests&automationStatus=Manual&startDate=2026-01-01T00%3A00%3A00.000Z",
    "/sprint?tab=stories&view=Jira&pi=2&project=Claims",
    "/executions?viewLog=All&resultDensity=compact&resultQ=claims",
    "/scheduling?framework=Playwright",
    "/production?tab=events&startDate=2026-01-01T00%3A00%3A00.000Z",
    "/demand?view=roadmap&from=2026-01-01T00%3A00%3A00.000Z",
    "/capacity?skill=Automation&from=2026-01-01T00%3A00%3A00.000Z",
    "/graph?mode=search&query=claims&depth=2&limit=10",
    "/integrations?tab=notifications&notificationunread=true&notificationpage=2",
    "/reports",
    "/reports?category=executive&format=pdf&pageSize=10",
  ])("persists actual feature query vocabulary %s", async path => {
    const result = await call("post", "/bookmarks").send({name:"Feature view",path});
    expect(result.status).toBe(201);
    expect((await call("get", "/bookmarks")).body.items).toContainEqual(result.body);
    expect(await db.bookmark.count({where:{userId,path}})).toBe(1);
    expect((await call("post", "/bookmarks").send({name:"Duplicate",path})).status).toBe(409);
  });
  it.each([
    "/applications?startDate=2026-01-01T00:00:00.000Z", "/capacity?q=ignored",
    "/graph?segmentId=10000000-0000-4000-8000-000000000001", "/profile?tab=users",
    "/applications?tab=Map", "/applications?detail=invalid", "/demand?view=invalid",
    "/repository?status=invalid", "/applications?pageSize=101", "/sprint?pi=0",
    "/applications?q=a&q=b", "/overview?q=ignored",
    "/reports?unsupported=true",
  ])("rejects invalid or unsupported route query %s without writing", async path => {
    expect((await call("post", "/bookmarks").send({name:"Invalid",path})).status).toBe(422);
    expect(await db.bookmark.count({where:{userId}})).toBe(0);
  });
  it("checks detail scope independently of forged application filter", async () => {
    const scope = await db.userScope.findFirstOrThrow({where:{userId}});
    const foreignSegment = await db.segment.findFirstOrThrow({where:{scopes:{none:{userId}}}});
    const own = await db.application.create({data:{name:"Own profile fixture",segmentId:scope.segmentId}});
    const foreign = await db.application.create({data:{name:"Foreign profile fixture",segmentId:foreignSegment.id}});
    for(const path of ["/applications?detail="+foreign.id, "/applications?detail="+foreign.id+"&applicationId="+own.id]) {
      expect((await call("post", "/bookmarks").send({name:"Foreign detail",path})).status).toBe(403);
    }
    expect((await call("post", "/bookmarks").send({name:"Own detail",path:"/applications?detail="+own.id})).status).toBe(201);
    await db.bookmark.deleteMany({where:{userId}});
    await db.application.deleteMany({where:{id:{in:[own.id,foreign.id]}}});
  });
  it("returns bounded deterministic visible pages beyond 100 and permits deleting a later bookmark", async () => {
    await db.bookmark.createMany({data:Array.from({length:125},(_,i) => ({userId,name:"Paged "+i,path:"/applications?q=paged"+i}))});
    const first = (await call("get", "/bookmarks?page=1&pageSize=100")).body;
    const second = (await call("get", "/bookmarks?page=2&pageSize=100")).body;
    expect(first.items).toHaveLength(100); expect(second.items).toHaveLength(25);
    expect(second).toMatchObject({total:125,page:2,pageSize:100});
    expect(new Set([...first.items,...second.items].map(x=>x.id)).size).toBe(125);
    expect((await call("delete", "/bookmarks/"+second.items[0].id).send({version:1})).status).toBe(204);
    expect((await call("get", "/bookmarks?page=8&pageSize=20")).body.items).toEqual([]);
    for(const query of ["page=0", "pageSize=101", "page=1&page=2", "page=bad"]) expect((await call("get", "/bookmarks?"+query)).status).toBe(422);
  });
  it("rejects duplicate and oversized saved filter lists", async () => {
    const item={name:"Personal",path:"/profile"};
    for(const savedFilters of [[item,item],Array.from({length:31},()=>item)]) {
      expect((await call("patch", "/preferences").send({version:1,savedFilters})).status).toBe(422);
    }
  });

});
