/** Enforce scoped resource policy, exclusive reservations and persisted readiness. */
import { environmentIssues } from "../testdata/service";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import { Environment } from "@prisma/client";
import * as s from "./schema";
import * as r from "./repository";
/** Require visibility and exact action for every affected application. */
export function authorize(
  actor: Actor,
  permission: string,
  segmentId: string,
  ids: string[],
) {
  for (const id of ids)
    if (
      !can(actor, "environments", "View", segmentId, id) ||
      !can(actor, "environments", permission, segmentId, id)
    )
      throw new AppError(403, "FORBIDDEN", "Environment permission denied.");
}
/** Project only authorized mappings and dependencies. */
export function dto(row: r.Row, actor: Actor) {
  return {
    ...row,
    applicationIds: row.applications
      .filter((x) =>
        can(actor, "environments", "View", row.segmentId, x.applicationId),
      )
      .map((x) => x.applicationId),
    applications: row.applications
      .filter((x) =>
        can(actor, "environments", "View", row.segmentId, x.applicationId),
      )
      .map((x) => x.application),
    dependencyIds: row.dependencies
      .filter((x) =>
        x.dependency.applications.some((m) =>
          can(
            actor,
            "environments",
            "View",
            x.dependency.segmentId,
            m.applicationId,
          ),
        ),
      )
      .map((x) => x.dependencyId),
    dependencies: row.dependencies
      .filter((x) =>
        x.dependency.applications.some((m) =>
          can(
            actor,
            "environments",
            "View",
            x.dependency.segmentId,
            m.applicationId,
          ),
        ),
      )
      .map(({ dependency: { applications, ...dependency } }) => dependency),
  };
}
/** Resolve visible records and fail closed on missing or hidden IDs. */
async function find(tx: r.Transaction, actor: Actor, id: string) {
  s.uuid.parse(id);
  const row = await r.find(tx, actor, id);
  if (!row) throw new AppError(404, "NOT_FOUND", "Environment not found.");
  return row;
}
/** Compare the locked source version before any mutation. */
function version(row: { version: number }, expected: number) {
  if (row.version !== expected)
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      "Environment changed. Reload first.",
    );
}
/** Validate active owner assignment and executable grants for reservation users. */
async function owner(
  tx: r.Transaction,
  id: string,
  segmentId: string,
  ids: string[],
  execute = false,
) {
  const user = await r.owner(tx, id);
  if (!user || user.status !== "Active")
    throw new AppError(422, "INVALID_OWNER", "Owner must be active.");
  for (const appId of ids) {
    const grant = (p: { resource: string; permission: string }[]) =>
      !execute ||
      ["View", "Execute"].every((v) =>
        p.some((x) => x.resource === "environments" && x.permission === v),
      );
    if (
      !(
        user.role.name === "Platform Administrator" &&
        grant(user.role.permissions)
      ) &&
      !user.scopes.some(
        (x) =>
          x.segmentId === segmentId &&
          (!x.applicationId || x.applicationId === appId) &&
          (!x.application || x.application.segmentId === segmentId) &&
          grant(x.role.permissions),
      )
    )
      throw new AppError(
        422,
        "INVALID_OWNER",
        "Owner must be assigned with required resource authority.",
      );
  }
}
/** Check merged fields, mappings, dependency cycles and refresh chronology. */
async function validate(
  tx: r.Transaction,
  actor: Actor,
  data: ReturnType<typeof s.fields.parse>,
  permission: string,
  id?: string,
) {
  authorize(actor, permission, data.segmentId, data.applicationIds);
  const apps = await r.applications(tx, data.applicationIds);
  if (
    apps.length !== data.applicationIds.length ||
    apps.some(
      (x) => x.segmentId !== data.segmentId || x.lifecycleStatus !== "Active",
    )
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Mappings must be active applications in the same segment.",
    );
  if(data.currentReleaseId){const release=await r.release(tx,data.currentReleaseId);if(!release||release.segmentId!==data.segmentId||!data.applicationIds.includes(release.applicationId))throw new AppError(422,"INVALID_REFERENCE","Current release must belong to a mapped application");}
  await owner(tx, data.ownerId, data.segmentId, data.applicationIds);
  if (data.activeUsers > data.capacity)
    throw new AppError(422, "CAPACITY", "Active users exceed capacity.");
  if (data.lastRefreshDate && new Date(data.lastRefreshDate) > new Date())
    throw new AppError(422, "TIME_RANGE", "Refresh cannot be in the future.");
  const windows = [...data.maintenanceWindows].sort(
    (a, b) => +new Date(a.startTime) - +new Date(b.startTime),
  );
  if (
    windows.some(
      (x, i) =>
        i > 0 && new Date(x.startTime) < new Date(windows[i - 1].endTime),
    )
  )
    throw new AppError(422, "TIME_RANGE", "Maintenance windows overlap.");
  for (const dep of data.dependencyIds) {
    const queue = [dep],
      seen = new Set<string>();
    while (queue.length) {
      const current = queue.pop()!;
      if (current === id)
        throw new AppError(
          409,
          "DEPENDENCY_CYCLE",
          "Environment dependencies cannot cycle.",
        );
      if (seen.has(current)) continue;
      seen.add(current);
      const target = await r.dependency(tx, current);
      if (!target || target.segmentId !== data.segmentId)
        throw new AppError(
          422,
          "INVALID_REFERENCE",
          "Dependency must belong to the same segment.",
        );
      authorize(
        actor,
        "View",
        target.segmentId,
        target.applications.map((x) => x.applicationId),
      );
      queue.push(...target.dependencies.map((x) => x.dependencyId));
    }
  }
}
/** Create a complete resource and audit atomically. */
export async function create(actor: Actor, raw: unknown, requestId: string) {
  const data = s.createSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.graphLock(tx);
    await validate(tx, actor, data, "Create");
    const row = await r.insert(tx, data);
    await audit(tx, "EnvironmentCreated", requestId, actor.userId, row.id);
    return dto(row, actor);
  });
}
/** Read inventory and health KPIs. */
export async function list(actor: Actor, raw: unknown) {
  const result = await r.list(actor, s.filters.parse(raw));
  return { ...result, items: result.items.map((x) => dto(x, actor)) };
}
/** Read complete resource and persisted readiness. */
export function detail(actor: Actor, id: string) {
  return r.transaction(async (tx) => dto(await find(tx, actor, id), actor));
}
/** Update full merged fields while retaining historical scope and reservations. */
export async function patch(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = s.patchSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.graphLock(tx);
    await r.lock(tx, id);
    const old = await find(tx, actor, id);
    authorize(
      actor,
      "Edit",
      old.segmentId,
      old.applications.map((x) => x.applicationId),
    );
    version(old, input.version);
    const data = s.fields.parse({
      ...Object.fromEntries(
        Object.keys(s.fields.shape).map((k) => [k, old[k as keyof typeof old]]),
      ),
      applicationIds: old.applications.map((x) => x.applicationId),
      dependencyIds: old.dependencies.map((x) => x.dependencyId),
      lastRefreshDate: old.lastRefreshDate?.toISOString() ?? null,
      ...Object.fromEntries(
        Object.entries(input).filter(([k]) => k !== "version"),
      ),
    });
    if (data.segmentId !== old.segmentId)
      throw new AppError(
        409,
        "HISTORY_RETAINED",
        "Environment segment is immutable.",
      );
    const retained = await r.retained(tx, id);
    if (retained.some((x) => !data.applicationIds.includes(x.applicationId)))
      throw new AppError(
        409,
        "HISTORY_RETAINED",
        "Retained history requires its application mappings.",
      );
    await validate(tx, actor, data, "Edit", id);
    if (await r.overlaps(tx, id, new Date(), new Date("9999-01-01"))) {
      if (
        data.availabilityStatus !== "Available" ||
        data.capacity - data.activeUsers < old.capacity - old.activeUsers ||
        JSON.stringify(data.maintenanceWindows) !==
          JSON.stringify(old.maintenanceWindows)
      )
        throw new AppError(
          409,
          "RESERVATION_CONFLICT",
          "Cancel future reservations before reducing availability or capacity.",
        );
    }
    const row = await r.save(tx, id, input.version, data);
    await audit(tx, "EnvironmentEdited", requestId, actor.userId, id);
    return dto(row, actor);
  });
}
/** Calculate current readiness without pretending simulated monitoring is live. */
export function findings(row: Environment & { dependencies?: r.Row["dependencies"] }, now = new Date()) {
  const issues: string[] = [];
  if (row.availabilityStatus !== "Available")
    issues.push("Environment unavailable");
  if (row.healthStatus !== "Healthy") issues.push(`Health ${row.healthStatus}`);
  if (row.dataRefreshStatus !== "Current" || !row.lastRefreshDate)
    issues.push("Data refresh not current");
  if (row.activeUsers >= row.capacity) issues.push("Capacity exhausted");
  for (const w of s.fields.shape.maintenanceWindows.parse(
    row.maintenanceWindows,
  ))
    if (new Date(w.startTime) <= now && now < new Date(w.endTime))
      issues.push("Maintenance active");
  if (
    s.fields.shape.incidentHistory
      .parse(row.incidentHistory)
      .some((x) => x.status === "Open")
  )
    issues.push("Open incident");
  if (
    row.dependencies?.some(
      (x) =>
        x.dependency.healthStatus !== "Healthy" ||
        x.dependency.availabilityStatus !== "Available",
    )
  )
    issues.push("Dependency not ready");
  return issues;
}
/** Evaluate every transitive dependency with bounded traversal and cycle protection.
 * Notes: Hidden dependency details are never returned; unresolved graphs fail closed.
 */
