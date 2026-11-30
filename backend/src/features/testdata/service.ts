/** Enforce metadata-only operations, separate permissions and fail-closed readiness. */
import { createHash } from "node:crypto";
import { DataSet, DataRequest } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as s from "./schema";
import * as r from "./repository";
/** Require exact action in addition to visibility. */
export function authorize(
  actor: Actor,
  permission: string,
  row: { segmentId: string; applicationId: string },
  resource = "testdata",
) {
  if (
    !can(actor, "testdata", "View", row.segmentId, row.applicationId) ||
    !can(actor, resource, permission, row.segmentId, row.applicationId)
  )
    throw new AppError(403, "FORBIDDEN", "Test-data permission denied.");
}
/** Compare the locked expected version. */
function version(row: { version: number }, expected: number) {
  if (row.version !== expected)
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      "Test data changed. Reload first.",
    );
}
/** Resolve hidden and missing records identically. */
async function find(tx: r.Transaction, actor: Actor, id: string) {
  s.uuid.parse(id);
  const row = await r.find(tx, actor, id);
  if (!row) throw new AppError(404, "NOT_FOUND", "Dataset not found.");
  return row;
}
/** Determine actual expiry and masking, independent of synthetic label. */
export function issues(row: DataSet, now = new Date()) {
  return [
    ...(row.provisioningStatus !== "Available" ? ["Dataset unavailable"] : []),
    ...(row.expirationDate <= now ? ["Dataset expired"] : []),
    ...(!row.refreshDate ? ["Dataset never refreshed"] : []),
    ...(!["Public", "Internal"].includes(row.sensitivity) &&
    row.maskingStatus !== "Masked"
      ? ["Sensitive dataset not masked"]
      : []),
  ];
}
/** Project allowlisted metadata only; sensitive labels and digests stay redacted. */
export function dto(row: r.Row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    applicationId: row.applicationId,
    segmentId: row.segmentId,
    environmentId: row.environmentId,
    ownerId: row.ownerId,
    dataType: row.dataType,
    requirementKeys: row.requirementKeys,
    sourceSystem: ["Public", "Internal"].includes(row.sensitivity)
      ? row.sourceSystem
      : "Restricted source",
    sensitivity: row.sensitivity,
    maskingStatus: row.maskingStatus,
    synthetic: row.synthetic,
    refreshDate: row.refreshDate,
    expirationDate: row.expirationDate,
    provisioningStatus: row.provisioningStatus,
    recordCount: row.recordCount,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    suiteIds: row.suites.map((x) => x.suiteId),
    operations: row.operations,
    usageHistory: row.usageHistory,
    readiness: {
      status: issues(row).length ? "NotReady" : "Ready",
      issues: issues(row),
    },
    simulated: true,
  };
}
/** Validate scope, expiry, active ownership and same-application mappings. */
async function validate(
  tx: r.Transaction,
  actor: Actor,
  data: ReturnType<typeof s.fields.parse>,
  permission: string,
  resource = "testdata",
) {
  authorize(actor, permission, data, resource);
  if (new Date(data.expirationDate) <= new Date())
    throw new AppError(422, "EXPIRATION", "Expiration must be in the future.");
  const { app, env } = await r.references(
    tx,
    data.applicationId,
    data.environmentId,
  );
  if (
    !app ||
    app.segmentId !== data.segmentId ||
    app.lifecycleStatus !== "Active" ||
    !env ||
    env.environment.segmentId !== data.segmentId
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Use an active application and its mapped environment in the same segment.",
    );
  const suites = await r.suites(tx, data.suiteIds);
  if (
    suites.length !== data.suiteIds.length ||
    suites.some((x) => x.applicationId !== data.applicationId)
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Suites must belong to this application.",
    );
  const owner = await r.owner(tx, data.ownerId);
  if (
    !owner ||
    owner.status !== "Active" ||
    !(
      owner.role.name === "Platform Administrator" ||
      owner.scopes.some(
        (x) =>
          x.segmentId === data.segmentId &&
          (!x.applicationId || x.applicationId === data.applicationId) &&
          (!x.application || x.application.segmentId === data.segmentId),
      )
    )
  )
    throw new AppError(
      422,
      "INVALID_OWNER",
      "Owner must be active and assigned to the application.",
    );
}
/** Append operation and audit in the caller transaction. */
async function history(
  tx: r.Transaction,
  actor: Actor,
  id: string,
  action: string,
  sourceVersion: number,
  status: string,
  requestId: string,
  dataRequestId?: string,
) {
  await r.operation(tx, {
    datasetId: id,
    requestId: dataRequestId,
    actorId: actor.userId,
    action,
    sourceVersion,
    status,
  });
  await audit(tx, `DataSet${action}`, requestId, actor.userId, id);
}
/** Create draft metadata without importing data. */
export async function create(actor: Actor, raw: unknown, requestId: string) {
  const data = s.createSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.graphLock(tx);
    await validate(tx, actor, data, "Create");
    const row = await r.insert(tx, data);
    await history(tx, actor, row.id, "Created", 1, "Draft", requestId);
    return dto(await find(tx, actor, row.id));
  });
}
/** Read inventory with redaction before returning. */
export async function list(actor: Actor, raw: unknown) {
  const result = await r.list(actor, s.filters.parse(raw));
  return { ...result, items: (result.items as r.Row[]).map(dto) };
}
/** Read current metadata and complete history. */
export function detail(actor: Actor, id: string) {
  return r.transaction(async (tx) => dto(await find(tx, actor, id)));
}
/** Edit draft metadata; never silently invalidate provisioned history. */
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
    authorize(actor, "Edit", old);
    version(old, input.version);
    if (old.provisioningStatus !== "Draft")
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Only draft metadata can be edited.",
      );
    const data = s.fields.parse({
      ...Object.fromEntries(
        Object.keys(s.fields.shape).map((k) => [k, old[k as keyof typeof old]]),
      ),
      suiteIds: old.suites.map((x) => x.suiteId),
      expirationDate: old.expirationDate.toISOString(),
      ...Object.fromEntries(
        Object.entries(input).filter(([k]) => k !== "version"),
      ),
    });
    await validate(tx, actor, data, "Edit");
    if (
      data.applicationId !== old.applicationId ||
      data.segmentId !== old.segmentId ||
      data.environmentId !== old.environmentId
    )
      throw new AppError(
        409,
        "HISTORY_RETAINED",
        "Historical scope is immutable.",
      );
    await r.save(tx, id, input.version, data);
    await history(tx, actor, id, "Edited", input.version, "Draft", requestId);
    return dto(await find(tx, actor, id));
  });
}
/** Persist deterministic synthetic outcomes and strict action transitions. */
export async function action(
  actor: Actor,
  id: string,
  operation: "provision" | "refresh" | "mask" | "retire",
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = s.actionSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.graphLock(tx);
    await r.lock(tx, id);
    const row = await find(tx, actor, id);
    authorize(actor, operation === "retire" ? "Edit" : "Execute", row);
    version(row, input.version);
    if (
      row.provisioningStatus === "Retired" ||
      (operation === "provision" && row.provisioningStatus !== "Draft") ||
      (operation === "refresh" && row.provisioningStatus !== "Available") ||
      (operation === "mask" && row.maskingStatus === "Masked")
    )
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Action is not valid in the current state.",
      );
    if (input.expirationDate && operation !== "refresh")
      throw new AppError(
        422,
        "INVALID_INPUT",
        "Only refresh can renew expiration.",
      );
    const expirationDate = new Date(input.expirationDate ?? row.expirationDate);
    if (operation !== "retire" && expirationDate <= new Date())
      throw new AppError(
        409,
        "EXPIRED",
        "Renew expired data through refresh before use.",
      );
    if (["provision", "refresh"].includes(operation) && !row.synthetic)
      throw new AppError(
        409,
        "SYNTHETIC_ONLY",
        "Only synthetic data can be provisioned or refreshed.",
      );
    if (operation !== "retire")
      await validate(
        tx,
        actor,
        {
          ...Object.fromEntries(
            Object.keys(s.fields.shape).map((k) => [
              k,
              row[k as keyof typeof row],
            ]),
          ),
          suiteIds: row.suites.map((x) => x.suiteId),
          expirationDate: expirationDate.toISOString(),
        } as ReturnType<typeof s.fields.parse>,
        "Execute",
      );
    await r.update(
      tx,
      id,
      input.version,
      operation === "retire"
        ? { provisioningStatus: "Retired" }
        : operation === "mask"
          ? { maskingStatus: "Masked" }
          : {
              provisioningStatus: "Available",
              refreshDate: new Date(),
              expirationDate,
              recordCount: 10,
              outcomeDigest: createHash("sha256")
                .update(`EQIP synthetic v1:${id}:${row.dataType}:10`)
                .digest("hex"),
            },
    );
    await history(
      tx,
      actor,
      id,
      operation,
      input.version,
      operation === "retire" ? "Retired" : "Completed",
      requestId,
    );
    return dto(await find(tx, actor, id));
  });
}
/** Persist request using the distinct request Create grant. */
export async function requestCreate(
  actor: Actor,
  raw: unknown,
  requestId: string,
) {
  const data = s.requestSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.graphLock(tx);
    await validate(
      tx,
      actor,
      { ...data, ownerId: actor.userId },
      "Create",
      "data-requests",
    );
    const row = await r.insertRequest(tx, data, actor.userId);
    await r.operation(tx, {
      requestId: row.id,
      actorId: actor.userId,
      action: "Requested",
      sourceVersion: 1,
      status: "Pending",
    });
    await audit(tx, "DataRequested", requestId, actor.userId, row.id);
    return requestDto((await r.request(tx, actor, row.id))!);
  });
}
/** Redact request source labels on every read. */
function requestDto<
  T extends {
    sensitivity: string;
    sourceSystem: string;
    suiteIds: string[];
    suites?: { suiteId: string }[];
  },
