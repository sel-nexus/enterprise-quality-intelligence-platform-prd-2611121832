/** Exercise capacity HTTP endpoints with sessions, CSRF and PostgreSQL. */

import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/capacity/service";
import { Prisma } from "@prisma/client";
/** Build independent portfolio, squad and authenticated test records. */
async function fixture() {
  const user = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(user.token)).actor;
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const p = await db.demandPortfolio.create({
    data: { name: "Capacity test", segmentId: segment.id },
  });
  const team = await db.demandTeam.create({
    data: { name: "QE", portfolioId: p.id },
  });
  const start = "2026-01-01T00:00:00.000Z",
    end = "2026-04-01T00:00:00.000Z";
  const input = {
    segmentId: segment.id,
    portfolioId: p.id,
    squadId: team.id,
    skill: "API",
    availableFte: "2.25",
    committedFte: "1.00",
    periodStart: start,
    periodEnd: end,
    provenance: "Test measured capacity",
  };
  return { user, actor, segment, p, team, input };
}

import request from "supertest";
import { createApp } from "../src/app";
const app = createApp();
/** Send the real session and mutation proof. */
function call(
  f: Awaited<ReturnType<typeof fixture>>,
  method: "get" | "post",
  path: string,
  body?: unknown,
) {
  const req = request(app)
    [method]("/api/v1/capacity" + path)
    .set("Cookie", `eqip_session=${f.user.token}`)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", f.user.dto.csrfToken);
  return body ? req.send(body) : req;
}
it.each([
  "/snapshots",
  "/summary",
  "/forecast",
  "/scenarios",
  "/scenarios/00000000-0000-4000-8000-000000000000",
])("requires sessions on %s", async (path) => {
  expect((await request(app).get("/api/v1/capacity" + path)).status).toBe(401);
});
it.each([
  "/snapshots",
  "/scenarios",
  "/scenarios/00000000-0000-4000-8000-000000000000/evaluate",
])("requires session on POST %s", async (path) => {
  expect(
    (
      await request(app)
        .post("/api/v1/capacity" + path)
        .send({})
    ).status,
  ).toBe(401);
});
it("persists snapshots, serves aggregates and rejects overlap and missing scenarios", async () => {
  const f = await fixture();
  const result = await call(f, "post", "/snapshots", f.input);
  expect(result.status).toBe(201);
  expect(result.body.availableFte).toBe("2.25");
  expect((await call(f, "post", "/snapshots", f.input)).status).toBe(409);
  for (const path of ["/snapshots", "/summary", "/forecast", "/scenarios"]) {
    expect(
      (await call(f, "get", path + "?segmentId=" + f.segment.id)).status,
    ).toBe(200);
  }
  expect(
    (
      await call(f, "post", "/scenarios/" + randomUUID() + "/evaluate", {
        version: 1,
      })
    ).status,
  ).toBe(404);
  expect(
    await db.auditEvent.count({ where: { entityId: result.body.id } }),
  ).toBe(1);
  expect(
    await db.notificationEvent.count({ where: { entityId: result.body.id } }),
  ).toBe(1);
});
it.each(["-1", "1e2", "1.001", "NaN", "01", 3, null])(
  "rejects strict decimal %s",
  async (value) => {
    const f = await fixture();
    expect(
      (await call(f, "post", "/snapshots", { ...f.input, availableFte: value }))
        .status,
    ).toBe(422);
    expect(
      await db.capacitySnapshot.count({ where: { segmentId: f.segment.id } }),
    ).toBe(0);
  },
);
it("rejects invalid dates, mappings, assignment sums, extra fields and CSRF", async () => {
  const f = await fixture();
  for (const edit of [
    { periodEnd: f.input.periodStart },
    { periodStart: "invalid" },
    { squadId: randomUUID() },
    { assignments: [{ demandId: randomUUID(), fte: "1" }] },
    { source: "Workday" },
  ])
    expect(
      (await call(f, "post", "/snapshots", { ...f.input, ...edit })).status,
    ).toBe(422);
  expect(
    (
      await request(app)
        .post("/api/v1/capacity/snapshots")
        .set("Cookie", `eqip_session=${f.user.token}`)
        .set("Origin", config.origins[0])
        .send(f.input)
    ).status,
  ).toBe(403);
});
it("serves scenario creation and evaluation and returns stale 409", async () => {
  const f = await fixture();
  const from = (await call(f, "post", "/snapshots", f.input)).body;
  const team = await db.demandTeam.create({
    data: { portfolioId: f.p.id, name: "Destination" },
  });
  const to = (
    await call(f, "post", "/snapshots", { ...f.input, squadId: team.id })
  ).body;
  const result = await call(f, "post", "/scenarios", {
    name: "Scenario API",
    reason: "Redistribute",
    segmentId: f.segment.id,
    transfers: [{ fromSnapshotId: from.id, toSnapshotId: to.id, fte: "0.25" }],
  });
  expect(result.status).toBe(201);
  expect(
    (
      await call(f, "post", `/scenarios/${result.body.id}/evaluate`, {
        version: 1,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call(f, "post", `/scenarios/${result.body.id}/evaluate`, {
        version: 1,
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await db.capacitySnapshot.findUniqueOrThrow({ where: { id: from.id } })
    ).availableFte.toFixed(2),
  ).toBe("2.25");
});

it.each(["/snapshots", "/summary", "/forecast", "/scenarios"])(
  "rejects malformed filters on %s",
  async (path) => {
    const f = await fixture();
    for (const query of [
      "portfolioId=bad",
      "from=invalid",
      "from=2026-04-01T00:00:00Z&to=2026-01-01T00:00:00Z",
      "page=0",
      "pageSize=101",
      "unknown=true",
    ])
      expect((await call(f, "get", path + "?" + query)).status).toBe(422);
  },
);
it.each([
  "/snapshots",
  "/scenarios",
  "/scenarios/00000000-0000-4000-8000-000000000000/evaluate",
])("rejects invalid origin and CSRF on %s", async (path) => {
  const f = await fixture();
  expect(
    (
      await request(app)
        .post("/api/v1/capacity" + path)
        .set("Cookie", `eqip_session=${f.user.token}`)
        .set("Origin", "https://untrusted.example")
        .set("X-CSRF-Token", f.user.dto.csrfToken)
        .send({})
    ).status,
  ).toBe(403);
  expect(
    (
      await request(app)
        .post("/api/v1/capacity" + path)
        .set("Cookie", `eqip_session=${f.user.token}`)
        .set("Origin", config.origins[0])
        .set("X-CSRF-Token", "invalid")
        .send({})
    ).status,
  ).toBe(403);
});
it("hides foreign scenarios and denies read-only mutations", async () => {
  const f = await fixture();
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const user = { ...f, user: reader };
  for (const path of ["/snapshots", "/summary", "/forecast", "/scenarios"]) {
    const res = await call(user, "get", path + "?segmentId=" + f.segment.id);
    expect(res.status).toBe(200);
    if (res.body.items) expect(res.body.items).toEqual([]);
  }
  expect((await call(user, "post", "/snapshots", f.input)).status).toBe(403);
  expect(
    (
      await call(user, "post", "/scenarios", {
        name: "Foreign scenario",
        reason: "Test permissions",
        segmentId: f.segment.id,
        transfers: [
          {
            fromSnapshotId: randomUUID(),
            toSnapshotId: randomUUID(),
            fte: "1",
          },
        ],
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call(user, "post", "/scenarios/" + randomUUID() + "/evaluate", {
        version: 1,
      })
    ).status,
  ).toBe(404);
});
it("creates assignment ledger and rejects duplicate or inconsistent commitments atomically", async () => {
  const f = await fixture();
  const demand = await db.demand.create({
    data: {
      code: randomUUID(),
      initiativeName: "Assigned",
      requestType: "Test Automation Request",
      requestorId: f.actor.userId,
      segmentId: f.segment.id,
      portfolioId: f.p.id,
      businessPriority: "High",
      riskLevel: "Low",
      requestedDate: new Date(f.input.periodStart),
      targetGoLiveDate: new Date("2026-02-01Z"),
      estimatedFte: "2",
      committedFte: "1",
      expectedValue: "Coverage",
      skillRequirements: ["API"],
    },
  });
  for (const assignments of [
    [{ demandId: demand.id, fte: "0" }],
    [{ demandId: demand.id, fte: "2" }],
    [{ demandId: demand.id, fte: "0.50" }],
    [
      { demandId: demand.id, fte: "0.50" },
      { demandId: demand.id, fte: "0.50" },
    ],
  ])
    expect(
      (await call(f, "post", "/snapshots", { ...f.input, assignments })).status,
    ).toBe(422);
  const response = await call(f, "post", "/snapshots", {
    ...f.input,
    assignments: [{ demandId: demand.id, fte: "1" }],
  });
  expect(response.status).toBe(201);
  expect(response.body.assignments[0].fte).toBe("1");
  expect(
    await db.portfolioAssignment.count({
      where: { snapshotId: response.body.id },
    }),
  ).toBe(1);
});

it("reads scenarios beyond list page and rejects missing, hidden and changed frozen scopes", async () => {
  const f = await fixture();
  const from = await service.create(f.actor, f.input, randomUUID());
  const team = await db.demandTeam.create({
    data: { portfolioId: f.p.id, name: "Other" },
  });
  const to = await service.create(
    f.actor,
    { ...f.input, squadId: team.id },
    randomUUID(),
  );
  const row = await service.createScenario(
    f.actor,
    {
      name: "Older decision",
      reason: "Private baseline",
      segmentId: f.segment.id,
      transfers: [
        { fromSnapshotId: from.id, toSnapshotId: to.id, fte: "0.25" },
      ],
    },
    randomUUID(),
  );
  for (let i = 0; i < 21; i++)
    await db.capacityScenario.create({
      data: {
        name: "Newer " + i,
        reason: "Pagination",
        segmentId: f.segment.id,
        baseline: [],
        transfers: [],
      },
    });
  const page = await call(f, "get", "/scenarios?segmentId=" + f.segment.id);
  expect(page.body.items.some((x: { id: string }) => x.id === row.id)).toBe(
    false,
  );
  const detail = await call(f, "get", "/scenarios/" + row.id);
  expect(detail.status).toBe(200);
  expect(detail.body.name).toBe("Older decision");
  expect(detail.body).not.toHaveProperty("baseline");
  expect((await call(f, "get", "/scenarios/" + randomUUID())).status).toBe(404);
  expect((await call(f, "get", "/scenarios/bad")).status).toBe(422);
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect(
    (await call({ ...f, user: reader }, "get", "/scenarios/" + row.id)).status,
  ).toBe(404);
  // Reader can see seeded segment, but not this frozen foreign capacity row.
  const visibleSegment = await db.segment.findFirstOrThrow({
    where: { name: "Insurance" },
  });
  const mixed = await db.capacityScenario.create({
    data: {
      name: "Frozen hidden",
      reason: "No leak",
      segmentId: visibleSegment.id,
      baseline: {
        rows: [{ segmentId: f.segment.id, applicationId: null }],
        demands: [],
      },
      transfers: [],
    },
  });
  const denied = await call(
    { ...f, user: reader },
    "get",
    "/scenarios/" + mixed.id,
  );
  expect(denied.status).toBe(403);
  expect(denied.body).not.toHaveProperty("name");
  const inventory = await call(
    f,
    "get",
    "/snapshots?segmentId=" + f.segment.id,
  );
  expect(Object.keys(inventory.body.items[0].portfolio).sort()).toEqual([
    "id",
    "name",
    "segmentId",
  ]);
  expect(inventory.body.items[0]).not.toHaveProperty("updatedAt");
});