export async function recursiveFindings(tx: r.Transaction, row: r.Row, now = new Date()) {
  const issues = [...findings(row, now), ...await environmentIssues(tx, row.id)];
  const visited = new Set<string>();
  const active = new Set<string>();
  const stack = [{ id: row.id, exit: false }];
  let notReady = false;
  while (stack.length) {
    const current = stack.pop()!;
    if (current.exit) { active.delete(current.id); continue; }
    if (active.has(current.id)) { notReady = true; break; }
    if (visited.has(current.id)) continue;
    if (visited.size >= 1000) { notReady = true; break; }
    visited.add(current.id);
    active.add(current.id);
    const target = await r.dependency(tx, current.id);
    if (!target || target.segmentId !== row.segmentId) { notReady = true; break; }
    if (current.id !== row.id && (findings({ ...target, dependencies: undefined }, now).length || (await environmentIssues(tx, current.id)).length)) notReady = true;
    stack.push({ id: current.id, exit: true });
    for (const edge of target.dependencies) stack.push({ id: edge.dependencyId, exit: false });
  }
  if (notReady && !issues.includes("Dependency not ready")) issues.push("Dependency not ready");
  return issues;
}

/** Persist readiness outcomes against the locked source version. */
export async function readiness(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = s.versionSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx, id);
    const row = await find(tx, actor, id);
    authorize(
      actor,
      "Execute",
      row.segmentId,
      row.applications.map((x) => x.applicationId),
    );
    version(row, input.version);
    const issues = await recursiveFindings(tx, row);
    const result = await r.readiness(tx, {
      environmentId: id,
      actorId: actor.userId,
      environmentVersion: row.version,
      status: issues.length ? "NotReady" : "Ready",
      findings: {
        issues,
        simulated: true,
        releaseStatus: "Unavailable pending releases",
        datasetStatus: issues.some(x=>x.includes("data")) ? "NotReady" : "Ready",
      },
    });
    await audit(tx, "EnvironmentValidated", requestId, actor.userId, id);
    return result;
  });
}
/** Validate a real mapped UUID for execution and schedule planning. */
export async function planning(
  tx: r.Transaction,
  actor: Actor,
  id: string,
  appId: string,
) {
  s.uuid.parse(id);
  await r.lock(tx, id);
  const row = await r.find(tx, actor, id);
  if (!row) throw new AppError(422, "INVALID_REFERENCE", "Environment must be an accessible mapped resource.");
  authorize(actor, "Execute", row.segmentId, [appId]);
  if (!row.applications.some((x) => x.applicationId === appId))
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Environment is not mapped to this application.",
    );
  if ((await recursiveFindings(tx, row)).length)
    throw new AppError(409, "NOT_READY", "Environment is not ready.");
  return row;
}
/** Reserve an exclusive half-open time window under the environment row lock. */
export async function reserve(actor: Actor, raw: unknown, requestId: string) {
  const input = s.reservationSchema.parse(raw);
  if (new Date(input.startTime) < new Date())
    throw new AppError(
      422,
      "TIME_RANGE",
      "Reservation start must be in the future.",
    );
  return r.transaction(async (tx) => {
    await r.lock(tx, input.environmentId);
    const row = await find(tx, actor, input.environmentId);
    authorize(actor, "Create", row.segmentId, [input.applicationId]);
    authorize(actor, "Execute", row.segmentId, [input.applicationId]);
    version(row, input.version);
    if (!row.applications.some((x) => x.applicationId === input.applicationId))
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Application is not mapped.",
      );
    await owner(tx, input.ownerId, row.segmentId, [input.applicationId], true);
    const start = new Date(input.startTime),
      end = new Date(input.endTime);
    if (
      row.availabilityStatus !== "Available" ||
      row.activeUsers + input.users > row.capacity
    )
      throw new AppError(
        409,
        "CAPACITY_CONFLICT",
        "Environment unavailable or capacity exhausted.",
      );
    if (
      s.fields.shape.maintenanceWindows
        .parse(row.maintenanceWindows)
        .some((x) => new Date(x.startTime) < end && new Date(x.endTime) > start)
    )
      throw new AppError(
        409,
        "MAINTENANCE_CONFLICT",
        "Reservation intersects maintenance.",
      );
    if (await r.overlaps(tx, row.id, start, end))
      throw new AppError(
        409,
        "RESERVATION_CONFLICT",
        "Reservation overlaps an existing window.",
      );
    const { version: _, ...data } = input;
    const reservation = await r.reserve(tx, {
      ...data,
      startTime: start,
      endTime: end,
    });
    await audit(
      tx,
      "EnvironmentReserved",
      requestId,
      actor.userId,
      reservation.id,
    );
    return reservation;
  });
}
/** List reservation history with scope applied. */
export function reservations(actor: Actor, raw: unknown) {
  return r.reservations(actor, s.reservationFilters.parse(raw));
}
/** Cancel only an authorized owned reservation without deleting history. */
export async function cancel(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = s.versionSchema.parse(raw);
  return r.transaction(async (tx) => {
    let item = await r.reservation(tx, id);
    if (!item) throw new AppError(404, "NOT_FOUND", "Reservation not found.");
    await r.lock(tx, item.environmentId);
    item = (await r.reservation(tx, id))!;
    const row = await find(tx, actor, item.environmentId);
    authorize(actor, "Edit", row.segmentId, [item.applicationId]);
    if (item.ownerId !== actor.userId && !actor.platformAdmin)
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only reservation owner can cancel.",
      );
    version(item, input.version);
    if (item.status !== "Reserved")
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Reservation already cancelled.",
      );
    const result = await r.cancel(tx, id, input.version);
    await audit(tx, "ReservationCancelled", requestId, actor.userId, id);
    return result;
  });
}

