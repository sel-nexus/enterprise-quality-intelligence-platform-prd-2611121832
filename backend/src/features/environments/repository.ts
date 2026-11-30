/** Own resource persistence, scope predicates and serialization locks. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import * as s from "./schema";
export type Transaction = Prisma.TransactionClient;
export const include = {
  applications: {
    include: {
      application: { select: { id: true, name: true, segmentId: true } },
    },
  },
  owner: { select: { id: true, name: true } },
  segment: { select: { id: true, name: true } },
  dependencies: {
    include: {
      dependency: {
        select: {
          id: true,
          name: true,
          healthStatus: true,
          availabilityStatus: true,
          segmentId: true,
          applications: { select: { applicationId: true } },
        },
      },
    },
  },
  readiness: { orderBy: { createdAt: "desc" as const }, take: 10 },
} satisfies Prisma.EnvironmentInclude;
export type Row = Prisma.EnvironmentGetPayload<{ include: typeof include }>;
/** Compile exact resource grants before querying or counting. */
export function scope(actor: Actor): Prisma.EnvironmentWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "environments" && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((x) =>
      can(
        actor,
        "environments",
        "View",
        x.segmentId,
        x.applicationId ?? undefined,
      ),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId
        ? { applications: { some: { applicationId: x.applicationId } } }
        : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Commit writes and audit together; surface integrity races as conflicts. */
export async function transaction<T>(work: (tx: Transaction) => Promise<T>) {
  try {
    return await db.$transaction(work, { isolationLevel: "ReadCommitted" });
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2025", "P2034"].includes(e.code)
    )
      throw new AppError(
        409,
        "CONFLICT",
        "Related or concurrent change. Reload and retry.",
      );
    throw e;
  }
}
/** Lock resources in deterministic order, including dependency graph edits. */
export async function lock(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM environments WHERE id=${id}::uuid FOR UPDATE`;
}
/** Serialize mapping and dependency mutations with shared application edits. */
export async function graphLock(tx: Transaction) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
}
/** Read only a visible resource. */
export function find(tx: Transaction, actor: Actor, id: string) {
  return tx.environment.findFirst({
    where: { AND: [{ id }, scope(actor)] },
    include,
  });
}
/** Resolve applications under the transaction. */
export function applications(tx: Transaction, ids: string[]) {
  return tx.application.findMany({ where: { id: { in: ids } } });
}
/** Resolve active owners and their current grants. */
export function owner(tx: Transaction, id: string) {
  return tx.user.findUnique({
    where: { id },
    include: {
      role: { include: { permissions: true } },
      scopes: {
        include: {
          role: { include: { permissions: true } },
          application: { select: { segmentId: true } },
        },
      },
    },
  });
}
/** Read a dependency and outgoing edges for cycle checks. */
export function dependency(tx: Transaction, id: string) {
  return tx.environment.findUnique({
    where: { id },
    include: { dependencies: true, applications: true },
  });
}
/** Insert a complete resource with real relation rows. */
export function insert(
  tx: Transaction,
  data: ReturnType<typeof s.fields.parse>,
) {
  const { applicationIds, dependencyIds, lastRefreshDate, ...fields } = data;
  return tx.environment.create({
    data: {
      ...fields,
      lastRefreshDate: lastRefreshDate ? new Date(lastRefreshDate) : null,
      applications: {
        create: applicationIds.map((applicationId) => ({ applicationId })),
      },
      dependencies: {
        create: dependencyIds.map((dependencyId) => ({ dependencyId })),
      },
    },
    include,
  });
}
/** Replace mappings without dropping links retained by reservations or executions. */
export async function save(
  tx: Transaction,
  id: string,
  version: number,
  data: ReturnType<typeof s.fields.parse>,
) {
  const { applicationIds, dependencyIds, lastRefreshDate, ...fields } = data;
  await tx.applicationEnvironment.deleteMany({
    where: { environmentId: id, applicationId: { notIn: applicationIds } },
  });
  await tx.environmentDependency.deleteMany({ where: { environmentId: id } });
  for (const applicationId of applicationIds)
    await tx.applicationEnvironment.upsert({
      where: {
        applicationId_environmentId: { applicationId, environmentId: id },
      },
      update: {},
      create: { applicationId, environmentId: id },
    });
  return tx.environment.update({
    where: { id, version },
    data: {
      ...fields,
      lastRefreshDate: lastRefreshDate ? new Date(lastRefreshDate) : null,
      version: { increment: 1 },
      dependencies: {
        create: dependencyIds.map((dependencyId) => ({ dependencyId })),
      },
    },
    include,
  });
}
/** Read all retained application links before resource remapping. */
export async function retained(tx: Transaction, id: string) {
  return [
    ...(await tx.reservation.findMany({
      where: { environmentId: id },
      select: { applicationId: true },
    })),
    ...(await tx.execution.findMany({
      where: { environmentId: id },
      select: { applicationId: true },
    })),
    ...(await tx.schedule.findMany({
      where: { environmentId: id },
      select: { applicationId: true },
    })),
  ];
}
/** Read exclusive half-open reservations, including adjacent boundaries. */
export function overlaps(tx: Transaction, id: string, start: Date, end: Date) {
  return tx.reservation.count({
    where: {
      environmentId: id,
      status: "Reserved",
      startTime: { lt: end },
      endTime: { gt: start },
    },
  });
}
/** Insert a reservation after resource locking and policy checks. */
export function reserve(
  tx: Transaction,
  data: Prisma.ReservationUncheckedCreateInput,
) {
  return tx.reservation.create({ data });
}
/** Read a reservation without projecting unrelated user fields. */
export function reservation(tx: Transaction, id: string) {
  return tx.reservation.findUnique({ where: { id } });
}
/** Retain cancellation history and advance optimistic version. */
export function cancel(tx: Transaction, id: string, version: number) {
  return tx.reservation.update({
    where: { id, version },
    data: { status: "Cancelled", version: { increment: 1 } },
  });
}
/** Persist immutable readiness findings tied to source version. */
export function readiness(
  tx: Transaction,
  data: Prisma.EnvironmentReadinessUncheckedCreateInput,
) {
  return tx.environmentReadiness.create({ data });
}
/** Read a consistent inventory and scoped KPI inputs. */
export function list(actor: Actor, q: ReturnType<typeof s.filters.parse>) {
  return db.$transaction(
    async (tx) => {
      const where: Prisma.EnvironmentWhereInput = {
        AND: [
          scope(actor),
          {
            ...(q.q
              ? {
                  OR: [
                    { name: { contains: q.q, mode: "insensitive" } },
                    { code: { contains: q.q, mode: "insensitive" } },
                  ],
                }
              : {}),
            ...(q.segmentId ? { segmentId: q.segmentId } : {}),
            ...(q.applicationId
              ? { applications: { some: { applicationId: q.applicationId } } }
              : {}),
            ...(q.ownerId ? { ownerId: q.ownerId } : {}),
            ...(q.healthStatus ? { healthStatus: q.healthStatus } : {}),
            ...(q.type ? { type: q.type } : {}),
            ...(q.availabilityStatus
              ? { availabilityStatus: q.availabilityStatus }
              : {}),
          },
        ],
      };
      const signals = await tx.environment.findMany({
        where,
        select: {
          healthStatus: true,
          availabilityStatus: true,
          capacity: true,
          activeUsers: true,
        },
      });
      return {
        items: await tx.environment.findMany({
          where,
          include,
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
        }),
        total: signals.length,
        page: q.page,
        pageSize: q.pageSize,
        kpis: {
          healthy: signals.filter((x) => x.healthStatus === "Healthy").length,
          unavailable: signals.filter(
            (x) => x.availabilityStatus !== "Available",
          ).length,
          capacity: signals.reduce((n, x) => n + x.capacity, 0),
          activeUsers: signals.reduce((n, x) => n + x.activeUsers, 0),
        },
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
/** Apply parent resource and application visibility before listing reservations. */
export function reservations(
  actor: Actor,
  q: ReturnType<typeof s.reservationFilters.parse>,
) {
  return db.$transaction(async (tx) => {
    const where: Prisma.ReservationWhereInput = {
      environment: scope(actor),
      ...(q.environmentId ? { environmentId: q.environmentId } : {}),
      ...(q.applicationId ? { applicationId: q.applicationId } : {}),
      ...(q.ownerId ? { ownerId: q.ownerId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.startDate ? { endTime: { gt: new Date(q.startDate) } } : {}),
      ...(q.endDate ? { startTime: { lt: new Date(q.endDate) } } : {}),
    };
    const rows = await tx.reservation.findMany({
      where,
      include: { application: { select: { segmentId: true } } },
      orderBy: [{ startTime: "desc" }, { id: "asc" }],
    });
    const visible = rows.filter((x) =>
      can(
        actor,
        "environments",
        "View",
        x.application.segmentId,
        x.applicationId,
      ),
    );
    return {
      items: visible.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
      total: visible.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}

/** Read all scoped health observations in the caller's snapshot, never an inventory page. */
export function healthInputs(tx: Transaction, actor: Actor, q: { applicationId?: string; segmentId?: string }) {
  return tx.environment.findMany({
    where: { AND: [scope(actor), {
      ...(q.applicationId ? { applications: { some: { applicationId: q.applicationId } } } : {}),
      ...(q.segmentId ? { segmentId: q.segmentId } : {}),
    }] },
    select: { id: true, name: true, type: true, healthStatus: true, updatedAt: true, incidentHistory: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
  });
}

/** Resolve current release for same-segment mapped application checks. */
export function release(tx:Transaction,id:string){return tx.release.findUnique({where:{id}});}
