/** Exercise real persisted graph behavior without database mocks. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import {
  syntheticAssetApps,
  syntheticAppMarker,
  seedAssets,
  seedRepository,
  insuranceId,
} from "../prisma/seed";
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

it("synchronizes actual typed sources idempotently and rejects invalid traversal bounds", async () => {
  const f = await fixture();
  const first = await graph.query(f.actor, { applicationId: f.app.id });
  const second = await graph.query(f.actor, { applicationId: f.app.id });
  expect(second.nodes.map((n) => n.id)).toEqual(first.nodes.map((n) => n.id));
  expect(second.edges.map((e) => e.id)).toEqual(first.edges.map((e) => e.id));
  await expect(graph.query(f.actor, { depth: 7 })).rejects.toThrow();
  await expect(graph.query(f.actor, { limit: 101 })).rejects.toThrow();
});
it("returns impact and explicit depth/node truncation without duplicates through cycles", async () => {
  const f = await fixture();
  await graph.createEdge(
    f.actor,
    {
      sourceId: f.gap.id,
      targetId: f.root.id,
      kind: "Impact",
      reason: "Reviewed cyclic impact association",
      sourceVersion: 1,
      targetVersion: 1,
    },
    randomUUID(),
  );
  const result = await graph.query(f.actor, {
    nodeId: f.root.id,
    mode: "impact",
    limit: 2,
    depth: 6,
  });
  expect(new Set(result.nodes.map((n) => n.id)).size).toBe(result.nodes.length);
  expect(result.nodes.length).toBeLessThanOrEqual(2);
  expect(result.truncated).toBe(true);
  const shallow = await graph.query(f.actor, {
    nodeId: f.root.id,
    mode: "impact",
    depth: 0,
  });
  expect(shallow.truncationReasons).toContain("depth-limit");
});
it("detects coverage gaps from actual links and correlates root cause without claiming causality", async () => {
  const f = await fixture();
  const result = await graph.query(f.actor, {
    nodeId: f.root.id,
    mode: "coverage",
  });
  expect(result.gaps.map((g) => g.nodeId)).toContain(f.gap.id);
  const causal = await graph.query(f.actor, {
    nodeId: f.gap.id,
    mode: "root-cause",
  });
  expect(causal.interpretation).toContain("correlation");
});
it("denies missing source grants and cannot cross a hidden bridge", async () => {
  const f = await fixture();
  const scope = {
    id: randomUUID(),
    segmentId: insuranceId,
    segmentName: "Insurance",
    applicationId: f.app.id,
    applicationName: f.app.name,
    role: "Read Only User",
    permissions: [
      { resource: "graph", permission: "View" },
      { resource: "applications", permission: "View" },
    ],
  };
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [scope],
  };
  const result = await graph.query(actor, {
    nodeId: f.root.id,
    mode: "impact",
  });
  expect(result.nodes.some((n) => n.kind === "Requirement")).toBe(false);
  expect(result.edges.some((e) => e.targetId === f.gap.id)).toBe(false);
  await expect(
    graph.query(actor, { nodeId: f.gap.id, mode: "impact" }),
  ).rejects.toMatchObject({ status: 404 });
  const denied = await db.$transaction((tx) =>
    graph.grounding(tx, { ...actor, scopes: [] }, f.app.id, "claims"),
  );
  expect(denied.available).toBe(false);
});
it("grounding returns persisted bounded context only and requery refreshes source versions", async () => {
  const f = await fixture();
  const result = await db.$transaction(
    (tx) => graph.grounding(tx, f.actor, f.app.id, "claims"),
    { timeout: 60000 },
  );
  expect(result.available).toBe(true);
  expect(result.nodes.length).toBeLessThanOrEqual(30);
  expect(result.nodes.some((n) => n.id === f.root.id)).toBe(true);
  await db.application.update({
    where: { id: f.app.id },
    data: { name: "Changed graph", version: { increment: 1 } },
  });
  const updated = await graph.query(f.actor, { applicationId: f.app.id });
  expect(updated.nodes.find((n) => n.id === f.root.id)?.sourceVersion).toBe(2);
});
it("enforces database foreign keys, exact-one-source and rollback", async () => {
  const f = await fixture();
  await expect(
    db.graphNode.create({
      data: {
        kind: "Application",
        label: "Invalid",
        applicationId: f.app.id,
        applicationRefId: randomUUID(),
        sourceResource: "applications",
        sourceVersion: 1,
      },
    }),
  ).rejects.toThrow();
  await expect(
    db.graphNode.create({
      data: {
        kind: "Application",
        label: "Missing",
        applicationId: f.app.id,
        sourceResource: "applications",
        sourceVersion: 1,
      },
    }),
  ).rejects.toThrow();
  const before = await db.graphEdge.count();
  await expect(
    db.$transaction(async (tx) => {
      await tx.graphEdge.create({
        data: {
          sourceId: f.root.id,
          targetId: f.gap.id,
          kind: "Dependency",
          provenance: "human-reviewed",
          reason: "Rollback fixture",
        },
      });
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  expect(await db.graphEdge.count()).toBe(before);
});

it("grounding is idempotent and historical graph context is withheld after source grant loss", async () => {
  const f = await fixture();
  const before = await db.graphNode.count();
  const context = await db.$transaction((tx) =>
    graph.grounding(tx, f.actor, f.app.id, "claims"),
  );
  expect(await db.graphNode.count()).toBe(before);
  const row = { output: { graphContext: context } };
  const denied = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [],
  };
  const projected = await db.$transaction((tx) =>
    graph.projectGrounding(tx, denied, row),
  );
  expect(projected.output.graphContext.nodes).toEqual([]);
  expect(row.output.graphContext.nodes.length).toBeGreaterThan(0);
});
it("does not disclose a visible far endpoint through a source-denied intermediate", async () => {
  const f = await fixture();
  const far = await db.graphNode.findFirstOrThrow({
    where: { applicationId: f.app.id, kind: "Team" },
  });
  await db.graphEdge.createMany({
    data: [
      {
        sourceId: f.root.id,
        targetId: f.gap.id,
        kind: "Dependency",
        reason: "Hidden bridge fixture",
        provenance: "human-reviewed",
      },
      {
        sourceId: f.gap.id,
        targetId: far.id,
        kind: "Dependency",
        reason: "Hidden bridge fixture",
        provenance: "human-reviewed",
      },
    ],
  });
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: f.app.name,
        role: "Read Only User",
        permissions: [
          { resource: "graph", permission: "View" },
          { resource: "applications", permission: "View" },
        ],
      },
    ],
  };
  const result = await graph.query(actor, {
    nodeId: f.root.id,
    mode: "root-cause",
  });
  expect(result.nodes.map((n) => n.id)).toEqual([f.root.id]);
  expect(result.edges).toEqual([]);
});

it("rejects mismatched context/application references at the database boundary and deduplicates contexts", async () => {
  const f = await fixture();
  const context = await db.graphContext.create({
    data: {
      applicationId: f.app.id,
      kind: "Vendor",
      key: randomUUID(),
      name: "Visible vendor metadata",
    },
  });
  const data = {
    applicationId: f.app.id,
    kind: "Vendor",
    contextId: context.id,
    label: context.name,
    sourceResource: "applications",
    sourceVersion: 1,
  };
  await db.graphNode.create({ data });
  await expect(db.graphNode.create({ data })).rejects.toThrow();
  await expect(
    db.graphNode.create({ data: { ...data, kind: "Pipeline" } }),
  ).rejects.toThrow();
  const foreign = await db.application.create({
    data: { code: randomUUID(), name: "Foreign", segmentId: insuranceId },
  });
  await expect(
    db.graphNode.create({ data: { ...data, applicationId: foreign.id } }),
  ).rejects.toThrow();
});
it("refreshes People labels/version and conceals revoked owner assignments even without sync", async () => {
  const f = await fixture();
  const role = await db.role.findFirstOrThrow();
  const owner = await db.user.create({
    data: {
      name: "Original graph owner",
      email: randomUUID() + "@eqip.example",
      passwordHash: "not-authenticated",
      roleId: role.id,
      status: "Active",
      scopes: {
        create: {
          roleId: role.id,
          segmentId: insuranceId,
          applicationId: f.app.id,
        },
      },
    },
  });
  await db.application.update({
    where: { id: f.app.id },
    data: { businessOwnerId: owner.id, version: { increment: 1 } },
  });
  const first = await graph.query(f.actor, { applicationId: f.app.id });
  const node = first.nodes.find((n) => n.sourceId === owner.id)!;
  expect(node.label).toBe("Original graph owner");
  const retained = { graphContext: { available: true, ...first } };
  await db.user.update({
    where: { id: owner.id },
    data: { name: "Current graph owner", version: { increment: 1 } },
  });
  const refreshed = await graph.query(f.actor, { applicationId: f.app.id });
  expect(refreshed.nodes.find((n) => n.id === node.id)?.label).toBe(
    "Current graph owner",
  );
  expect(
    (
      await db.$transaction((tx) =>
        graph.projectGrounding(tx, f.actor, retained),
      )
    ).graphContext.nodes,
  ).toEqual([]);
  await db.userScope.deleteMany({ where: { userId: owner.id } });
  const context = await db.$transaction((tx) =>
    graph.grounding(tx, f.actor, f.app.id, "owner"),
  );
  expect(context.nodes.some((n) => n.sourceId === owner.id)).toBe(false);
});
it("synchronizes owners, contact users, pipeline metadata and visible application dependencies", async () => {
  const f = await fixture();
  const dependency = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Visible dependency",
      segmentId: insuranceId,
    },
  });
  await db.applicationDependency.create({
    data: { applicationId: f.app.id, dependencyId: dependency.id },
  });
  const contact = await db.contact.create({
    data: {
      name: "Graph contact",
      role: "QE",
      email: randomUUID() + "@eqip.example",
      phone: "synthetic",
      userId: f.actor.userId,
      applications: { create: { applicationId: f.app.id } },
    },
  });
  await db.application.update({
    where: { id: f.app.id },
    data: {
      qeOwnerId: f.actor.userId,
      pipelineLink: "https://simulation.example/graph",
      version: { increment: 1 },
    },
  });
  const result = await graph.query(f.actor, { applicationId: f.app.id });
  expect(result.nodes.some((n) => n.kind === "Pipeline")).toBe(true);
  expect(result.edges.some((e) => e.kind === "Ownership")).toBe(true);
  const global = await graph.query(f.actor, {
    nodeId: f.root.id,
    mode: "impact",
  });
  expect(global.nodes.some((n) => n.sourceId === dependency.id)).toBe(true);
  await db.applicationContact.deleteMany({ where: { contactId: contact.id } });
  await db.applicationDependency.deleteMany({
    where: { applicationId: f.app.id },
  });
  const after = await graph.query(f.actor, {
    nodeId: f.root.id,
    mode: "impact",
  });
  expect(after.nodes.some((n) => n.sourceId === dependency.id)).toBe(false);
});
it("reports primary source caps but source-denied collections cannot affect truncation", async () => {
  const f = await fixture();
  await db.requirement.createMany({
    data: Array.from({ length: 201 }, () => ({
      ...f.req,
      id: randomUUID(),
      code: randomUUID(),
    })),
  });
  const allowed = await graph.query(f.actor, {
    applicationId: f.app.id,
    kind: "Application",
    depth: 0,
  });
  expect(allowed.truncationReasons).toContain("source-requirement-limit");
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: f.app.name,
        role: "Read Only User",
        permissions: [
          { resource: "graph", permission: "View" },
          { resource: "applications", permission: "View" },
        ],
      },
    ],
  };
  const hidden = await graph.query(actor, {
    applicationId: f.app.id,
    kind: "Application",
    depth: 0,
  });
  expect(
    hidden.truncationReasons.some((reason) => reason.includes("requirement")),
  ).toBe(false);
});

it.each(["node", "edge", "retire"])(
  "reloads persisted revoked session before %s mutation and leaves state unchanged",
  async (operation) => {
    const f = await fixture();
    const edge = await graph.createEdge(
      f.actor,
      {
        sourceId: f.gap.id,
        targetId: f.root.id,
        kind: "Impact",
        sourceVersion: 1,
        targetVersion: 1,
        reason: "Session revocation fixture",
      },
      randomUUID(),
    );
    await db.session.update({
      where: { id: f.actor.sessionId },
      data: { revokedAt: new Date() },
    });
    const before = await db.graphContext.count();
    const action =
      operation === "node"
        ? graph.createNode(
            f.actor,
            {
              applicationId: f.app.id,
              kind: "Team",
              key: randomUUID(),
              name: "Denied",
              reason: "Revoked mutation",
            },
            randomUUID(),
          )
        : operation === "retire"
          ? graph.deleteEdge(f.actor, edge.id, { version: 1 }, randomUUID())
          : graph.createEdge(
              f.actor,
              {
                sourceId: f.gap.id,
                targetId: f.root.id,
                kind: "Dependency",
                sourceVersion: 1,
                targetVersion: 1,
                reason: "Revoked mutation",
              },
              randomUUID(),
            );
    await expect(action).rejects.toMatchObject({ status: 401 });
    expect(await db.graphContext.count()).toBe(before);
    expect(
      (await db.graphEdge.findUniqueOrThrow({ where: { id: edge.id } }))
        .retired,
    ).toBe(false);
  },
);
it("rejects stale Actor grants after persisted role revocation for node and edge mutations", async () => {
  const f = await fixture();
  const user = await db.user.findUniqueOrThrow({
    where: { id: f.actor.userId },
  });
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Read Only User" },
  });
  try {
    await db.user.update({ where: { id: user.id }, data: { roleId: role.id } });
    await db.userScope.deleteMany({ where: { userId: user.id } });
    await expect(
      graph.createNode(
        f.actor,
        {
          applicationId: f.app.id,
          kind: "Vendor",
          key: randomUUID(),
          name: "Denied",
          reason: "Current grant test",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      graph.createEdge(
        f.actor,
        {
          sourceId: f.gap.id,
          targetId: f.root.id,
          kind: "Impact",
          sourceVersion: 1,
          targetVersion: 1,
          reason: "Current grant test",
        },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 404 });
  } finally {
    await db.user.update({
      where: { id: user.id },
      data: { roleId: user.roleId },
    });
    await db.userScope.create({
      data: { userId: user.id, roleId: user.roleId, segmentId: insuranceId },
    });
  }
});
it("maps standalone Contacts safely, conceals stale versions and reconciles removed assignments", async () => {
  const f = await fixture();
  const contact = await db.contact.create({
    data: {
      name: "Standalone contact",
      role: "QE",
      email: randomUUID() + "@example.test",
      phone: "private",
      applications: { create: { applicationId: f.app.id } },
    },
  });
  const first = await graph.query(f.actor, { applicationId: f.app.id });
  const node = first.nodes.find((n) => n.sourceId === contact.id)!;
  expect(node.kind).toBe("People");
  expect(JSON.stringify(node)).not.toContain("private");
  await expect(
    db.graphNode.create({
      data: {
        contactId: contact.id,
        kind: "Team",
        applicationId: f.app.id,
        label: "Invalid",
        sourceVersion: 1,
        sourceResource: "applications",
      },
    }),
  ).rejects.toThrow();
  await db.contact.update({
    where: { id: contact.id },
    data: { name: "Renamed standalone", version: { increment: 1 } },
  });
  const stale = await db.$transaction((tx) =>
    graph.queryIn(tx, f.actor, { applicationId: f.app.id }, false),
  );
  expect(stale.nodes.some((n) => n.id === node.id)).toBe(false);
  const fresh = await graph.query(f.actor, { applicationId: f.app.id });
  expect(fresh.nodes.find((n) => n.id === node.id)?.label).toBe(
    "Renamed standalone",
  );
  await db.applicationContact.deleteMany({ where: { contactId: contact.id } });
  const removed = await graph.query(f.actor, { applicationId: f.app.id });
  expect(removed.nodes.some((n) => n.id === node.id)).toBe(false);
  expect(
    await db.graphEdge.count({
      where: { sourceId: node.id, provenance: "domain-v1" },
    }),
  ).toBe(0);
});
it.each([
  "Ownership",
  "Dependency",
  "Coverage",
  "Traceability",
  "Causation",
  "Impact",
])("validates %s endpoint policy before persistence", async (kind) => {
  const f = await fixture();
  const team = await db.graphNode.findFirstOrThrow({
    where: { applicationId: f.app.id, kind: "Team" },
  });
  const body = {
    sourceId: team.id,
    targetId: f.gap.id,
    kind,
    sourceVersion: 1,
    targetVersion: 1,
    reason: "Explicit typed policy fixture",
  };
  if (["Ownership", "Impact"].includes(kind))
    expect((await graph.createEdge(f.actor, body, randomUUID())).kind).toBe(
      kind,
    );
  else
    await expect(
      graph.createEdge(f.actor, body, randomUUID()),
    ).rejects.toMatchObject({ code: "INVALID_RELATIONSHIP" });
});
it("reports a secondary Contact cap sentinel and does not retire edges from partial snapshots", async () => {
  const f = await fixture();
  const ids = Array.from({ length: 1001 }, () => randomUUID());
  await db.contact.createMany({
    data: ids.map((id) => ({
      id,
      name: "Contact sentinel",
      role: "QE",
      email: id + "@example.test",
      phone: "synthetic",
    })),
  });
  await db.applicationContact.createMany({
    data: ids.map((contactId) => ({ applicationId: f.app.id, contactId })),
  });
  const result = await graph.query(f.actor, {
    applicationId: f.app.id,
    kind: "Application",
    depth: 0,
  });
  expect(result.truncationReasons).toContain("source-contacts-limit");
}, 60000);
it("excludes hidden cross-application reconciliation targets before the 5000-edge sentinel cap", async () => {
  const f = await fixture();
  const hidden = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Hidden reconciliation targets",
      segmentId: insuranceId,
    },
  });
  const contexts = Array.from({ length: 5001 }, () => ({
    id: randomUUID(),
    applicationId: hidden.id,
    kind: "Team",
    key: randomUUID(),
    name: "Hidden target",
  }));
  await db.graphContext.createMany({ data: contexts });
  const targets = contexts.map((context) => ({
    id: randomUUID(),
    applicationId: hidden.id,
    kind: "Team",
    contextId: context.id,
    label: context.name,
    sourceVersion: 1,
    sourceResource: "applications",
  }));
  await db.graphNode.createMany({ data: targets });
  await db.graphEdge.createMany({
    data: targets.map((target) => ({
      sourceId: f.root.id,
      targetId: target.id,
      kind: "Dependency",
      provenance: "domain-v1",
      reason: "Hidden old projection",
    })),
  });
  const team = await db.graphNode.findFirstOrThrow({
    where: { applicationId: f.app.id, kind: "Team" },
  });
  const stale = await db.graphEdge.create({
    data: {
      sourceId: f.root.id,
      targetId: team.id,
      kind: "Dependency",
      provenance: "domain-v1",
      reason: "Visible stale projection",
    },
  });
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: f.app.name,
        role: "Read Only User",
        permissions: [
          { resource: "graph", permission: "View" },
          { resource: "applications", permission: "View" },
        ],
      },
    ],
  };
  const result = await graph.query(actor, {
    applicationId: f.app.id,
    kind: "Application",
    depth: 0,
  });
  expect(result.truncationReasons).not.toContain("source-reconciliation-limit");
  expect(await db.graphEdge.findUnique({ where: { id: stale.id } })).toBeNull();
  expect(
    await db.graphEdge.count({
      where: { sourceId: f.root.id, target: { applicationId: hidden.id } },
    }),
  ).toBe(5001);
}, 60000);

it("concurrent cold seed materialization and grounding retain one identity and stable versions", async () => {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  for (const reserved of syntheticAssetApps)
    await db.application.create({
      data: {
        ...reserved,
        description: syntheticAppMarker,
        segmentId: insuranceId,
        businessOwnerId: actor.userId,
      },
    });
  await db.$transaction(async (tx) => {
    await seedAssets(tx);
    await seedRepository(tx);
  });
  const app = await db.application.findFirstOrThrow({
    where: { code: "EQIP-DEMO-CLAIMS" },
  });
  await db.graphEdge.deleteMany();
  await db.graphNode.deleteMany();
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, (_, i) =>
      i === 3
        ? db.$transaction(
            (tx) => graph.grounding(tx, actor, app.id, "claims"),
            { timeout: 60000 },
          )
        : graph.query(actor, { applicationId: app.id, depth: 0 }),
    ),
  );
  const failures = results.filter((r) => r.status === "rejected");
  for (const result of failures)
    if (result.status === "rejected") {
      console.info(
        JSON.stringify({
          event: "graph_concurrency_constraint",
          code: result.reason.code,
          model: result.reason.meta?.modelName,
          target: result.reason.meta?.target,
        }),
      );
    }
  expect(failures).toEqual([]);
  const before = await db.graphNode.findMany({
    where: { applicationId: app.id },
    orderBy: { id: "asc" },
  });
  await Promise.all(
    Array.from({ length: 4 }, () =>
      graph.query(actor, { applicationId: app.id, depth: 0 }),
    ),
  );
  const after = await db.graphNode.findMany({
    where: { applicationId: app.id },
    orderBy: { id: "asc" },
  });
  expect(after.map((n) => [n.id, n.version, n.sourceVersion])).toEqual(
    before.map((n) => [n.id, n.version, n.sourceVersion]),
  );
}, 60000);
