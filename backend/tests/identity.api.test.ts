/** Exercise the real identity HTTP surface against isolated PostgreSQL. */
import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { hashToken } from "../src/features/identity/service";
const origin = config.origins[0];
const credentials = {
  email: "reader@eqip.example",
  password: config.DEV_PASSWORD,
};
const intake = {
  name: "Synthetic API Requester",
  email: "api-pending@eqip.example",
  requestedRole: "Platform Administrator",
  segmentId: insuranceId,
  reason: "Need a reviewed internal application assignment.",
};
describe("identity API", () => {
  it("issues safe cookie sessions, rereads me, revokes logout, and denies replay", async () => {
    const app = createApp();
    const login = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send(credentials);
    expect(login.status).toBe(200);
    const cookie = login.headers["set-cookie"][0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\/api/);
    const token = cookie.split(";")[0].split("=")[1];
    expect(
      await db.session.findUnique({ where: { tokenHash: hashToken(token) } }),
    ).not.toBeNull();
    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(credentials.email);
    expect(me.body.csrfToken).toBe(login.body.csrfToken);
    expect(JSON.stringify(me.body)).not.toMatch(
      /passwordHash|tokenHash|csrfHash|EqipDemo/,
    );
    const logout = await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", origin)
      .set("Cookie", cookie)
      .set("X-CSRF-Token", me.body.csrfToken);
    expect(logout.status).toBe(200);
    expect(logout.headers["set-cookie"][0]).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(
      (await request(app).get("/api/v1/auth/me").set("Cookie", cookie)).status,
    ).toBe(401);
    expect(
      (
        await db.session.findUniqueOrThrow({
          where: { tokenHash: hashToken(token) },
        })
      ).revokedAt,
    ).not.toBeNull();
  });
  it.each([undefined, "forged", "x".repeat(64)])(
    "rejects absent or forged CSRF without revoking the session %s",
    async (proof) => {
      const app = createApp();
      const login = await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", origin)
        .send(credentials);
      expect(login.status).toBe(200);
      const cookie = login.headers["set-cookie"][0];
      let call = request(app)
        .post("/api/v1/auth/logout")
        .set("Origin", origin)
        .set("Cookie", cookie);
      if (proof) call = call.set("X-CSRF-Token", proof);
      const denied = await call;
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe("CSRF_DENIED");
      expect(
        (await request(app).get("/api/v1/auth/me").set("Cookie", cookie))
          .status,
      ).toBe(200);
    },
  );
  it("rejects foreign-session CSRF proof", async () => {
    const app = createApp();
    const first = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send(credentials);
    expect(first.status).toBe(200);
    const second = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send(credentials);
    expect(second.status).toBe(200);
    const result = await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", origin)
      .set("Cookie", first.headers["set-cookie"][0])
      .set("X-CSRF-Token", second.body.csrfToken);
    expect(result.status).toBe(403);
  });
  it.each([
    "/api/v1/auth/login",
    "/api/v1/auth/logout",
    "/api/v1/access-requests",
  ])("rejects unsafe origin for %s", async (path) => {
    const result = await request(createApp())
      .post(path)
      .set("Origin", "https://foreign.example")
      .send(credentials);
    expect(result.status).toBe(403);
    expect(result.body.error.code).toBe("ORIGIN_DENIED");
  });
  it("rejects missing origin even for unauthenticated login", async () => {
    expect(
      (await request(createApp()).post("/api/v1/auth/login").send(credentials))
        .status,
    ).toBe(403);
  });
  it.each(["/api/v1/auth/me", "/api/v1/auth/logout"])(
    "denies unauthenticated %s and ignores client persona headers",
    async (path) => {
      const app = createApp();
      const call = path.endsWith("me")
        ? request(app).get(path)
        : request(app).post(path).set("Origin", origin);
      const result = await call
        .set("X-Persona", "Platform Administrator")
        .set("X-User-Id", "fake");
      expect(result.status).toBe(401);
      expect(result.body.error.requestId).toBeTruthy();
    },
  );
  it("rejects expired cookies at the HTTP boundary", async () => {
    const app = createApp();
    const login = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send(credentials);
    expect(login.status).toBe(200);
    const cookie = login.headers["set-cookie"][0];
    const token = cookie.split(";")[0].split("=")[1];
    await db.session.update({
      where: { tokenHash: hashToken(token) },
      data: {
        createdAt: new Date(Date.now() - 60000),
        expiresAt: new Date(Date.now() - 1),
      },
    });
    expect(
      (await request(app).get("/api/v1/auth/me").set("Cookie", cookie)).status,
    ).toBe(401);
  });
  it.each([
    {},
    { email: "bad", password: "x" },
    { ...credentials, role: "Platform Administrator" },
    { ...credentials, password: 42 },
  ])("returns 422 for invalid login %j", async (body) => {
    const result = await request(createApp())
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send(body);
    expect(result.status).toBe(422);
    expect(result.body.error.code).toBe("VALIDATION_ERROR");
  });
  it("returns 401 with no cookie for wrong password", async () => {
    const result = await request(createApp())
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send({ ...credentials, password: "wrong" });
    expect(result.status).toBe(401);
    expect(result.headers["set-cookie"]).toBeUndefined();
    expect(JSON.stringify(result.body)).not.toMatch(
      /stack|passwordHash|tokenHash/,
    );
  });
  it("persists pending requests, forbids privilege injection, and returns duplicate conflict", async () => {
    const app = createApp();
    const result = await request(app)
      .post("/api/v1/access-requests")
      .set("Origin", origin)
      .send(intake);
    expect(result.status).toBe(201);
    expect(result.body.status).toBe("Pending");
    expect(
      (
        await db.accessRequest.findUniqueOrThrow({
          where: { id: result.body.id },
        })
      ).status,
    ).toBe("Pending");
    expect(
      await db.user.findUnique({ where: { email: intake.email } }),
    ).toBeNull();
    expect(
      (
        await request(app)
          .post("/api/v1/access-requests")
          .set("Origin", origin)
          .send(intake)
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post("/api/v1/access-requests")
          .set("Origin", origin)
          .send({ ...intake, email: "inject@eqip.example", status: "Approved" })
      ).status,
    ).toBe(422);
  });
  it.each([
    [{ ...intake, segmentId: "bad" }, 422],
    [{ ...intake, requestedRole: "Unknown" }, 422],
    [{ ...intake, segmentId: "99999999-0000-4000-8000-000000000001" }, 404],
    [{ ...intake, reason: "short" }, 422],
  ])("rejects invalid access intake %j", async (body, status) => {
    const result = await request(createApp())
      .post("/api/v1/access-requests")
      .set("Origin", origin)
      .send(body);
    expect(result.status).toBe(status);
    expect(await db.accessRequest.count()).toBe(0);
  });
  it("requires CSRF for authenticated access intake and preserves nonprivilege", async () => {
    const app = createApp();
    const login = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send(credentials);
    expect(login.status).toBe(200);
    const cookie = login.headers["set-cookie"][0];
    const denied = await request(app)
      .post("/api/v1/access-requests")
      .set("Origin", origin)
      .set("Cookie", cookie)
      .send(intake);
    expect(denied.status).toBe(403);
    const accepted = await request(app)
      .post("/api/v1/access-requests")
      .set("Origin", origin)
      .set("Cookie", cookie)
      .set("X-CSRF-Token", login.body.csrfToken)
      .send(intake);
    expect(accepted.status).toBe(201);
    expect(
      await db.user.findUnique({ where: { email: intake.email } }),
    ).toBeNull();
  });
  it("bounds authentication attempts", async () => {
    const app = createApp();
    for (let index = 0; index < config.AUTH_RATE_LIMIT; index++)
      await request(app)
        .post("/api/v1/auth/login")
        .set("Origin", origin)
        .send({})
        .expect(422);
    const result = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send({});
    expect(result.status).toBe(429);
    expect(result.body.error.code).toBe("RATE_LIMITED");
  });
  it("handles malformed JSON, oversized input, unknown routes, and liveness safely", async () => {
    const app = createApp();
    const malformed = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .set("Content-Type", "application/json")
      .send("{");
    expect(malformed.status).toBe(422);
    expect(malformed.body.error.code).toBe("INVALID_JSON");
    const large = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send({ password: "x".repeat(20000) });
    expect(large.status).toBe(413);
    const auth = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", origin)
      .send(credentials);
    expect(auth.status).toBe(200);
    expect(
      (
        await request(app)
          .get("/api/v1/unknown")
          .set("Cookie", auth.headers["set-cookie"][0])
      ).status,
    ).toBe(404);
    expect((await request(app).get("/api/health").expect(200)).body).toEqual({
      status: "ok",
    });
  });
});

