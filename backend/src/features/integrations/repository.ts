/** Own PostgreSQL queries, locks, scope predicates and durable integration outcomes. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import * as s from "./schema";
export type Transaction = Prisma.TransactionClient;
/** Roll back all domain, history and audit writes together. */
export async function transaction<T>(work: (tx: Transaction) => Promise<T>) {
  try {
    return await db.$transaction(work, { timeout: 20000 });
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2025", "P2034"].includes(e.code)
    )
      throw new AppError(
        409,
        "CONFLICT",
        "Related or concurrent change. Reload first.",
      );
    throw e;
  }
}
/** Restrict scope before totals; segment-only rows require segment-wide assignments. */
export function scope(
  actor: Actor,
  resource = "integrations",
): Prisma.IntegrationWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === resource && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((x) =>
      can(actor, resource, "View", x.segmentId, x.applicationId ?? undefined),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { applicationId: x.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Lock the integration shared by config, submissions and worker completion. */
export async function lock(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM integrations WHERE id=${id}::uuid FOR UPDATE`;
}
/** Read visible metadata with a safe owner projection. */
export function find(tx: Transaction, actor: Actor, id: string) {
  return tx.integration.findFirst({
    where: { AND: [{ id }, scope(actor)] },
    include: { owner: { select: { id: true, name: true } } },
  });
}
/** Reconstruct authoritative users and assignments, not queued grants. */
export function user(tx: Transaction, id: string) {
  return tx.user.findUnique({
    where: { id },
    include: {
      role: { include: { permissions: true } },
      scopes: {
        include: {
          role: { include: { permissions: true } },
          application: true,
        },
      },
    },
  });
}
/** Read catalog under a consistent database snapshot. */
export function list(actor: Actor, q: ReturnType<typeof s.filters.parse>) {
  return transaction(async (tx) => {
    const where: Prisma.IntegrationWhereInput = {
      AND: [
        scope(actor),
        {
          ...(q.q ? { name: { contains: q.q, mode: "insensitive" } } : {}),
          ...(q.segmentId ? { segmentId: q.segmentId } : {}),
          ...(q.applicationId ? { applicationId: q.applicationId } : {}),
          ...(q.ownerId ? { ownerId: q.ownerId } : {}),
          ...(q.status ? { connectionStatus: q.status } : {}),
          ...(q.systemType ? { systemType: q.systemType } : {}),
        },
      ],
    };
    return {
      items: await tx.integration.findMany({
        where,
        include: { owner: { select: { id: true, name: true } } },
        orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      total: await tx.integration.count({ where }),
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}
/** Persist versioned configuration or worker status. */
export function save(
  tx: Transaction,
  id: string,
  data: Prisma.IntegrationUncheckedUpdateInput,
) {
  return tx.integration.update({
    where: { id },
    data: { ...data, version: { increment: 1 } },
  });
}
/** Read complete paginated outputs and staged capacity snapshots. */
export async function history(
  tx: Transaction,
  id: string,
  q: ReturnType<typeof s.historyFilters.parse>,
) {
  return {
    items: await tx.syncRecord.findMany({
      where: { integrationId: id },
      include: {
        snapshots: true,
        job: {
          select: {
            actorId: true,
            sourceVersion: true,
            attempts: true,
            maxAttempts: true,
            lastError: true,
            status: true,
          },
        },
      },
      orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    total: await tx.syncRecord.count({ where: { integrationId: id } }),
    page: q.page,
    pageSize: q.pageSize,
  };
}
/** Claim ready or expired work using skip-locked leases. */
export async function claim(workerId: string, leaseMs: number) {
  return transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM integration_jobs WHERE (status='Queued' AND available_at<=now()) OR (status='Running' AND lease_until<now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!rows.length) return null;
    const old = await tx.integrationJob.findUniqueOrThrow({
      where: { id: rows[0].id },
    });
    return tx.integrationJob.update({
      where: { id: old.id },
      data: {
        status: "Running",
        workerId,
        attempts:
          old.attempts < old.maxAttempts ? { increment: 1 } : old.attempts,
        leaseUntil: new Date(Date.now() + leaseMs),
        startedAt: old.startedAt ?? new Date(),
        lastError:
          old.attempts >= old.maxAttempts
            ? "Worker lease expired; attempts exhausted"
            : old.lastError,
      },
    });
  });
}
/** Fence stale workers before any completion output. */
export async function fence(
  tx: Transaction,
  job: { id: string; workerId: string | null; attempts: number },
) {
  await tx.$queryRaw`SELECT id FROM integration_jobs WHERE id=${job.id}::uuid FOR UPDATE`;
  const row = await tx.integrationJob.findUniqueOrThrow({
    where: { id: job.id },
  });
  if (
    row.status !== "Running" ||
    row.workerId !== job.workerId ||
    row.attempts !== job.attempts ||
    !row.leaseUntil ||
    +row.leaseUntil <= Date.now()
  )
    throw new AppError(409, "LEASE_LOST", "Worker lease lost");
  return row;
}

/** Own the auditEvent findMany persistence operation in the caller transaction. */
export function auditEventFindMany(
  tx: Transaction,
  args: Prisma.AuditEventFindManyArgs,
) {
  return tx.auditEvent.findMany(args);
}

/** Own the integrationJob create persistence operation in the caller transaction. */
export function integrationJobCreate(
  tx: Transaction,
  args: Prisma.IntegrationJobCreateArgs,
) {
  return tx.integrationJob.create(args);
}

/** Own the notificationEvent upsert persistence operation in the caller transaction. */
export function notificationEventUpsert(
  tx: Transaction,
  args: Prisma.NotificationEventUpsertArgs,
) {
  return tx.notificationEvent.upsert(args);
}

/** Own the integration findUniqueOrThrow persistence operation in the caller transaction. */
export function integrationFindUniqueOrThrow(
  tx: Transaction,
  args: Prisma.IntegrationFindUniqueOrThrowArgs,
) {
  return tx.integration.findUniqueOrThrow(args);
}

/** Own the syncRecord create persistence operation in the caller transaction. */
export function syncRecordCreate(
  tx: Transaction,
  args: Prisma.SyncRecordCreateArgs,
) {
  return tx.syncRecord.create(args);
}

/** Own the integrationCapacitySnapshot create persistence operation in the caller transaction. */
export function integrationCapacitySnapshotCreate(
  tx: Transaction,
  args: Prisma.IntegrationCapacitySnapshotCreateArgs,
) {
  return tx.integrationCapacitySnapshot.create(args);
}

/** Own the integrationJob update persistence operation in the caller transaction. */
export function integrationJobUpdate(
  tx: Transaction,
  args: Prisma.IntegrationJobUpdateArgs,
) {
  return tx.integrationJob.update(args);
}

/** Own the notificationPreference findUnique persistence operation in the caller transaction. */
export function notificationPreferenceFindUnique(
  tx: Transaction,
  args: Prisma.NotificationPreferenceFindUniqueArgs,
) {
  return tx.notificationPreference.findUnique(args);
}

/** Own the notificationPreference upsert persistence operation in the caller transaction. */
export function notificationPreferenceUpsert(
  tx: Transaction,
  args: Prisma.NotificationPreferenceUpsertArgs,
) {
  return tx.notificationPreference.upsert(args);
}

/** Own the notification findFirst persistence operation in the caller transaction. */
export function notificationFindFirst(
  tx: Transaction,
  args: Prisma.NotificationFindFirstArgs,
) {
  return tx.notification.findFirst(args);
}

/** Own the notification update persistence operation in the caller transaction. */
export function notificationUpdate(
  tx: Transaction,
  args: Prisma.NotificationUpdateArgs,
) {
  return tx.notification.update(args);
}

/** Own the notificationEvent findUniqueOrThrow persistence operation in the caller transaction. */
export function notificationEventFindUniqueOrThrow(
  tx: Transaction,
  args: Prisma.NotificationEventFindUniqueOrThrowArgs,
) {
  return tx.notificationEvent.findUniqueOrThrow(args);
}

/** Own the user findMany persistence operation in the caller transaction. */
export function userFindMany(tx: Transaction, args: Prisma.UserFindManyArgs) {
  return tx.user.findMany(args);
}

/** Own the notification upsert persistence operation in the caller transaction. */
export function notificationUpsert(
  tx: Transaction,
  args: Prisma.NotificationUpsertArgs,
) {
  return tx.notification.upsert(args);
}

/** Own the notificationEvent update persistence operation in the caller transaction. */
export function notificationEventUpdate(
  tx: Transaction,
  args: Prisma.NotificationEventUpdateArgs,
) {
  return tx.notificationEvent.update(args);
}

/** Cap both collection and delivery work independently of table size. */
export const BATCH_SIZE = 50;
/** Lock personal preference state against concurrent first writes. */
export async function lockUser(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`;
}
/** Serialize read-state changes. */
export async function lockNotification(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM notifications WHERE id=${id}::uuid FOR UPDATE`;
}
/** Claim one elapsed recurrence. */
export function due(tx: Transaction) {
  return tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM integrations WHERE next_sync<=now() AND connection_status IN ('Ready','Failed') ORDER BY next_sync FOR UPDATE SKIP LOCKED LIMIT 1`;
}
/** Claim one event, retaining its recipient progress across worker restarts. */
export function pendingEvent(tx: Transaction) {
  return tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM notification_events WHERE processed_at IS NULL ORDER BY created_at, id FOR UPDATE SKIP LOCKED LIMIT 1`;
}
/** Read one statement snapshot without retaining an interactive transaction or row locks.
 * Notes: Session validation remains at the HTTP boundary. Both counts apply source
 * visibility; the badge intentionally ignores list filters. Only page rows leave SQL.
 */
export async function notifications(
  a: Actor,
  q: ReturnType<typeof s.notificationFilters.parse>,
) {
  const resources = [
    ...new Set(
      [...a.permissions, ...a.scopes.flatMap((x) => x.permissions)]
        .filter((x) => x.permission === "View")
        .map((x) => x.resource),
    ),
  ];
  const grants = resources.map((resource) => {
    if (
      a.platformAdmin &&
      a.permissions.some(
        (p) => p.resource === resource && p.permission === "View",
      )
    )
      return Prisma.sql`resource = ${resource}`;
    const assignments = a.scopes
      .filter((x) =>
        can(a, resource, "View", x.segmentId, x.applicationId ?? undefined),
      )
      .map(
        (x) =>
          Prisma.sql`(segment_id = ${x.segmentId}::uuid ${
            x.applicationId
              ? Prisma.sql`AND application_id = ${x.applicationId}::uuid`
              : Prisma.empty
          })`,
      );
    return Prisma.sql`(resource = ${resource} AND (${
      assignments.length ? Prisma.join(assignments, " OR ") : Prisma.sql`FALSE`
    }))`;
  });
  const visibility = grants.length
    ? Prisma.join(grants, " OR ")
    : Prisma.sql`FALSE`;
  const filters = [Prisma.sql`TRUE`];
  if (q.segmentId) filters.push(Prisma.sql`segment_id = ${q.segmentId}::uuid`);
  if (q.applicationId)
    filters.push(Prisma.sql`application_id = ${q.applicationId}::uuid`);
  if (q.channel) filters.push(Prisma.sql`channel = ${q.channel}`);
  if (q.trigger) filters.push(Prisma.sql`trigger = ${q.trigger}`);
  if (q.unread)
    filters.push(
      q.unread === "true"
        ? Prisma.sql`read_at IS NULL`
        : Prisma.sql`read_at IS NOT NULL`,
    );
  const filtered = Prisma.join(filters, " AND ");
  // Identifiers and direction come only from these validated allowlists, never raw input.
  const column = {
    createdAt: Prisma.sql`created_at`,
    trigger: Prisma.sql`trigger`,
    channel: Prisma.sql`channel`,
  }[q.sort];
  const direction = q.direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const rows = await db.$queryRaw<
    (import("@prisma/client").Notification & {
      total: bigint;
      unreadCount: bigint;
      ordinal: bigint;
    })[]
  >(Prisma.sql`
    WITH visible AS NOT MATERIALIZED (
      SELECT * FROM notifications WHERE user_id = ${a.userId}::uuid AND (${visibility})
    ), counts AS (
      SELECT count(*) FILTER (WHERE ${filtered}) AS total,
        count(*) FILTER (WHERE channel = 'InApp' AND read_at IS NULL) AS "unreadCount"
      FROM visible
    ), page AS (
      SELECT id, user_id AS "userId", event_id AS "eventId", segment_id AS "segmentId",
        application_id AS "applicationId", resource, trigger, channel,
        delivery_status AS "deliveryStatus", simulated, read_at AS "readAt", version,
        created_at AS "createdAt", message, template_version AS "templateVersion",
        row_number() OVER (ORDER BY ${column} ${direction}, id ASC) AS ordinal
      FROM visible WHERE ${filtered}
      ORDER BY ${column} ${direction}, id ASC
      LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}
    )
    SELECT page.*, counts.total, counts."unreadCount" FROM counts
    LEFT JOIN page ON TRUE ORDER BY page.ordinal
  `);
  return {
    items: rows
      .filter((x) => x.id !== null)
      .map(({ total, unreadCount, ordinal, ...item }) => item),
    total: Number(rows[0].total),
    unreadCount: Number(rows[0].unreadCount),
    page: q.page,
    pageSize: q.pageSize,
  };
}
/** Claim only pending outbox rows; no high-water mark can skip a late commit. */
export function collectBatch(tx: Transaction) {
  return tx.$queryRaw<
    { id: bigint; payload: Prisma.JsonValue }[]
  >`SELECT id,payload FROM integration_notification_outbox WHERE processed_at IS NULL ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 50`;
}
/** Acknowledge only after event and audit persistence succeed. */
export function acknowledge(tx: Transaction, id: bigint) {
  return tx.$executeRaw`UPDATE integration_notification_outbox SET processed_at=now() WHERE id=${id}`;
}
/** Link each collected event to an immutable audit, including replay-safe existing events. */
export async function correlateEvent(tx: Transaction, id: string) {
  const row = await tx.notificationEvent.findUniqueOrThrow({ where: { id } });
  if (row.auditId) return;
  const entry = await tx.auditEvent.create({
    data: {
      action: "NotificationEventCollected",
      requestId: id,
      entityId: row.entityId,
    },
  });
  await tx.notificationEvent.update({
    where: { id },
    data: { auditId: entry.id },
  });
}
