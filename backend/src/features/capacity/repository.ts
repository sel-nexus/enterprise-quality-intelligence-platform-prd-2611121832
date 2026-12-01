/** Own capacity PostgreSQL reads and transactional writes. */
import { Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import * as g from "../governance/repository";
import * as s from "./schema";
export type Tx = Prisma.TransactionClient;
export const transaction = g.transaction;
export const sessionActor = g.sessionActor;
/** Restrict capacity to grants at its actual scope, never infer segment rights from app rights. */
export function scope(a: Actor): Prisma.CapacitySnapshotWhereInput {
  if (a.platformAdmin && can(a, "capacity", "View", "")) return {};
  const OR = a.scopes
    .filter((x) =>
      can(a, "capacity", "View", x.segmentId, x.applicationId ?? undefined),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { applicationId: x.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Read only visible snapshots before aggregates and pagination. */
export async function snapshots(
  tx: Tx,
  a: Actor,
  q: ReturnType<typeof s.filters.parse>,
) {
  const rows = await tx.capacitySnapshot.findMany({
    where: {
      AND: [
        scope(a),
        {
          ...(q.segmentId ? { segmentId: q.segmentId } : {}),
          ...(q.applicationId ? { applicationId: q.applicationId } : {}),
          ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}),
          ...(q.squadId ? { squadId: q.squadId } : {}),
          ...(q.skill ? { skill: q.skill } : {}),
          ...(q.from ? { periodEnd: { gt: new Date(q.from) } } : {}),
          ...(q.to ? { periodStart: { lt: new Date(q.to) } } : {}),
        },
      ],
    },
    include: { portfolio: true, squad: true, assignments: true },
    orderBy: [{ periodStart: "asc" }, { id: "asc" }],
  });
  return rows.filter(
    (x) =>
      !x.providerCohort ||
      !rows.some(
        (y) =>
          y.id !== x.id &&
          y.providerCohort === x.providerCohort &&
          y.skill === x.skill &&
          y.periodStart <= x.periodStart &&
          y.periodEnd >= x.periodEnd &&
          (y.providerObservedAt > x.providerObservedAt ||
            (+y.providerObservedAt === +x.providerObservedAt &&
              y.providerVersion > x.providerVersion)),
      ),
  );
}
/** Insert immutable actuals with their assignment ledger. */
export function create(
  tx: Tx,
  data: Prisma.CapacitySnapshotUncheckedCreateInput,
) {
  return tx.capacitySnapshot.create({ data, include: { assignments: true } });
}
/** Read demand with independent demand visibility and actual dependency/resource relationships. */
export async function demands(
  tx: Tx,
  a: Actor,
  q: ReturnType<typeof s.filters.parse>,
) {
  const rows = await tx.demand.findMany({
    where: {
      ...(q.segmentId ? { segmentId: q.segmentId } : {}),
      ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}),
      ...(q.applicationId ? { applicationId: q.applicationId } : {}),
      ...(q.skill ? { skillRequirements: { has: q.skill } } : {}),
      ...(q.squadId ? { teamId: q.squadId } : {}),
      status: { notIn: ["Delivered", "Closed"] },
    },
    include: {
      portfolio: true,
      application: {
        include: {
          dependencies: true,
          environmentMappings: { include: { environment: true } },
        },
      },
    },
  });
  return rows.filter((x) =>
    can(a, "demand", "View", x.segmentId, x.applicationId ?? undefined),
  );
}
/** Resolve reference choices only under capacity grants. */
export async function choices(tx: Tx, a: Actor) {
  return (
    await tx.demandPortfolio.findMany({
      include: { teams: { where: { active: true } } },
    })
  ).filter(
    (p) =>
      can(a, "capacity", "View", p.segmentId) ||
      a.scopes.some(
        (x) =>
          x.segmentId === p.segmentId &&
          can(a, "capacity", "View", p.segmentId, x.applicationId ?? undefined),
      ),
  );
}
