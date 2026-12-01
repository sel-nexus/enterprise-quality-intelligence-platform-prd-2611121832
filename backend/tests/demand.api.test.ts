/** Verify demand behavior against real isolated PostgreSQL, never database mocks. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as demand from "../src/features/demand/service";
import * as governance from "../src/features/governance/service";
/** Authenticate seeded identities through the real session service. */
async function auth(email = "admin@eqip.example") {
  const result = await login(
    { email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return { ...result, actor: (await resolveSession(result.token)).actor };
}
/** Create a full intake with authoritative portfolio and application references. */
async function fixture() {
  const user = await auth();
  const portfolio = await db.demandPortfolio.findFirstOrThrow({
    where: { segmentId: insuranceId, name: "Insurance" },
    include: { teams: true },
  });
  const app = await db.application.create({
    data: { code: randomUUID(), name: "Demand app", segmentId: insuranceId },
  });
  const input = {
    initiativeName: "Demand " + randomUUID(),
    requestType: "Test Automation Request",
    segmentId: insuranceId,
    portfolioId: portfolio.id,
    applicationId: app.id,
    businessPriority: "High",
    riskLevel: "Medium",
    requestedDate: new Date().toISOString(),
    targetGoLiveDate: new Date(Date.now() + 30 * 86400000).toISOString(),
    estimatedFte: "2.25",
    expectedValue: "Regression coverage",
    skillRequirements: ["API automation"],
    dependencies: ["Policy service"],
    environmentRequirements: ["QA"],
    testDataRequirements: ["Synthetic claims"],
    notes: "Non-sensitive",
    attachments: [
      { name: "plan.pdf", url: "https://simulation.example/plan.pdf" },
    ],
  };
  return { user, portfolio, app, input };
}
/** Move through triage using only legal versioned service transitions. */
async function queued() {
  const f = await fixture();
  let row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  row = (await demand.transition(
    f.user.actor,
    row.id,
    { version: row.version, status: "In Review", reason: "Triage" },
    randomUUID(),
  ))!;
  row = (await demand.transition(
    f.user.actor,
    row.id,
    { version: row.version, status: "Queued", reason: "Prioritized" },
    randomUUID(),
  ))!;
  return { ...f, row };
}

import request from "supertest";
import { createApp } from "../src/app";
const app = createApp();
/** Send a real cookie and CSRF proof through Express. */
function call(
  user: Awaited<ReturnType<typeof auth>>,
  method: "get" | "post" | "patch",
  path: string,
  body?: unknown,
) {
  const req = request(app)
    [method]("/api/v1" + path)
    .set("Cookie", `eqip_session=${user.token}`)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", user.dto.csrfToken);
  return body ? req.send(body) : req;
}
it("serves every endpoint and persisted lifecycle details with conflict responses", async () => {
  const f = await fixture();
  const created = await call(f.user, "post", "/demands", f.input);
  expect(created.status).toBe(201);
  expect(created.body.estimatedFte).toBe("2.25");
  const id = created.body.id;
  expect(
    (await call(f.user, "get", "/demands?applicationId=" + f.app.id)).body
      .total,
  ).toBe(1);
  expect((await call(f.user, "get", "/demands/" + id)).body.notes).toBe(
    "Non-sensitive",
  );
  expect(
    (await call(f.user, "get", "/demand/summary?applicationId=" + f.app.id))
      .body.totalFte,
  ).toBe("2.25");
  expect(
    (
      await call(f.user, "patch", "/demands/" + id, {
        version: 1,
        notes: "Triaged",
        reason: "Review",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call(f.user, "patch", "/demands/" + id, {
        version: 1,
        notes: "Stale",
        reason: "Review",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call(f.user, "post", `/demands/${id}/transition`, {
        version: 2,
        status: "In Review",
        reason: "Triage",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call(f.user, "post", `/demands/${id}/transition`, {
        version: 3,
        status: "Queued",
        reason: "Prioritize",
      })
    ).status,
  ).toBe(200);
  const approval = await call(
    f.user,
    "post",
    `/demands/${id}/request-approval`,
    { version: 4, reason: "Resources" },
  );
  expect(approval.status).toBe(200);
  expect(approval.body.approvals[0].demandVersion).toBe(5);
  expect(
    (await db.demand.findUniqueOrThrow({ where: { id } })).approvalStatus,
  ).toBe("Pending");
});
it.each([
  "/demands",
  "/demand/summary",
  "/demands/00000000-0000-4000-8000-000000000000",
])("requires sessions on GET %s", async (path) => {
  expect((await request(app).get("/api/v1" + path)).status).toBe(401);
});
it.each([
  "/demands",
  "/demands/00000000-0000-4000-8000-000000000000/transition",
  "/demands/00000000-0000-4000-8000-000000000000/request-approval",
])("requires CSRF for POST %s", async (path) => {
  const user = await auth();
  expect(
    (
      await request(app)
        .post("/api/v1" + path)
        .set("Cookie", `eqip_session=${user.token}`)
        .set("Origin", config.origins[0])
        .send({})
    ).status,
  ).toBe(403);
});
it("rejects invalid create, denied mutation and missing detail", async () => {
  const f = await fixture();
  expect(
    (await call(f.user, "post", "/demands", { ...f.input, estimatedFte: 2.25 }))
      .status,
  ).toBe(422);
  const reader = await auth("reader@eqip.example");
  expect((await call(reader, "post", "/demands", f.input)).status).toBe(403);
  expect((await call(f.user, "get", "/demands/" + randomUUID())).status).toBe(
    404,
  );
  expect((await call(f.user, "get", "/demands?sort=bad")).status).toBe(422);
});
it("returns 409 for premature approval/illegal transition and preserves DB state", async () => {
  const f = await fixture();
  const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  expect(
    (
      await call(f.user, "post", `/demands/${row.id}/request-approval`, {
        version: 1,
        reason: "Early",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call(f.user, "post", `/demands/${row.id}/transition`, {
        version: 1,
        status: "Closed",
        reason: "Skip",
      })
    ).status,
  ).toBe(409);
  expect(
    (await db.demand.findUniqueOrThrow({ where: { id: row.id } })).status,
  ).toBe("New");
});

const endpoints = [
  ["get", "/demands"],
  ["get", "/demand/summary"],
  ["get", "/demands/{id}"],
  ["post", "/demands"],
  ["patch", "/demands/{id}"],
  ["post", "/demands/{id}/transition"],
  ["post", "/demands/{id}/request-approval"],
] as const;
it.each(endpoints)(
  "rejects absent and expired sessions on %s %s",
  async (method, path) => {
    const f = await fixture();
    const url = path.replace("{id}", f.app.id);
    expect(
      (
        await request(app)
          [method]("/api/v1" + url)
          .send({})
      ).status,
    ).toBe(401);
    await db.session.update({
      where: { id: f.user.actor.sessionId },
      data: {
        createdAt: new Date(Date.now() - 60000),
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    expect(
      (await call(f.user, method, url, method === "get" ? undefined : {}))
        .status,
    ).toBe(401);
  },
);
it.each(endpoints.filter(([method]) => method !== "get"))(
  "rejects CSRF and foreign origin on %s %s",
  async (method, path) => {
    const f = await fixture();
    const url = path.replace("{id}", f.app.id);
    expect(
      (
        await request(app)
          [method]("/api/v1" + url)
          .set("Cookie", `eqip_session=${f.user.token}`)
          .set("Origin", config.origins[0])
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          [method]("/api/v1" + url)
          .set("Cookie", `eqip_session=${f.user.token}`)
          .set("X-CSRF-Token", f.user.dto.csrfToken)
          .set("Origin", "https://untrusted.example")
          .send({})
      ).status,
    ).toBe(403);
  },
);
it.each(endpoints)("validates invalid input on %s %s", async (method, path) => {
  const f = await fixture();
  const url = path.includes("{id}")
    ? path.replace("{id}", "not-a-uuid")
    : path + (method === "get" ? "?pageSize=101" : "");
  expect(
    (
      await call(
        f.user,
        method,
        url,
        method === "get"
          ? undefined
          : { version: 0, reason: "", unexpected: true },
      )
    ).status,
  ).toBe(422);
});
it.each(["patch", "transition", "request-approval"])(
  "denies reader %s and hides foreign-scope mutation without changing history",
  async (action) => {
    const f = await fixture();
    const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
    const reader = await auth("reader@eqip.example");
    const method = action === "patch" ? "patch" : "post";
    const suffix = action === "patch" ? "" : "/" + action;
    const body =
      action === "transition"
        ? { version: 1, status: "In Review", reason: "Triage" }
        : {
            version: 1,
            reason: "Review",
            ...(action === "patch" ? { notes: "Reader" } : {}),
          };
    expect(
      (await call(reader, method, "/demands/" + row.id + suffix, body)).status,
    ).toBe(403);
    const growth = await db.segment.findFirstOrThrow({
      where: { name: "Growth" },
    });
    const portfolio = await db.demandPortfolio.findFirstOrThrow({
      where: { segmentId: growth.id },
    });
    const hidden = (await demand.create(
      f.user.actor,
      {
        ...f.input,
        segmentId: growth.id,
        portfolioId: portfolio.id,
        applicationId: null,
      },
      randomUUID(),
    ))!;
    expect(
      (await call(reader, method, "/demands/" + hidden.id + suffix, body))
        .status,
    ).toBe(404);
    expect(await db.demandHistory.count({ where: { demandId: row.id } })).toBe(
      1,
    );
  },
);
it.each(["/demands", "/demand/summary"])(
  "scopes totals and choices on %s",
  async (path) => {
    const f = await fixture();
    const reader = await auth("reader@eqip.example");
    const growth = await db.segment.findFirstOrThrow({
      where: { name: "Growth" },
    });
    const result = await call(reader, "get", path + "?segmentId=" + growth.id);
    expect(result.status).toBe(200);
    if (path === "/demands") {
      expect(result.body.total).toBe(0);
      expect(
        result.body.choices.portfolios.every(
          (x: { segmentId: string }) => x.segmentId !== growth.id,
        ),
      ).toBe(true);
    } else {
      expect(result.body.totalFte).toBe("0.00");
      expect(
        result.body.pipeline.every(
          (x: { percentage: null }) => x.percentage === null,
        ),
      ).toBe(true);
    }
  },
);
it.each(["patch", "transition", "request-approval"])(
  "rejects stale %s and missing resource",
  async (action) => {
    const f = await queued();
    const method = action === "patch" ? "patch" : "post";
    const suffix = action === "patch" ? "" : "/" + action;
    const body = {
      version: 1,
      reason: "Stale",
      ...(action === "transition"
        ? { status: "On Hold" }
        : action === "patch"
          ? { notes: "Old" }
          : {}),
    };
    expect(
      (await call(f.user, method, "/demands/" + f.row.id + suffix, body))
        .status,
    ).toBe(409);
    expect(
      (await call(f.user, method, "/demands/" + randomUUID() + suffix, body))
        .status,
    ).toBe(404);
    expect((await demand.detail(f.user.actor, f.row.id)).version).toBe(3);
  },
);
it("returns related demand in application list/detail with independent demand visibility", async () => {
  const f = await fixture();
  const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  const detail = await call(f.user, "get", "/applications/" + f.app.id);
  expect(detail.status).toBe(200);
  expect(detail.body.demands[0]).toMatchObject({
    id: row.id,
    estimatedFte: "2.25",
  });
  const list = await call(
    f.user,
    "get",
    "/applications?applicationId=" + f.app.id,
  );
  expect(list.body.items[0].demands[0].id).toBe(row.id);
});
