/** Exercise real persisted graph behavior without database mocks. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import { config } from "../src/config";
import * as graph from "../src/features/graph/service";
/** Create independent graph-owned contexts for each assertion. */
async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Graph claims " + randomUUID(),
      segmentId: insuranceId,
    },
  });
  const req = await db.requirement.create({
    data: {
      code: randomUUID(),
      name: "Uncovered graph requirement",
      applicationId: app.id,
      ownerId: actor.userId,
      description: "Graph fixture",
      portfolio: "Graph",
      project: "Graph",
      squad: "Graph",
      sprint: "Graph",
      pi: 1,
      status: "New",
      acceptanceCriteria: "Trace real graph coverage",
    },
  });
  const extra = await db.graphContext.create({
    data: {
      applicationId: app.id,
      kind: "Team",
      key: randomUUID(),
      name: "Graph team context",
    },
  });
  await db.graphNode.create({
    data: {
      applicationId: app.id,
      kind: "Team",
      contextId: extra.id,
      label: extra.name,
      sourceResource: "applications",
      sourceVersion: 1,
    },
  });
  const result = await graph.query(actor, { applicationId: app.id, depth: 0 });
  const root = result.nodes.find((n) => n.kind === "Application")!;
  const gap = result.nodes.find((n) => n.kind === "Requirement")!;
  return { auth, actor, app, root, gap, req };
}

import request from "supertest";
import { createApp } from "../src/app";
const app = createApp();
/** Send real cookie and CSRF headers to the in-process HTTP boundary. */
function call(
  f: Awaited<ReturnType<typeof fixture>>,
  method: "get" | "post" | "delete",
  path: string,
  body?: unknown,
) {
  const req = request(app)
    [method]("/api/v1" + path)
    .set("Cookie", `eqip_session=${f.auth.token}`)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", f.auth.dto.csrfToken);
  return body ? req.send(body) : req;
}
it.each([
  ["get", "/graph"],
  ["post", "/graph/query"],
  ["post", "/graph/edges"],
  ["delete", "/graph/edges/" + randomUUID()],
] as const)("requires authentication %s %s", async (method, path) => {
  expect(
    (
      await request(app)
        [method]("/api/v1" + path)
        .send({})
    ).status,
  ).toBe(401);
});
it.each(["impact", "coverage", "root-cause", "search"])(
  "queries real persisted %s mode",
  async (mode) => {
    const f = await fixture();
    const response = await call(f, "post", "/graph/query", {
      mode,
      nodeId: f.root.id,
    });
    expect(response.status).toBe(200);
    expect(response.body.nodes.some((n: any) => n.id === f.root.id)).toBe(true);
    expect(response.body.mode).toBe(mode);
    expect(response.body).toHaveProperty("truncated");
  },
);
it("creates audited edges, rejects duplicates/stale writes and retires with a fenced version", async () => {
  const f = await fixture();
  const body = {
    sourceId: f.root.id,
    targetId: f.gap.id,
    kind: "Dependency",
    reason: "Human reviewed dependency assertion",
    sourceVersion: 1,
    targetVersion: 1,
  };
  const created = await call(f, "post", "/graph/edges", body);
  expect(created.status).toBe(201);
  expect(
    await db.auditEvent.findFirst({
      where: { entityId: created.body.id, action: "GraphEdgeCreated" },
    }),
  ).toBeTruthy();
  expect((await call(f, "post", "/graph/edges", body)).status).toBe(409);
  expect(
    (
      await call(f, "post", "/graph/edges", {
        ...body,
        kind: "Causation",
        sourceVersion: 3,
      })
    ).status,
  ).toBe(409);
  expect(
    (await call(f, "delete", "/graph/edges/" + created.body.id, { version: 2 }))
      .status,
  ).toBe(409);
  expect(
    (await call(f, "delete", "/graph/edges/" + created.body.id, { version: 1 }))
      .status,
  ).toBe(204);
  expect(
    (await db.graphEdge.findUniqueOrThrow({ where: { id: created.body.id } }))
      .retired,
  ).toBe(true);
  expect(
    (await call(f, "delete", "/graph/edges/" + created.body.id, { version: 1 }))
      .status,
  ).toBe(409);
});
it("validates inputs and CSRF, protects derived edges and rejects invalid typed coverage", async () => {
  const f = await fixture();
  expect((await call(f, "get", "/graph?depth=7")).status).toBe(422);
  expect(
    (await call(f, "post", "/graph/query", { mode: "impact" })).status,
  ).toBe(422);
  expect(
    (
      await request(app)
        .post("/api/v1/graph/query")
        .set("Cookie", `eqip_session=${f.auth.token}`)
        .send({})
    ).status,
  ).toBe(403);
  expect(
    (
      await call(f, "post", "/graph/edges", {
        sourceId: f.root.id,
        targetId: f.gap.id,
        kind: "Coverage",
        reason: "Invalid typed coverage relation",
        sourceVersion: 1,
        targetVersion: 1,
      })
    ).status,
  ).toBe(422);
  const edge = await db.graphEdge.findFirstOrThrow({
    where: { sourceId: f.root.id, provenance: "domain-v1" },
  });
  expect(
    (await call(f, "delete", "/graph/edges/" + edge.id, { version: 1 })).status,
  ).toBe(409);
});

