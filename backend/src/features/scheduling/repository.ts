/** Own schedule persistence, row locks, scoped aggregates and durable occurrence creation. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
export type Transaction = Prisma.TransactionClient;
export const include = {
  datasets: true,
  environmentResource:{select:{id:true,name:true,healthStatus:true,availabilityStatus:true}},
  application: { select: { id: true, name: true, segmentId: true } },
  suite: { select: { id: true, name: true } },
  owner: { select: { id: true, name: true } },
  executions: {
    orderBy: { createdAt: "desc" as const },
    take: 25,
    select: {
      id: true,
      status: true,
      scheduledFor: true,
      createdAt: true,
      job: { select: { status: true, attempts: true } },
      results: { select: { status: true, testKey: true } },
    },
  },
} satisfies Prisma.ScheduleInclude;
export type Row = Prisma.ScheduleGetPayload<{ include: typeof include }>;
/** Apply visibility before counts or aggregations. */
export function scope(actor: Actor): Prisma.ApplicationWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "scheduling" && p.permission === "View",
    )
  )
    return {};
  const scopes = actor.scopes
    .filter((s) =>
      can(
        actor,
        "scheduling",
        "View",
        s.segmentId,
        s.applicationId ?? undefined,
      ),
    )
    .map((s) => ({
      segmentId: s.segmentId,
      ...(s.applicationId ? { id: s.applicationId } : {}),
    }));
  return scopes.length ? { OR: scopes } : { id: { in: [] } };
}
/** Run atomic writes and map race/integrity failures to conflicts. */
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
        "Concurrent or related change. Reload and retry.",
      );
    throw e;
  }
}
/** Serialize schedule actions and worker occurrences on the same row. */
export async function lock(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM schedules WHERE id=${id}::uuid FOR UPDATE`;
}
/** Return only a visible schedule with bounded history. */
export function find(tx: Transaction, actor: Actor, id: string) {
  return tx.schedule.findFirst({
    where: { id, application: scope(actor) },
    include,
  });
}
/** Read a claimed schedule without client authorization context. */
export function claimed(tx: Transaction, id: string) {
  return tx.schedule.findUniqueOrThrow({ where: { id }, include });
}
/** Lock one due occurrence without blocking other workers. */
export function due(tx: Transaction, now: Date) {
  return tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM schedules WHERE status='Active' AND next_run<=${now} ORDER BY next_run FOR UPDATE SKIP LOCKED LIMIT 1`;
}
/** Create a complete schedule. */
export function insert(
  tx: Transaction,
  data: Prisma.ScheduleUncheckedCreateInput,
) {
  return tx.schedule.create({ data, include });
}
/** Check version atomically and advance it. */
export function save(
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.ScheduleUncheckedUpdateInput,
) {
  return tx.schedule.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
    include,
  });
}
/** Restrict deletion when executions retain schedule history. */
export function remove(tx: Transaction, id: string, version: number) {
  return tx.schedule.delete({ where: { id, version } });
}
/** Read scoped list and matching total in a consistent snapshot. */
export async function list(
  actor: Actor,
  q: {
    applicationId?: string;
    segmentId?: string;
    ownerId?: string;
    status?: string;
    q?: string;
    page: number;
    pageSize: number;
    sort: string;
    direction: "asc" | "desc";
  },
) {
  return db.$transaction(
    async (tx) => {
      const where: Prisma.ScheduleWhereInput = {
        application: {
          AND: [
            scope(actor),
            ...(q.segmentId ? [{ segmentId: q.segmentId }] : []),
          ],
        },
        ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        ...(q.ownerId ? { ownerId: q.ownerId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.q ? { name: { contains: q.q, mode: "insensitive" } } : {}),
      };
      return {
        items: await tx.schedule.findMany({
          where,
          include,
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
          orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
        }),
        total: await tx.schedule.count({ where }),
        page: q.page,
        pageSize: q.pageSize,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
/** Read full data inputs under a consistent scoped snapshot; never fabricate observations. */
export function automationInputs(
  actor: Actor,
  q: { applicationId?: string; segmentId?: string; framework?: string },
) {
  return db.$transaction(
    async (tx) => {
      const application: Prisma.ApplicationWhereInput = {
        AND: [
          scope(actor),
          ...(q.applicationId ? [{ id: q.applicationId }] : []),
          ...(q.segmentId ? [{ segmentId: q.segmentId }] : []),
        ],
      };
      return {
        tests: await tx.testCase.findMany({
          where: {
            application,
            ...(q.framework ? { framework: q.framework } : {}),
          },
        }),
        results: await tx.executionResult.findMany({
          where: {
            execution: { application },
            ...(q.framework ? { test: { framework: q.framework } } : {}),
          },
          include: {
            execution: {
              select: { createdAt: true, endTime: true, status: true },
            },
            test: { select: { framework: true } },
          },
        }),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
/** Persist modeled notifications idempotently, never claim external delivery. */
export async function notify(
  tx: Transaction,
  scheduleId: string,
  executionId: string,
  channel: string,
  event: string,
) {
  await tx.$executeRaw`INSERT INTO schedule_notifications(schedule_id,execution_id,channel,event) VALUES(${scheduleId}::uuid,${executionId}::uuid,${channel},${event}) ON CONFLICT(execution_id,channel,event) DO NOTHING`;
}
