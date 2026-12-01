import { processStaged } from "../capacity/service";
/** Enforce scoped simulations and own notifications with atomic persistent outcomes. */
import { IntegrationJob, Integration, Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { AppError } from "../../middleware/errors";
import { can } from "../identity/service";
import { audit } from "../../platform/audit";
import { config } from "../../config";
import * as r from "./repository";
import {featureEnabled, template} from "../admin/repository";
import * as s from "./schema";
/** Revalidate active users and role restrictions from PostgreSQL. */
export async function currentActor(
  tx: r.Transaction,
  id: string,
): Promise<Actor> {
  const u = await r.user(tx, id);
  if (!u || u.status !== "Active")
    throw new AppError(403, "FORBIDDEN", "Actor is inactive");
  return {
    userId: id,
    sessionId: "worker",
    csrfHash: "",
    platformAdmin: u.role.name === "Platform Administrator",
    permissions:
      u.role.name === "Platform Administrator" ? u.role.permissions : [],
    scopes: u.scopes
      .filter((x) => !x.application || x.application.segmentId === x.segmentId)
      .map((x) => ({
        id: x.id,
        segmentId: x.segmentId,
        segmentName: "",
        applicationId: x.applicationId,
        applicationName: null,
        role: x.role.name,
        permissions: x.role.permissions.filter(
          (g) =>
            (!["Read Only User", "Auditor"].includes(x.role.name) ||
              g.permission === "View") &&
            x.role.name !== "Vendor Partner",
        ),
      })),
  };
}
/** Require distinct visibility and action grants in the authoritative scope. */
export function authorize(
  a: Actor,
  permission: string,
  row: { segmentId: string; applicationId: string | null },
) {
  if (
    !can(
      a,
      "integrations",
      "View",
      row.segmentId,
      row.applicationId ?? undefined,
    ) ||
    !can(
      a,
      "integrations",
      permission,
      row.segmentId,
      row.applicationId ?? undefined,
    )
  )
    throw new AppError(403, "FORBIDDEN", "Integration permission denied");
}
/** Return hidden and missing entities identically. */
async function find(tx: r.Transaction, a: Actor, id: string) {
  s.uuid.parse(id);
  const row = await r.find(tx, a, id);
  if (!row) throw new AppError(404, "NOT_FOUND", "Integration not found");
  return row;
}
/** Reject stale writes without replacing user drafts. */
function version(row: { version: number }, expected: number) {
  if (row.version !== expected)
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      "Record changed. Reload before resubmitting.",
    );
}
/** Read the catalog after strict query validation. */
export function list(a: Actor, raw: unknown) {
  return r.list(a, s.filters.parse(raw));
}
/** Read full metadata and actual audit correlation records. */
export function detail(a: Actor, id: string) {
  return r.transaction(async (tx) => {
    const row = await find(tx, a, id);
    return {
      ...row,
      auditLogs: await r.auditEventFindMany(tx, {
        where: { entityId: id },
        orderBy: { createdAt: "desc" },
      }),
    };
  });
}
/** Configure only simulated allowlisted fields while no job is active. */
export function patch(a: Actor, id: string, raw: unknown, requestId: string) {
  s.uuid.parse(id);
  const data = s.configSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx, id);
    const actor = await currentActor(tx, a.userId);
    const row = await find(tx, actor, id);
    authorize(actor, "Configure", row);
    version(row, data.version);
    if (["Queued", "Running"].includes(row.connectionStatus))
      throw new AppError(409, "BUSY", "Wait for active sync");
    if (data.ownerId) {
      const owner = await currentActor(tx, data.ownerId);
      if (
        !can(
          owner,
          "integrations",
          "View",
          row.segmentId,
          row.applicationId ?? undefined,
        )
      )
        throw new AppError(
          422,
          "INVALID_OWNER",
          "Owner needs current visibility",
        );
    }
    const { version: _, ...fields } = data;
    const result = await r.save(tx, id, {
      ...fields,
      nextSync: data.syncFrequency ? nextSync(data.syncFrequency) : undefined,
    });
    await audit(tx, "IntegrationConfigured", requestId, actor.userId, id);
    return result;
  });
}
/** Compute elapsed simulation recurrence; on-demand has no timer. */
export function nextSync(frequency: string) {
  const ms: Record<string, number> = {
    Hourly: 3600000,
    Daily: 86400000,
    Weekly: 604800000,
  };
  return ms[frequency] ? new Date(Date.now() + ms[frequency]) : null;
}
/** Atomically enqueue one job and status using a partial unique active-job index. */
async function enqueue(
  tx: r.Transaction,
  a: Actor,
  row: Integration,
  requestId: string,
) {
  authorize(a, "Execute", row);
  if (row.connectionStatus === "Disabled")
    throw new AppError(409, "DISABLED", "Enable simulated connection first");
  if (["Queued", "Running"].includes(row.connectionStatus))
    throw new AppError(409, "BUSY", "Sync already active");
  const job = await r.integrationJobCreate(tx, {
    data: {
      integrationId: row.id,
      actorId: a.userId,
      sourceVersion: row.version,
      scenario: row.simulationScenario,
      maxAttempts: row.retryLimit + 1,
      retryDelayMs: row.retryDelayMs,
    },
  });
  await r.save(tx, row.id, {
    connectionStatus: "Queued",
    nextSync: nextSync(row.syncFrequency),
  });
  await audit(tx, "IntegrationSyncQueued", requestId, a.userId, row.id);
  return { jobId: job.id, status: "Queued", simulated: true };
}
/** Submit manual sync or terminal failure retry under expected version. */
export function sync(a: Actor, id: string, raw: unknown, requestId: string) {
  s.uuid.parse(id);
  const data = s.syncSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx, id);
    const actor = await currentActor(tx, a.userId);
    const row = await find(tx, actor, id);
    version(row, data.version);
    return enqueue(tx, actor, row, requestId);
  });
}
/** Read only accessible persisted attempt outputs. */
export function history(a: Actor, id: string, raw: unknown) {
  const q = s.historyFilters.parse(raw);
  return r.transaction(async (tx) => {
    await find(tx, a, id);
    return r.history(tx, id, q);
  });
}
/** Persist a trigger inside the source transaction; no direct external communication. */
export function event(
  tx: r.Transaction,
  data: Prisma.NotificationEventUncheckedCreateInput,
) {
  return r.notificationEventUpsert(tx, {
    where: { sourceKey: data.sourceKey },
    update: {},
    create: data,
  });
}
/** Complete a fenced durable attempt and persist actual simulation output or failure. */
export async function run(job: IntegrationJob) {
  return r.transaction(async (tx) => {
    await r.fence(tx, job);
    await r.lock(tx, job.integrationId);
    const row = await r.integrationFindUniqueOrThrow(tx, {
      where: { id: job.integrationId },
    });
    let error: string | null = null;
    let permanent = false;
    if (job.lastError === "Worker lease expired; attempts exhausted") {
      error = job.lastError;
      permanent = true;
    }
    try {
      authorize(await currentActor(tx, job.actorId), "Execute", row);
      if (row.connectionStatus === "Disabled")
        throw new AppError(403, "FORBIDDEN", "Connection disabled");
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      error = "Current actor authority revoked";
      permanent = true;
    }
    if (
      !error &&
      (job.scenario === "failure" ||
        (job.scenario === "transient" && job.attempts === 1))
    )
      error = "Simulated provider unavailable; no external request made";
    const retry = !!error && !permanent && job.attempts < job.maxAttempts;
    const status = error ? (retry ? "RetryQueued" : "Failed") : "Succeeded";
    const output: Prisma.InputJsonObject = error
      ? { simulated: true, records: 0 }
      : {
          simulated: true,
          source: row.name,
          objects: row.dataObjects,
          records: row.dataObjects.length,
          boundary: "Synthetic metadata only; no third-party exchange",
        };
    const record = await r.syncRecordCreate(tx, {
      data: {
        integrationId: row.id,
        jobId: job.id,
        attempt: job.attempts,
        status,
        error,
        output,
      },
    });
    if (!error && ["Workday", "Fieldglass"].includes(row.name)) {
      await r.integrationCapacitySnapshotCreate(tx, {
        data: {
          syncRecordId: record.id,
          segmentId: row.segmentId,
          source: row.name,
          resourceType: row.name === "Workday" ? "Employee" : "Contractor",
          skill: "Quality Engineering",
          availableFte: "5.00",
          committedFte: "3.00",
          // A source sync describes one stable monthly cohort, not a new rolling overlap.
          periodStart: new Date(
            Date.UTC(
              job.createdAt.getUTCFullYear(),
              job.createdAt.getUTCMonth(),
              1,
            ),
          ),
          periodEnd: new Date(
            Date.UTC(
              job.createdAt.getUTCFullYear(),
              job.createdAt.getUTCMonth() + 1,
              1,
            ),
          ),
        },
      });
    }
    if (!error) await processStaged(tx);
    await r.integrationJobUpdate(tx, {
      where: { id: job.id },
      data: {
        status: retry ? "Queued" : error ? "Failed" : "Succeeded",
        lastError: error,
        leaseUntil: null,
        workerId: null,
        endedAt: retry ? null : new Date(),
        availableAt: new Date(Date.now() + job.retryDelayMs * job.attempts),
      },
    });
    await r.save(tx, row.id, {
      connectionStatus: retry ? "Queued" : error ? "Failed" : "Ready",
      lastSync: error ? undefined : new Date(),
      errorCount: error ? { increment: 1 } : undefined,
    });
    await audit(tx, "IntegrationSync" + status, job.id, job.actorId, row.id);
    if (error)
      await event(tx, {
        sourceKey: record.id,
        segmentId: row.segmentId,
        applicationId: row.applicationId,
        resource: "integrations",
        trigger: "Integration Sync Failure",
        entityId: row.id,
      });
  });
}
/** Process one leased sync using the real worker path. */
export async function tick(workerId: string) {
  const job = await r.claim(workerId, config.JOB_LEASE_MS);
  if (!job) return false;
  await run(job);
  return true;
}
/** Schedule due simulations and record revoked owners as durable failures. */
export async function scanDue() {
  return r.transaction(async (tx) => {
    const rows = await r.due(tx);
    if (!rows.length) return;
    const row = await r.integrationFindUniqueOrThrow(tx, {
      where: { id: rows[0].id },
    });
    try {
      await enqueue(tx, await currentActor(tx, row.ownerId), row, row.id);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      await r.save(tx, row.id, {
        connectionStatus: "Failed",
        nextSync: nextSync(row.syncFrequency),
        errorCount: { increment: 1 },
      });
      await audit(
        tx,
        "IntegrationScheduledDenied",
        row.id,
        row.ownerId,
        row.id,
      );
    }
  });
}
/** Return defaults without side effects; all preference writes are versioned and audited. */
export async function preferences(a: Actor) {
  return r.transaction(
    async (tx) =>
      (await r.notificationPreferenceFindUnique(tx, {
        where: { userId: a.userId },
      })) ?? {
        userId: a.userId,
        channels: ["InApp"],
        triggers: [...s.triggers],
        version: 1,
      },
  );
}
/** Manage only the authenticated user's personal delivery policy. */
export function patchPreferences(a: Actor, raw: unknown, requestId: string) {
  const data = s.preferenceSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lockUser(tx, a.userId);
    await currentActor(tx, a.userId);
    const old = await r.notificationPreferenceFindUnique(tx, {
      where: { userId: a.userId },
    });
    version(old ?? { version: 1 }, data.version);
    const result = await r.notificationPreferenceUpsert(tx, {
      where: { userId: a.userId },
      create: {
        userId: a.userId,
        channels: data.channels,
        triggers: data.triggers,
        version: 2,
      },
      update: {
        channels: data.channels,
        triggers: data.triggers,
        version: { increment: 1 },
      },
    });
    await audit(
      tx,
      "NotificationPreferencesChanged",
      requestId,
      a.userId,
      a.userId,
    );
    return result;
  });
}
/** Read owned channel delivery rows, filtered by current source visibility before totals. */
export function notifications(a: Actor, raw: unknown) {
  const q = s.notificationFilters.parse(raw);
  return r.transaction(async (tx) => {
    return r.notifications(tx, a, q);
  });
}
/** Change own read state without accepting recipient or delivery metadata. */
export function patchNotifications(a: Actor, raw: unknown, requestId: string) {
  const data = s.readSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lockNotification(tx, data.id);
    const actor = await currentActor(tx, a.userId);
    const row = await r.notificationFindFirst(tx, {
      where: { id: data.id, userId: a.userId },
    });
    if (
      !row ||
      !can(
        actor,
        row.resource,
        "View",
        row.segmentId,
        row.applicationId ?? undefined,
      )
    )
      throw new AppError(404, "NOT_FOUND", "Notification not found");
    version(row, data.version);
    const result = await r.notificationUpdate(tx, {
      where: { id: row.id },
      data: {
        readAt: data.read ? new Date() : null,
        version: { increment: 1 },
      },
    });
    await audit(
      tx,
      "NotificationReadStateChanged",
      requestId,
      a.userId,
      row.id,
    );
    return result;
  });
}
/** Deliver modeled channels once per recipient/event/channel after current scope and preferences. */
export async function deliver() {
  return r.transaction(async (tx) => {
    if (!await featureEnabled(tx,"notification-delivery")) return false;
    const rows = await r.pendingEvent(tx);
    if (!rows.length) return false;
    const row = await r.notificationEventFindUniqueOrThrow(tx, {
      where: { id: rows[0].id },
    });
    const global = await template(tx,row.trigger);
    const users = await r.userFindMany(tx, {
      where: {
        status: "Active",
        ...(row.recipientCursor ? { id: { gt: row.recipientCursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: r.BATCH_SIZE,
      select: { id: true },
    });
    for (const u of users) {
      const actor = await currentActor(tx, u.id);
      if (
        !can(
          actor,
          row.resource,
          "View",
          row.segmentId,
          row.applicationId ?? undefined,
        )
      )
        continue;
      const prefs = await r.notificationPreferenceFindUnique(tx, {
        where: { userId: u.id },
      });
      if (global?.enabled === false || (prefs && !prefs.triggers.includes(row.trigger))) continue;
      for (const channel of (prefs?.channels ?? ["InApp"]).filter(c => !global || global.channels.includes(c)))
        await r.notificationUpsert(tx, {
          where: {
            userId_eventId_channel: { userId: u.id, eventId: row.id, channel },
          },
          update: {},
          create: {
            userId: u.id,
            eventId: row.id,
            segmentId: row.segmentId,
            applicationId: row.applicationId,
            resource: row.resource,
            trigger: row.trigger,
            channel,
            message: (global?.message ?? "{trigger}: {entityId}").replace(/\{(trigger|entityId|resource)\}/g, (_,key: "trigger"|"entityId"|"resource") => row[key]),
            templateVersion: global?.version ?? null,
            deliveryStatus:
              channel === "InApp" ? "Available" : "SimulatedDelivered",
          },
        });
    }
    await r.notificationEventUpdate(tx, {
      where: { id: row.id },
      data: {
        recipientCursor: users[users.length - 1]?.id ?? row.recipientCursor,
        processedAt: users.length < r.BATCH_SIZE ? new Date() : null,
      },
    });
    await audit(
      tx,
      users.length < r.BATCH_SIZE
        ? "NotificationEventDelivered"
        : "NotificationBatchDelivered",
      row.id,
      null,
      row.id,
    );
    return true;
  });
}

/** Drain at most one durable outbox batch; queue acknowledgment, events and audits commit together. */
export async function collectWorkflowEvents() {
  return r.transaction(async (tx) => {
    const rows = await r.collectBatch(tx);
    for (const row of rows) {
      const data = row.payload as Prisma.NotificationEventUncheckedCreateInput;
      const collected = await event(tx, data);
      await r.correlateEvent(tx, collected.id);
      await r.acknowledge(tx, row.id);
    }
    return rows.length;
  });
}