it.each(["Team", "Vendor", "Pipeline"])(
  "creates audited %s metadata, rejects duplicates and invalid references",
  async (kind) => {
    const f = await fixture();
    const body = {
      applicationId: f.app.id,
      kind,
      key: randomUUID(),
      name: "Owned context",
      reason: "Reviewed contextual metadata",
    };
    const response = await call(f, "post", "/graph/nodes", body);
    expect(response.status).toBe(201);
    expect(response.body.contextOnly).toBe(true);
    expect(
      await db.auditEvent.findFirst({
        where: { entityId: response.body.id, action: "GraphNodeCreated" },
      }),
    ).toBeTruthy();
    expect((await call(f, "post", "/graph/nodes", body)).status).toBe(409);
    expect(
      (await call(f, "post", "/graph/nodes", { ...body, kind: "TestCase" }))
        .status,
    ).toBe(422);
    expect(
      (
        await call(f, "post", "/graph/nodes", {
          ...body,
          applicationId: randomUUID(),
        })
      ).status,
    ).toBe(404);
  },
);

it("concurrent GET and POST materialization succeed while duplicate user contexts remain 409", async () => {
  const f = await fixture();
  await db.application.update({
    where: { id: f.app.id },
    data: {
      pipelineLink: "https://simulation.example/concurrent",
      version: { increment: 1 },
    },
  });
  await db.graphEdge.deleteMany({
    where: {
      OR: [
        { source: { applicationId: f.app.id } },
        { target: { applicationId: f.app.id } },
      ],
    },
  });
  await db.graphNode.deleteMany({ where: { applicationId: f.app.id } });
  const responses = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      i % 2
        ? call(f, "post", "/graph/query", { applicationId: f.app.id, depth: 0 })
        : call(f, "get", `/graph?applicationId=${f.app.id}&depth=0`),
    ),
  );
  expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
  const identities = responses.map((r) =>
    r.body.nodes.map((n: { id: string }) => n.id).sort(),
  );
  for (const ids of identities) expect(ids).toEqual(identities[0]);
  const body = {
    applicationId: f.app.id,
    kind: "Team",
    key: randomUUID(),
    name: "User metadata",
    reason: "Reviewed concurrency guard",
  };
  const created = await call(f, "post", "/graph/nodes", body);
  expect(created.status).toBe(201);
  const duplicate = await call(f, "post", "/graph/nodes", body);
  expect(duplicate.status).toBe(409);
  expect(duplicate.body.error.code).toBe("DUPLICATE");
  expect(
    await db.graphContext.count({
      where: { applicationId: f.app.id, kind: body.kind, key: body.key },
    }),
  ).toBe(1);
});
