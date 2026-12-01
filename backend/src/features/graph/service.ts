/** Enforce source grants before projection or traversal, including every intermediate node. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as r from "./repository";
import { sessionActor } from "../governance/repository";
import * as s from "./schema";
/** Require both graph and source access and reject stale or misowned mappings. */
export async function visible(
  tx: r.Tx,
  actor: Actor,
  n: r.Node,
  permission = "View",
) {
  const app = await tx.application.findUnique({
    where: { id: n.applicationId },
  });
  if (!app) return false;
  if (
    !can(actor, "graph", permission, app.segmentId, app.id) ||
    !can(actor, n.sourceResource, "View", app.segmentId, app.id)
  )
    return false;
  const expected = n.application
    ? "applications"
    : n.apiService
      ? "applications"
      : n.requirement || n.story || n.testCase || n.suite || n.defect
        ? "repository"
        : n.execution
          ? "execution"
          : n.environment
            ? "environments"
            : n.dataSet
              ? "testdata"
              : n.release
                ? "releases"
                : n.deployment || n.incident
                  ? "production"
                  : n.policy
                    ? "governance"
                    : n.context
                      ? "applications"
                      : n.person || n.contact
                        ? "applications"
                        : null;
  if (!expected || expected !== n.sourceResource) return false;
  if (n.context && n.context.kind !== n.kind) return false;
  const source =
    n.application ??
    n.apiService ??
    n.requirement ??
    n.story ??
    n.testCase ??
    n.suite ??
    n.execution ??
    n.defect ??
    n.environment ??
    n.dataSet ??
    n.release ??
    n.deployment ??
    n.incident ??
    n.person ??
    n.contact ??
    n.policy ??
    n.context;
  if (!source) return false;
  if (n.application && n.application.id !== app.id) return false;
  if ("applicationId" in source && source.applicationId !== app.id)
    return false;
  if (
    n.environment &&
    !n.environment.applications.some((x) => x.applicationId === app.id)
  )
    return false;
  if ("version" in source && source.version !== n.sourceVersion) return false;
  if (
    n.person &&
    (n.person.status !== "Active" ||
      !n.person.scopes.some(
        (scope) =>
          scope.segmentId === app.segmentId &&
          (scope.applicationId === null || scope.applicationId === app.id),
      ))
  )
    return false;
  if (
    n.contact &&
    !n.contact.applications.some((m) => m.applicationId === app.id)
  )
    return false;
  if (
    n.dataSet &&
    n.dataSet.sensitivity !== "Internal" &&
    n.dataSet.maskingStatus !== "Masked"
  )
    return false;
  return true;
}
/** Project identifiers and labels only; never source secrets, free text or hidden adjacency. */
function dto(n: r.Node) {
  return {
    id: n.id,
    kind: n.kind,
    label: n.person?.name ?? n.contact?.name ?? n.context?.name ?? n.label,
    applicationId: n.applicationId,
    segmentId: n.application?.segmentId,
    version: n.version,
    sourceVersion: n.sourceVersion,
    sourceResource: n.sourceResource,
    sourceId:
      n.applicationRefId ??
      n.apiServiceId ??
      n.requirementId ??
      n.storyId ??
      n.testCaseId ??
      n.suiteId ??
      n.executionId ??
      n.defectId ??
      n.environmentId ??
      n.dataSetId ??
      n.releaseId ??
      n.deploymentId ??
      n.incidentId ??
      n.personId ??
      n.contactId ??
      n.policyId ??
      n.contextId,
    contextOnly: !!n.contextId,
  };
}
/** Explore a validated, cycle-safe graph; truncation describes authorized work only. */
export async function queryIn(
  tx: r.Tx,
  actor: Actor,
  input: unknown,
  synchronize = true,
) {
  const q = s.querySchema.parse(input);
  const hasGraph =
    actor.permissions.some(
      (p) =>
        actor.platformAdmin &&
        p.resource === "graph" &&
        p.permission === "View",
    ) ||
    actor.scopes.some((x) =>
      x.permissions.some(
        (p) => p.resource === "graph" && p.permission === "View",
      ),
    );
  if (!hasGraph)
    throw new AppError(403, "FORBIDDEN", "Graph view permission required");
  let truncated = false;
  const reasons = new Set<string>();
  const starting = q.nodeId
    ? await tx.graphNode.findUnique({
        where: { id: q.nodeId },
        select: { applicationId: true },
      })
    : null;
  const syncApplicationId = q.applicationId ?? starting?.applicationId;
  const apps = await tx.application.findMany({
    where: {
      AND: [
        r.scopeWhere(actor, "graph"),
        ...(syncApplicationId ? [{ id: syncApplicationId }] : []),
      ],
    },
    orderBy: { id: "asc" },
    take: 101,
  });
  if (apps.length > 100) {
    truncated = true;
    reasons.add("application-limit");
  }
  if (synchronize)
    for (const app of apps.slice(0, 100))
      if (can(actor, "graph", "View", app.segmentId, app.id)) {
        const result = await r.sync(tx, app.id, actor);
        if (result.truncated) {
          truncated = true;
          reasons.add("source-limit");
          result.truncationReasons.forEach((reason) => reasons.add(reason));
        }
      }
  const authorized = await r.authorizedIds(tx, actor, q.applicationId);
  const roots: r.Node[] = [];
  if (q.nodeId) {
    const n = await tx.graphNode.findUnique({
      where: { id: q.nodeId },
      include: r.nodeInclude,
    });
    if (
      !n ||
      !(await visible(tx, actor, n)) ||
      (q.applicationId && n.applicationId !== q.applicationId)
    )
      throw new AppError(404, "NOT_FOUND", "Starting node unavailable");
    roots.push(n);
  } else {
    const tokens = q.query
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(
        (x) =>
          x.length > 2 &&
          ![
            "show",
            "find",
            "with",
            "the",
            "and",
            "impact",
            "coverage",
            "root",
            "cause",
            "tests",
            "applications",
          ].includes(x),
      )
      .slice(0, 8);
    const candidates = await tx.graphNode.findMany({
      where: {
        id: { in: authorized },
        ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(tokens.length
          ? {
              OR: tokens.map((t) => ({
                label: { contains: t, mode: "insensitive" as const },
              })),
            }
          : {}),
      },
      include: r.nodeInclude,
      orderBy: { id: "asc" },
      take: 1001,
    });
    if (candidates.length > 1000) {
      truncated = true;
      reasons.add("node-scan-limit");
    }
    for (const n of candidates.slice(0, 1000))
      if (await visible(tx, actor, n)) {
        if (roots.length === q.limit) {
          truncated = true;
          reasons.add("node-limit");
          break;
        }
        roots.push(n);
      }
  }
  const selected = new Map(roots.map((n) => [n.id, n]));
  const edges = new Map<
    string,
    {
      id: string;
      sourceId: string;
      targetId: string;
      kind: string;
      version: number;
      provenance: string;
      reason: string;
    }
  >();
  const visited = new Set<string>();
  let frontier = roots;
  const kinds = q.relationship
    ? [q.relationship]
    : q.mode === "root-cause"
      ? ["Causation", "Traceability", "Dependency"]
      : q.mode === "coverage"
        ? ["Impact", "Coverage", "Traceability"]
        : [...s.relationships];
  for (let depth = 0; frontier.length; depth++) {
    const batch = frontier.filter((n) => !visited.has(n.id));
    batch.forEach((n) => visited.add(n.id));
    if (!batch.length) break;
    const adjacent = await r.adjacent(
      tx,
      batch.map((n) => n.id),
      kinds,
      authorized,
    );
    if (adjacent.length > 1000) {
      truncated = true;
      reasons.add("edge-scan-limit");
    }
    const next: r.Node[] = [];
    for (const e of adjacent.slice(0, 1000)) {
      if (
        !(await visible(tx, actor, e.source)) ||
        !(await visible(tx, actor, e.target))
      )
        continue;
      if (
        q.applicationId &&
        (e.source.applicationId !== q.applicationId ||
          e.target.applicationId !== q.applicationId)
      )
        continue;
      if (
        q.mode === "impact" &&
        !["Ownership", "Coverage", "Traceability"].includes(e.kind) &&
        !batch.some((n) => n.id === e.sourceId)
      )
        continue;
      const other = batch.some((n) => n.id === e.sourceId)
        ? e.target
        : e.source;
      if (depth >= q.depth) {
        if (!selected.has(other.id)) {
          truncated = true;
          reasons.add("depth-limit");
        }
        continue;
      }
      if (!selected.has(other.id)) {
        if (selected.size >= q.limit) {
          truncated = true;
          reasons.add("node-limit");
          continue;
        }
        selected.set(other.id, other);
        next.push(other);
      }
      if (selected.has(e.sourceId) && selected.has(e.targetId))
        edges.set(e.id, {
          id: e.id,
          sourceId: e.sourceId,
          targetId: e.targetId,
          kind: e.kind,
          version: e.version,
          provenance: e.provenance,
          reason: e.reason,
        });
    }
    frontier = next;
  }
  const gaps = [];
  if (q.mode === "coverage")
    for (const n of selected.values())
      if (["Requirement", "Story"].includes(n.kind)) {
        const links = await r.adjacent(tx, [n.id], ["Coverage"], authorized);
        if (links.length > 1000) {
          truncated = true;
          reasons.add("coverage-scan-limit");
        }
        let covered = false;
        for (const e of links.slice(0, 1000))
          if (
            e.sourceId === n.id &&
            e.target.testCase?.status === "Active" &&
            (await visible(tx, actor, e.target))
          )
            covered = true;
        if (!covered)
          gaps.push({
            nodeId: n.id,
            label:
              n.person?.name ?? n.contact?.name ?? n.context?.name ?? n.label,
            status: "No visible active test coverage",
            complete: false,
          });
      }
  return {
    mode: q.mode,
    nodes: [...selected.values()].map(dto),
    edges: [...edges.values()],
    gaps,
    truncated,
    truncationReasons: [...reasons],
    bounds: { depth: q.depth, limit: q.limit },
    interpretation:
      q.mode === "root-cause"
        ? "Recorded associations and reviewed causal assertions; correlation is not proven causality"
        : "Visible persisted relationships only; absence is not safety certification",
  };
}
/** Execute exploration inside a consistent database snapshot. */
export function query(actor: Actor, input: unknown) {
  return db.$transaction((tx) => queryIn(tx, actor, input), { timeout: 60000 });
}
/** Return bounded graph context for agents without changing approvals or executing prompts. */
export async function grounding(
  tx: r.Tx,
  actor: Actor,
  applicationId: string,
  text: string,
) {
  const app = await tx.application.findUnique({ where: { id: applicationId } });
  if (!app || !can(actor, "graph", "View", app.segmentId, app.id))
    return { available: false, nodes: [], edges: [], truncated: false };
  // Materialize only authorized domain mappings on demand, including on the first Ask.
  let result = await queryIn(tx, actor, {
    applicationId,
    query: text,
    mode: "search",
    depth: 2,
    limit: 30,
  });
  if (!result.nodes.length)
    result = await queryIn(
      tx,
      actor,
      { applicationId, mode: "search", depth: 2, limit: 30 },
      false,
    );
  return { available: true, ...result };
}
/** Validate endpoint ownership and concurrency before an atomic audited relationship edit. */
export async function createEdge(
  actor: Actor,
  input: unknown,
  requestId: string,
) {
  const data = s.edgeSchema.parse(input);
  return db.$transaction(
    async (tx) => {
      actor = await sessionActor(tx, actor);
      const a = await tx.graphNode.findUnique({
          where: { id: data.sourceId },
          include: r.nodeInclude,
        }),
        b = await tx.graphNode.findUnique({
          where: { id: data.targetId },
          include: r.nodeInclude,
        });
      if (
        !a ||
        !b ||
        !(await visible(tx, actor, a, "Create")) ||
        !(await visible(tx, actor, b, "Create"))
      )
        throw new AppError(
          404,
          "NOT_FOUND",
          "Relationship endpoints unavailable",
        );
      if (a.id === b.id || a.applicationId !== b.applicationId)
        throw new AppError(
          422,
          "INVALID_REFERENCE",
          "Use distinct nodes in one application",
        );
      if (a.version !== data.sourceVersion || b.version !== data.targetVersion)
        throw new AppError(
          409,
          "STALE_VERSION",
          "Nodes changed; refresh before editing",
        );
      if (!s.relationAllowed(data.kind, a.kind, b.kind))
        throw new AppError(
          422,
          "INVALID_RELATIONSHIP",
          "Endpoint types are not permitted by the relationship policy",
        );
      const row = await tx.graphEdge.create({
        data: {
          sourceId: a.id,
          targetId: b.id,
          kind: data.kind,
          reason: data.reason,
          provenance: "human-reviewed",
        },
      });
      await audit(tx, "GraphEdgeCreated", requestId, actor.userId, row.id);
      await sessionActor(tx, actor);
      return row;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
/** Retire reviewed edges only, retaining audit and rejecting stale versions. */
export async function deleteEdge(
  actor: Actor,
  id: string,
  input: unknown,
  requestId: string,
) {
  const { version } = s.deleteSchema.parse(input);
  return db.$transaction(async (tx) => {
    actor = await sessionActor(tx, actor);
    const e = await tx.graphEdge.findUnique({
      where: { id },
      include: {
        source: { include: r.nodeInclude },
        target: { include: r.nodeInclude },
      },
    });
    if (
      !e ||
      !(await visible(tx, actor, e.source, "Delete")) ||
      !(await visible(tx, actor, e.target, "Delete"))
    )
      throw new AppError(404, "NOT_FOUND", "Relationship unavailable");
    if (e.provenance !== "human-reviewed")
      throw new AppError(
        409,
        "DERIVED_EDGE",
        "Edit the authoritative domain record instead",
      );
    const result = await tx.graphEdge.updateMany({
      where: { id, version, retired: false },
      data: { retired: true, version: { increment: 1 } },
    });
    if (!result.count)
      throw new AppError(409, "STALE_VERSION", "Relationship changed; refresh");
    await audit(tx, "GraphEdgeRetired", requestId, actor.userId, id);
    await sessionActor(tx, actor);
  });
}

/** Recheck all retained graph identities before exposing immutable agent graph evidence.
 * Notes: Withhold the context as a whole if any source mapping is stale or inaccessible.
 */
export async function projectGrounding<T>(
  tx: r.Tx,
  actor: Actor,
  value: T,
): Promise<T> {
  /** Recursively inspect mixed historical containers without mutating stored JSON. */
  async function visit(item: unknown): Promise<unknown> {
    if (!item || typeof item !== "object" || item instanceof Date) return item;
    if (Array.isArray(item)) return Promise.all(item.map(visit));
    const object = item as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(object)) {
      if (key !== "graphContext") {
        out[key] = await visit(child);
        continue;
      }
      const context = child as {
        nodes?: {
          id: string;
          version?: number;
          sourceVersion?: number;
          sourceId?: string | null;
          label?: string;
        }[];
        edges?: {
          id: string;
          version: number;
          sourceId: string;
          targetId: string;
        }[];
      } | null;
      let safe = true;
      for (const reference of context?.nodes ?? []) {
        const node = await tx.graphNode.findUnique({
          where: { id: reference.id },
          include: r.nodeInclude,
        });
        if (
          !node ||
          !(await visible(tx, actor, node)) ||
          reference.version !== node.version ||
          reference.sourceVersion !== node.sourceVersion ||
          reference.sourceId !== dto(node).sourceId ||
          reference.label !== dto(node).label
        ) {
          safe = false;
          break;
        }
      }
      for (const reference of context?.edges ?? []) {
        const edge = await tx.graphEdge.findUnique({
          where: { id: reference.id },
        });
        if (
          !edge ||
          edge.retired ||
          edge.version !== reference.version ||
          edge.sourceId !== reference.sourceId ||
          edge.targetId !== reference.targetId
        )
          safe = false;
      }
      out[key] = safe
        ? child
        : { available: false, nodes: [], edges: [], truncated: false };
    }
    return out;
  }
  const projected = await visit(value);
  /** Remove integrated graph prose if any nested evidence context was withheld. */
  function scrub(item: unknown, inheritedUnsafe = false): unknown {
    if (!item || typeof item !== "object" || item instanceof Date) return item;
    if (Array.isArray(item))
      return item.map((child) => scrub(child, inheritedUnsafe));
    const out = item as Record<string, unknown>;
    const unsafe =
      inheritedUnsafe || JSON.stringify(out).includes('"available":false');
    for (const [key, child] of Object.entries(out)) {
      if (unsafe && key === "summary" && typeof child === "string")
        out[key] = child.split("\nSIMULATED graph evidence:")[0];
      else out[key] = scrub(child, unsafe);
    }
    return out;
  }
  return scrub(projected) as T;
}

/** Create owned contextual metadata and audit it atomically; never create a fake domain entity. */
export async function createNode(
  actor: Actor,
  input: unknown,
  requestId: string,
) {
  const data = s.nodeCreateSchema.parse(input);
  return db.$transaction(
    async (tx) => {
      actor = await sessionActor(tx, actor);
      const app = await tx.application.findUnique({
        where: { id: data.applicationId },
      });
      if (
        !app ||
        !can(actor, "graph", "Create", app.segmentId, app.id) ||
        !can(actor, "applications", "View", app.segmentId, app.id)
      )
        throw new AppError(404, "NOT_FOUND", "Application unavailable");
      if (
        await tx.graphContext.findUnique({
          where: {
            applicationId_kind_key: {
              applicationId: app.id,
              kind: data.kind,
              key: data.key,
            },
          },
        })
      )
        throw new AppError(
          409,
          "DUPLICATE",
          "This contextual key already exists in the application",
        );
      const context = await tx.graphContext.create({
        data: {
          applicationId: app.id,
          kind: data.kind,
          key: data.key,
          name: data.name,
        },
      });
      const node = await tx.graphNode.create({
        data: {
          applicationId: app.id,
          kind: data.kind,
          contextId: context.id,
          label: context.name,
          sourceVersion: context.version,
          sourceResource: "applications",
        },
        include: r.nodeInclude,
      });
      await audit(tx, "GraphNodeCreated", requestId, actor.userId, node.id);
      await sessionActor(tx, actor);
      return dto(node);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
