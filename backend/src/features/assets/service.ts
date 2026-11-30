/** Enforce exact application grants, reference integrity, concurrency and transactional audit. */
import { Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { scopeWhere } from "../applications/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as schema from "./schema";
import * as repo from "./repository";
/** Convert a safe persistence projection into its discriminated public contract. */
export function dto(kind: schema.Kind, row: repo.Row) {
  const { applications, applicationId, dependencyId, ...fields } = row;
  return {
    ...fields,
    kind,
    ...(kind === "dependencies"
      ? {
          sourceApplicationId: applicationId,
          targetApplicationId: dependencyId,
        }
      : kind === "apis"
        ? { applicationId, simulated: true }
        : { applicationIds: applications?.map((a) => a.applicationId) ?? [] }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
/** Extract all contexts whose visibility or maintenance is required. */
function contexts(input: schema.AssetInput) {
  return input.kind === "apis"
    ? [input.applicationId]
    : input.kind === "dependencies"
      ? [input.sourceApplicationId, input.targetApplicationId]
      : input.applicationIds;
}
/** Require exact grants for every mapped application before exposing or changing the asset.
 * Raises: AppError for missing references, unassigned contexts or cross-segment mappings.
 */
async function authorize(
  tx: Prisma.TransactionClient,
  actor: Actor,
  input: schema.AssetInput,
  permission: string,
) {
  const ids = contexts(input);
  if (
    !ids.length &&
    !(
      actor.platformAdmin &&
      actor.permissions.some(
        (p) => p.resource === "applications" && p.permission === permission,
      )
    )
  )
    throw new AppError(
      403,
      "FORBIDDEN",
      "Unmapped assets require global administration.",
    );
  const applications = [];
  for (const id of ids) {
    const app = await tx.application.findUnique({
      where: { id },
      select: { id: true, segmentId: true },
    });
    if (!app)
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Application reference does not exist.",
      );
    if (
      !can(actor, "applications", permission, app.segmentId, id) ||
      !can(actor, "applications", "View", app.segmentId, id)
    )
      throw new AppError(403, "FORBIDDEN", "Asset scope access denied.");
    applications.push(app);
  }
  if (new Set(applications.map((a) => a.segmentId)).size > 1)
    throw new AppError(
      422,
      "CROSS_SCOPE_REFERENCE",
      "Mappings must belong to one segment.",
    );
  return applications;
}
/** Check active assigned users and graph acyclicity under serializable isolation. */
async function relationships(
  tx: Prisma.TransactionClient,
  input: schema.AssetInput,
  applications: { id: string; segmentId: string }[],
  id?: string,
) {
  const userId =
    input.kind === "apis"
      ? input.ownerId
      : input.kind === "contacts"
        ? input.userId
        : null;
  if (userId) {
    for (const app of applications) {
      const user = await tx.user.findFirst({
        where: {
          id: userId,
          status: "Active",
          scopes: {
            some: {
              segmentId: app.segmentId,
              OR: [{ applicationId: null }, { applicationId: app.id }],
            },
          },
        },
        select: { id: true },
      });
      if (!user)
        throw new AppError(
          422,
          "INVALID_OWNER",
          "User must be active and assigned to every application.",
        );
    }
    if (
      !applications.length &&
      !(await tx.user.findFirst({
        where: { id: userId, status: "Active" },
        select: { id: true },
      }))
    )
      throw new AppError(
        422,
        "INVALID_OWNER",
        "User does not exist or is disabled.",
      );
  }
  if (input.kind === "dependencies") {
    const queue = [input.targetApplicationId];
    const seen = new Set<string>();
    while (queue.length) {
      const current = queue.pop()!;
      if (current === input.sourceApplicationId)
        throw new AppError(
          409,
          "DEPENDENCY_CYCLE",
          "Dependency would create a cycle.",
        );
      if (seen.has(current)) continue;
      seen.add(current);
      queue.push(
        ...(
          await tx.applicationDependency.findMany({
            where: { applicationId: current, ...(id ? { NOT: { id } } : {}) },
            select: { dependencyId: true },
          })
        ).map((d) => d.dependencyId),
      );
    }
  }
}
/** Read an authorized snapshot, filter it before total calculation, then page deterministically. */
export async function listAssets(
  actor: Actor,
  rawKind: string,
  input: unknown,
) {
  const kind = schema.kindSchema.parse(rawKind);
  const q = schema.listSchema.parse(input);
  if (
    ((q.status || q.ownerId) && kind !== "apis") ||
    (q.category && kind !== "technologies") ||
    (q.criticality && kind !== "dependencies")
  )
    throw new AppError(
      422,
      "INVALID_FILTER",
      "Filter does not apply to this asset kind.",
    );
  return repo.db.$transaction(
    async (tx) => {
      const global =
        actor.platformAdmin &&
        actor.permissions.some(
          (p) => p.resource === "applications" && p.permission === "View",
        );
      let rows = await repo.inventory(tx, kind, scopeWhere(actor));
      // Unmapped catalog records are visible only to global administrators.
      if (global && (kind === "technologies" || kind === "contacts")) {
        const unmapped =
          kind === "technologies"
            ? await tx.technology.findMany({
                where: { applications: { none: {} } },
                select: repo.technologySelect,
              })
            : await tx.contact.findMany({
                where: { applications: { none: {} } },
                select: repo.contactSelect,
              });
        rows.push(...unmapped);
      }
      const segmentApps = q.segmentId
        ? new Set(
            (
              await tx.application.findMany({
                where: { AND: [scopeWhere(actor), { segmentId: q.segmentId }] },
                select: { id: true },
              })
            ).map((a) => a.id),
          )
        : null;
      rows = rows.filter((row) => {
        const ids = row.applications?.map((a) => a.applicationId) ?? [
          row.applicationId!,
          ...(row.dependencyId ? [row.dependencyId] : []),
        ];
        return (
          (!q.applicationId || ids.includes(q.applicationId)) &&
          (!segmentApps || ids.some((id) => segmentApps.has(id))) &&
          (!q.q ||
            [
              row.name,
              row.code,
              row.email,
              row.framework,
              row.description,
              row.applicationId,
              row.dependencyId,
            ].some(
              (v) =>
                typeof v === "string" &&
                v.toLowerCase().includes(q.q!.toLowerCase()),
            )) &&
          (!q.status || row.status === q.status) &&
          (!q.category || row.category === q.category) &&
          (!q.type || row.type === q.type) &&
          (!q.criticality || row.criticality === q.criticality) &&
          (!q.ownerId || row.ownerId === q.ownerId)
        );
      });
      rows.sort(
        (a, b) =>
          (String(a[q.sort] ?? a.applicationId).localeCompare(
            String(b[q.sort] ?? b.applicationId),
          ) || a.id.localeCompare(b.id)) * (q.direction === "desc" ? -1 : 1),
      );
      return {
        items: rows
          .slice((q.page - 1) * q.pageSize, q.page * q.pageSize)
          .map((row) => dto(kind, row)),
        total: rows.length,
        page: q.page,
        pageSize: q.pageSize,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
/** Read a shareable detail independently of list filters or pagination.
 * Raises: AppError for a missing asset or any hidden mapping; never return partial scope.
 */
export async function getAsset(actor: Actor, rawKind: string, id: string) {
  const kind = schema.kindSchema.parse(rawKind);
  schema.uuid.parse(id);
  return repo.db.$transaction(async (tx) => {
    const row = await repo.find(tx, kind, id);
    if (!row) throw new AppError(404, "NOT_FOUND", "Asset not found.");
    const data = schema.shapes[kind].parse(Object.fromEntries(
      Object.keys(schema.shapes[kind].shape).map((key) => [key, (dto(kind, row) as Record<string, unknown>)[key]]),
    ));
    await authorize(tx, actor, data, "View");
    return dto(kind, row);
  }, { isolationLevel: "RepeatableRead" });
}
/** Create a validated asset with its audit in the same commit. */
export async function createAsset(
  actor: Actor,
  rawKind: string,
  input: unknown,
  requestId: string,
) {
  const kind = schema.kindSchema.parse(rawKind);
  const data = schema.shapes[kind].parse(input);
  return repo.transaction(async (tx) => {
    const apps = await authorize(tx, actor, data, "Create");
    await relationships(tx, data, apps);
    const row = await repo.write(tx, data);
    await audit(tx, "AssetCreated", requestId, actor.userId, row.id);
    return dto(kind, row);
  });
}
/** Merge partial edits against persisted state and validate both old and new scopes. */
export async function patchAsset(
  actor: Actor,
  rawKind: string,
  id: string,
  input: unknown,
  requestId: string,
) {
  const kind = schema.kindSchema.parse(rawKind);
  schema.uuid.parse(id);
  const patch = schema.parsePatch(kind, input);
  return repo.transaction(async (tx) => {
    const old = await repo.find(tx, kind, id);
    if (!old) throw new AppError(404, "NOT_FOUND", "Asset not found.");
    const original = schema.shapes[kind].parse(
      Object.fromEntries(
        Object.keys(schema.shapes[kind].shape).map((k) => [
          k,
          (dto(kind, old) as Record<string, unknown>)[k],
        ]),
      ),
    );
    await authorize(tx, actor, original, "Edit");
    if (old.version !== patch.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Record changed. Reload before editing.",
      );
    const { version, ...changed } = patch;
    const data = schema.shapes[kind].parse({ ...original, ...changed });
    if (data.kind === "contacts") {
      const references = await tx.application.findMany({
        where: { ownershipContacts: { has: id } },
        select: { id: true },
      });
      if (references.some((a) => !data.applicationIds.includes(a.id)))
        throw new AppError(
          409,
          "RELATED_RECORDS",
          "Unlink application contact references before removing mappings.",
        );
    }
    const apps = await authorize(tx, actor, data, "Edit");
    await relationships(tx, data, apps, id);
    if (
      kind === "apis" &&
      original.kind === "apis" &&
      data.kind === "apis" &&
      original.applicationId !== data.applicationId
    ) {
      const used = await tx.application.count({
        where: { apiServiceRefs: { has: id } },
      });
      if (used)
        throw new AppError(
          409,
          "RELATED_RECORDS",
          "Unlink application references before moving the API.",
        );
    }
    const row = await repo.write(tx, data, id, version);
    await audit(tx, "AssetUpdated", requestId, actor.userId, id);
    return dto(kind, row);
  });
}
/** Restrict deletion while mappings or application references remain; retain append-only audit. */
export async function deleteAsset(
  actor: Actor,
  rawKind: string,
  id: string,
  input: unknown,
  requestId: string,
) {
  const kind = schema.kindSchema.parse(rawKind);
  schema.uuid.parse(id);
  const { version } = schema.versionSchema.parse(input);
  return repo.transaction(async (tx) => {
    const row = await repo.find(tx, kind, id);
    if (!row) throw new AppError(404, "NOT_FOUND", "Asset not found.");
    const data = schema.shapes[kind].parse(
      Object.fromEntries(
        Object.keys(schema.shapes[kind].shape).map((k) => [
          k,
          (dto(kind, row) as Record<string, unknown>)[k],
        ]),
      ),
    );
    await authorize(tx, actor, data, "Delete");
    if (row.version !== version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Record changed. Reload before deleting.",
      );
    if (
      row.applications?.length ||
      (kind === "apis" &&
        (await tx.application.count({
          where: { apiServiceRefs: { has: id } },
        }))) ||
      (kind === "contacts" &&
        (await tx.application.count({
          where: { ownershipContacts: { has: id } },
        })))
    )
      throw new AppError(
        409,
        "RELATED_RECORDS",
        "Remove application mappings and references before deleting.",
      );
    await repo.remove(tx, kind, id, version);
    await audit(tx, "AssetDeleted", requestId, actor.userId, id);
  });
}