/** One invalid field at a time must fail before identity persistence. */
it.each([
  ...["email", "password"].map((field) => ["/auth/login", field, undefined]),
  ...["name", "email", "requestedRole", "segmentId", "reason"].map((field) => [
    "/access-requests",
    field,
    undefined,
  ]),
  ...["email", "password"].flatMap((field) =>
    [42, null, [], {}].map((value) => ["/auth/login", field, value]),
  ),
  ...["name", "email", "requestedRole", "segmentId", "reason"].flatMap(
    (field) =>
      [42, null, [], {}].map((value) => ["/access-requests", field, value]),
  ),
  ["/auth/login", "email", "   "],
  ["/auth/login", "password", ""],
  ["/auth/login", "password", "x".repeat(129)],
  ...["name", "requestedRole", "reason"].flatMap((field) =>
    ["   ", "x"].map((value) => ["/access-requests", field, value]),
  ),
  ["/access-requests", "name", "x".repeat(101)],
  ["/access-requests", "requestedRole", "x".repeat(101)],
  ["/access-requests", "reason", "x".repeat(1001)],
])(
  "rejects isolated identity field %s %s %j without writes",
  async (path, field, value) => {
    const body: Record<string, unknown> = {
      ...(path === "/auth/login" ? credentials : intake),
    };
    if (value === undefined) delete body[String(field)];
    else body[String(field)] = value;
    const before = {
      sessions: await db.session.findMany(),
      requests: await db.accessRequest.findMany(),
      users: await db.user.findMany(),
      audits: await db.auditEvent.count(),
    };
    const result = await request(createApp())
      .post("/api/v1" + path)
      .set("Origin", origin)
      .send(body);
    expect(result.status).toBe(422);
    expect(result.body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(result.body.error.fields)).toEqual([field]);
    expect(result.body.error.fields[String(field)].length).toBeGreaterThan(0);
    expect(result.headers["set-cookie"]).toBeUndefined();
    expect(await db.session.findMany()).toEqual(before.sessions);
    expect(await db.accessRequest.findMany()).toEqual(before.requests);
    expect(await db.user.findMany()).toEqual(before.users);
    expect(await db.auditEvent.count()).toBe(before.audits);
  },
);
it.each([2, 100])(
  "accepts access name boundary %i and normalizes whitespace/email",
  async (length) => {
    const result = await request(createApp())
      .post("/api/v1/access-requests")
      .set("Origin", origin)
      .send({
        ...intake,
        name: "  " + "x".repeat(length) + "  ",
        email: "  API-PENDING@EQIP.EXAMPLE  ",
        reason: "r".repeat(length === 2 ? 10 : 1000),
      });
    expect(result.status).toBe(201);
    const saved = await db.accessRequest.findUniqueOrThrow({
      where: { id: result.body.id },
    });
    expect(saved.name).toBe("x".repeat(length));
    expect(saved.email).toBe(intake.email);
    expect(saved.reason.length).toBe(length === 2 ? 10 : 1000);
  },
);
