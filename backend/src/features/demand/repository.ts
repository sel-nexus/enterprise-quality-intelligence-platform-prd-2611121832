/** Own demand PostgreSQL persistence, joins, scope predicates and mapping locks. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { AppError } from "../../middleware/errors";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import * as governance from "../governance/repository";
import { filters } from "./schema";
export type Tx = Prisma.TransactionClient;
/** Recognize only serialization failures that abort the complete transaction. */
export function retryableConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2034" ||
      (error.code === "P2010" && error.meta?.code === "40001"))
  );
}
/** Retry complete demand transactions with fresh snapshots and unchanged locks.
 * Notes: All callback effects must remain transactional. Four attempts preserve
 * Serializable isolation and the final session check; exhaustion returns 409.
 */
export async function transaction<T>(
  work: (tx: Tx) => Promise<T>,
  actor?: Actor,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
          const result = await work(tx);
          if (actor) await sessionActor(tx, actor);
          return result;
        },
        { isolationLevel: "Serializable", timeout: 15000 },
      );
    } catch (error) {
      const retryable = retryableConflict(error);
      if (retryable && attempt < 3) {
        await new Promise((resolve) =>
          setTimeout(
            resolve,
            25 * 2 ** attempt + Math.floor(Math.random() * 25),
          ),
        );
        continue;
      }
      if (
        retryable ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2002", "P2003", "P2025"].includes(error.code))
      )
        throw new AppError(
          409,
          "CONFLICT",
          "Related or concurrent change. Reload first.",
        );
      throw error;
    }
  }
}
export const sessionActor = governance.sessionActor;
export const currentActor = governance.currentActor;
const person = { select: { id: true, name: true } };
export const include = {
  portfolio: true,
  segment: true,
  application: { select: { id: true, name: true } },
  requestor: person,
  owner: person,
  team: true,
  approvals: {
    include: { reviewer: person },
    orderBy: { createdAt: "desc" as const },
  },
  history: { orderBy: { version: "asc" as const } },
};
export type Row = Prisma.DemandGetPayload<{ include: typeof include }>;
/** Restrict data before totals and aggregation. */
export function scope(a: Actor): Prisma.DemandWhereInput {
  if (
    a.platformAdmin &&
    a.permissions.some(
      (p) => p.resource === "demand" && p.permission === "View",
    )
  )
    return {};
  const OR = a.scopes
    .filter((x) =>
      can(a, "demand", "View", x.segmentId, x.applicationId ?? undefined),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { applicationId: x.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Build allowlisted contextual filters without loading unauthorized records. */
export function where(
  a: Actor,
  q: ReturnType<typeof filters.parse>,
): Prisma.DemandWhereInput {
  const views: Record<string, string[]> = {
    intake: ["New"],
    queue: ["New", "In Review"],
    backlog: ["Queued", "On Hold"],
    approved: ["Approved", "In Progress"],
    roadmap: ["Approved", "In Progress", "Delivered"],
    forecast: ["Queued", "Approved", "In Progress"],
    resource: ["New", "In Review", "Queued"],
    fieldglass: ["New", "In Review", "Queued"],
  };
  return {
    AND: [
      scope(a),
      {
        ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}),
        ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        ...(q.ownerId ? { ownerId: q.ownerId } : {}),
        ...(q.status
          ? { status: q.status }
          : views[q.view]
            ? { status: { in: views[q.view] } }
            : {}),
        ...(q.riskLevel ? { riskLevel: q.riskLevel } : {}),
        ...(q.requestType
          ? { requestType: q.requestType }
          : ["resource", "fieldglass"].includes(q.view)
            ? { requestType: "Resource Request (Employee / Fieldglass)" }
            : {}),
        ...(q.resourceSource
          ? { resourceSource: q.resourceSource }
          : q.view === "fieldglass"
            ? { resourceSource: "Fieldglass" }
            : {}),
        ...(q.from || q.to
          ? {
              requestedDate: {
                ...(q.from ? { gte: new Date(q.from) } : {}),
                ...(q.to ? { lte: new Date(q.to) } : {}),
              },
            }
          : {}),
        ...(q.q
          ? {
              OR: [
                { initiativeName: { contains: q.q, mode: "insensitive" } },
                { code: { contains: q.q, mode: "insensitive" } },
                {
                  application: { name: { contains: q.q, mode: "insensitive" } },
                },
              ],
            }
          : {}),
      },
    ],
  };
}
/** Read safe detail and persisted history. */
export function find(tx: Tx, a: Actor, id: string) {
  return tx.demand.findFirst({ where: { AND: [{ id }, scope(a)] }, include });
}
/** Read consistent scoped aggregate inputs. */
export function rows(tx: Tx, a: Actor, q: ReturnType<typeof filters.parse>) {
  return tx.demand.findMany({
    where: where(a, q),
    include,
    orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
  });
}
/** Insert a complete intake record. */
export function create(tx: Tx, data: Prisma.DemandUncheckedCreateInput) {
  return tx.demand.create({ data, include });
}
/** Compare and advance the persisted expected version. */
export function save(
  tx: Tx,
  row: Row,
  data: Prisma.DemandUncheckedUpdateInput,
) {
  return tx.demand.update({
    where: { id: row.id, version: row.version },
    data: { ...data, version: { increment: 1 } },
    include,
  });
}
/** Append one immutable snapshot per demand version. */
export function history(
  tx: Tx,
  row: Row,
  actorId: string,
  action: string,
  reason: string,
) {
  const { history, approvals, ...snapshot } = row;
  return tx.demandHistory.create({
    data: {
      demandId: row.id,
      actorId,
      action,
      reason,
      version: row.version,
      snapshot: JSON.parse(JSON.stringify(snapshot)),
    },
  });
}
/** Load authoritative portfolio, application and assignment mappings. */
export async function references(
  tx: Tx,
  row: {
    portfolioId: string;
    applicationId: string | null;
    teamId?: string | null;
  },
) {
  return {
    portfolio: await tx.demandPortfolio.findUnique({
      where: { id: row.portfolioId },
    }),
    app: row.applicationId
      ? await tx.application.findUnique({ where: { id: row.applicationId } })
      : null,
    team: row.teamId
      ? await tx.demandTeam.findUnique({ where: { id: row.teamId } })
      : null,
  };
}
/** Resolve persisted routes with current reviewer role data. */
export function routes(tx: Tx, portfolioId: string) {
  return tx.demandApprovalRoute.findMany({
    where: { portfolioId, active: true },
    include: {
      reviewer: {
        select: { id: true, status: true, role: { select: { name: true } } },
      },
    },
    orderBy: { id: "asc" },
  });
}
/** Create a governance request pinned to the next demand version. */
export function request(tx: Tx, row: Row, reviewerId: string, reason: string) {
  return tx.approval.create({
    data: {
      code: row.code + "-" + (row.version + 1),
      name: row.initiativeName,
      justification: reason,
      segmentId: row.segmentId,
      applicationId: row.applicationId,
      requesterId: row.requestorId,
      reviewerId,
      expiresAt: new Date(Date.now() + 7 * 86400000),
      demandId: row.id,
      demandVersion: row.version + 1,
    },
  });
}
/** Load only reference choices visible within the current actor scope. */
export async function choices(tx: Tx, a: Actor) {
  const portfolios = await tx.demandPortfolio.findMany({
    include: { teams: { where: { active: true } } },
  });
  const visible = portfolios.filter(
    (p) =>
      can(a, "demand", "View", p.segmentId) ||
      a.scopes.some(
        (x) =>
          x.segmentId === p.segmentId &&
          can(a, "demand", "View", p.segmentId, x.applicationId ?? undefined),
      ),
  );
  const applications = await tx.application.findMany({
    where: { lifecycleStatus: "Active" },
    select: { id: true, name: true, segmentId: true },
  });
  const users = await tx.user.findMany({
    where: { status: "Active" },
    select: { id: true, name: true },
  });
  const contexts = visible
    .flatMap((p) => [
      { segmentId: p.segmentId, applicationId: null as string | null },
      ...applications
        .filter((x) => x.segmentId === p.segmentId)
        .map((x) => ({ segmentId: x.segmentId, applicationId: x.id })),
    ])
    .filter((x) =>
      can(a, "demand", "View", x.segmentId, x.applicationId ?? undefined),
    );
  const owners = [];
  for (const user of users) {
    const actor = await currentActor(tx, user.id);
    const assignable = contexts.filter(
      (x) =>
        can(
          actor,
          "demand",
          "View",
          x.segmentId,
          x.applicationId ?? undefined,
        ) &&
        can(actor, "demand", "Edit", x.segmentId, x.applicationId ?? undefined),
    );
    if (assignable.length) owners.push({ ...user, contexts: assignable });
  }
  return {
    portfolios: visible,
    applications: applications.filter((x) =>
      can(a, "demand", "View", x.segmentId, x.id),
    ),
    owners,
  };
}