>(row: T) {
  return {
    ...row,
    suites: undefined,
    suiteIds: row.suites?.map((x) => x.suiteId) ?? row.suiteIds,
    sourceSystem: ["Public", "Internal"].includes(row.sensitivity)
      ? row.sourceSystem
      : "Restricted source",
  };
}
/** Read scoped request inventory. */
export async function requests(actor: Actor, raw: unknown) {
  const result = await r.list(actor, s.filters.parse(raw), true);
  return {
    ...result,
    items: (
      result.items as (DataRequest & { suites: { suiteId: string }[] })[]
    ).map(requestDto),
  };
}
/** Read scoped request detail. */
export function requestDetail(actor: Actor, id: string) {
  s.uuid.parse(id);
  return r.transaction(async (tx) => {
    const row = await r.request(tx, actor, id);
    if (!row) throw new AppError(404, "NOT_FOUND", "Data request not found.");
    return requestDto(row);
  });
}
/** Fulfill creates a draft in the same transaction; rejection/cancellation preserve history. */
export async function requestAction(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = s.requestActionSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.graphLock(tx);
    await r.lockRequest(tx, id);
    const row = await r.request(tx, actor, id);
    if (!row) throw new AppError(404, "NOT_FOUND", "Data request not found.");
    authorize(
      actor,
      input.action === "fulfill" ? "Execute" : "Edit",
      row,
      "data-requests",
    );
    version(row, input.version);
    if (row.status !== "Pending")
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Request is already terminal.",
      );
    if (
      input.action === "cancel" &&
      row.requesterId !== actor.userId &&
      !actor.platformAdmin
    )
      throw new AppError(403, "FORBIDDEN", "Only the requester may cancel.");
    let datasetId: string | undefined;
    if (input.action === "fulfill") {
      const data = s.fields.parse({
        code: row.code,
        name: row.name,
        applicationId: row.applicationId,
        segmentId: row.segmentId,
        environmentId: row.environmentId,
        ownerId: input.ownerId ?? actor.userId,
        dataType: row.dataType,
        sourceSystem: row.sourceSystem,
        sensitivity: row.sensitivity,
        synthetic: row.synthetic,
        expirationDate: row.expirationDate.toISOString(),
        suiteIds: row.suites.map((x) => x.suiteId),
        requirementKeys: row.requirementKeys,
      });
      await validate(tx, actor, data, "Create");
      const dataset = await r.insert(tx, data);
      datasetId = dataset.id;
      await history(
        tx,
        actor,
        dataset.id,
        "Created",
        1,
        "Draft",
        requestId,
        id,
      );
    }
    const status = {
      fulfill: "Fulfilled",
      reject: "Rejected",
      cancel: "Cancelled",
    }[input.action];
    const result = await r.updateRequest(
      tx,
      id,
      input.version,
      status,
      datasetId,
    );
    await r.operation(tx, {
      requestId: id,
      actorId: actor.userId,
      action: input.action,
      sourceVersion: input.version,
      status,
    });
    await audit(tx, "DataRequestAction", requestId, actor.userId, id);
    return requestDto((await r.request(tx, actor, result.id))!);
  });
}
/** Match exact catalog requirement keys, or explicit type/code metadata; never fuzzy text.
 * Notes: Bare suite requirement text is an exact case-insensitive requirement key.
 */