/** Recheck current resource grants, recursive readiness and optional reservation at execution time. */
export async function executionReady(tx: r.Transaction, actorId: string, environmentId: string | null, applicationId: string, reservationId: string | null = null, now = new Date()) {
  if (!environmentId && !reservationId) return;
  if (!environmentId) throw new AppError(422, "INVALID_REFERENCE", "Reservation requires its linked environment.");
  const user = await r.owner(tx, actorId);
  if (!user || user.status !== "Active") throw new AppError(403, "FORBIDDEN", "Execution owner is inactive.");
  const actor: Actor = {
    userId: actorId, sessionId: "worker", csrfHash: "",
    platformAdmin: user.role.name === "Platform Administrator",
    permissions: user.role.permissions,
    scopes: user.scopes.filter(x => !x.application || x.application.segmentId === x.segmentId).map(x => ({
      id: x.id, segmentId: x.segmentId, segmentName: "", applicationId: x.applicationId,
      applicationName: null, role: x.role.name, permissions: x.role.permissions,
    })),
  };
  await planning(tx, actor, environmentId, applicationId);
  if (reservationId) {
    const item = await r.reservation(tx, reservationId);
    if (!item || item.environmentId !== environmentId || item.applicationId !== applicationId || item.ownerId !== actorId || item.status !== "Reserved" || item.startTime > now || item.endTime <= now)
      throw new AppError(409, "RESERVATION_SCOPE", "Reservation must be owned, active and cover the execution time and application.");
  }
}