export function matches(row: DataSet, requirement: string) {
  const key = requirement.trim().toLowerCase();
  if (key.startsWith("type:"))
    return row.dataType.toLowerCase() === key.slice(5).trim();
  if (key.startsWith("code:"))
    return row.code.toLowerCase() === key.slice(5).trim();
  return row.requirementKeys.some((x) => x.trim().toLowerCase() === key);
}
/** Recheck active ownership and current scope assignments rather than queued metadata. */
export function owned(row: Awaited<ReturnType<typeof r.readinessInputs>>[number]) {
  return (
    row.owner.status === "Active" &&
    row.application.lifecycleStatus === "Active" &&
    (row.owner.role.name === "Platform Administrator" ||
      row.owner.scopes.some(
        (x) =>
          x.segmentId === row.segmentId &&
          (!x.applicationId || x.applicationId === row.applicationId) &&
          (!x.application || x.application.segmentId === row.segmentId),
      ))
  );
}
/** Evaluate only the usable subset against each mapped suite's explicit requirements. */
export async function environmentIssues(
  tx: r.Transaction,
  environmentId: string,
) {
  const rows = await r.readinessInputs(tx, environmentId);
  const usable = rows.filter((x) => !issues(x).length && owned(x));
  const suites = await r.environmentSuites(tx, environmentId);
  if (!rows.length) return ["No available test data"];
  if (
    !usable.length ||
    suites.some((suite) =>
      suite.testDataRequirements.some(
        (key) =>
          !usable.some(
            (row) =>
              row.applicationId === suite.applicationId &&
              row.suites.some((x) => x.suiteId === suite.id) &&
              matches(row, key),
          ),
      ),
    )
  )
    return ["Test data not ready"];
  return [];
}
/** Validate selected datasets or suite requirements at planning and runner time. */
export async function planning(
  tx: r.Transaction,
  actor: Actor,
  applicationId: string,
  environmentId: string | null,
  suiteId: string,
  ids: string[],
) {
  ids = s.ids.parse(ids);
  if (!environmentId && ids.length)
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Linked data requires an environment.",
    );
  const suite = (await r.suites(tx, [suiteId]))[0];
  if (!suite || suite.applicationId !== applicationId)
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Suite must belong to application.",
    );
  if (!ids.length && !suite.testDataRequirements.length) return [];
  if (!environmentId)
    throw new AppError(409, "NOT_READY", "Suite requires mapped test data.");
  let rows = await r.readinessInputs(tx, environmentId);
  for (const row of rows.sort((a, b) => a.id.localeCompare(b.id)))
    await r.lock(tx, row.id);
  rows = await r.readinessInputs(tx, environmentId);
  const selected = ids.length
    ? rows.filter((x) => ids.includes(x.id))
    : rows.filter(
        (x) =>
          x.applicationId === applicationId &&
          x.suites.some((m) => m.suiteId === suiteId) &&
          !issues(x).length &&
          owned(x),
      );
  if (!selected.length || (ids.length && selected.length !== ids.length))
    throw new AppError(409, "NOT_READY", "Required test data is missing.");
  if (
    suite.testDataRequirements.some(
      (key) => !selected.some((row) => matches(row, key)),
    )
  )
    throw new AppError(
      409,
      "NOT_READY",
      "Suite data requirements are not satisfied.",
    );
  for (const row of selected) {
    authorize(actor, "Execute", row);
    if (
      row.applicationId !== applicationId ||
      !row.suites.some((x) => x.suiteId === suiteId) ||
      issues(row).length ||
      !owned(row)
    )
      throw new AppError(409, "NOT_READY", "Linked test data is not ready.");
    await r.lock(tx, row.id);
  }
  return selected;
}
/** Reconstruct current worker grants and record consumption only at successful completion. */
export async function runner(
  tx: r.Transaction,
  actorId: string,
  applicationId: string,
  environmentId: string | null,
  suiteId: string,
  ids: string[],
  executionId?: string,
) {
  const user = await r.owner(tx, actorId);
  if (!user || user.status !== "Active")
    throw new AppError(403, "FORBIDDEN", "Data consumer inactive.");
  const actor: Actor = {
    userId: actorId,
    sessionId: "worker",
    csrfHash: "",
    platformAdmin: user.role.name === "Platform Administrator",
    permissions: user.role.permissions,
    scopes: user.scopes.map((x) => ({
      id: x.id,
      segmentId: x.segmentId,
      segmentName: "",
      applicationId: x.applicationId,
      applicationName: null,
      role: x.role.name,
      permissions: x.role.permissions,
    })),
  };
  const rows = await planning(
    tx,
    actor,
    applicationId,
    environmentId,
    suiteId,
    ids,
  );
  if (executionId)
    for (const row of rows)
      await r.usage(tx, row.id, executionId, actorId, row.version);
}
