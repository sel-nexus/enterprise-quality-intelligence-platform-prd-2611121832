/** Enforce own-user updates, refreshed authority, safe links and transactional audit. */
import { ZodError as schemaValidationError } from "zod";
import { Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import { can } from "../identity/service";
import * as repo from "./repository";
import * as reporting from "../reporting/repository";
import * as reportSchema from "../reporting/schema";
import * as schema from "./schema";
/** Resolve current grants and reject revoked, expired, inactive or mismatched sessions. */
async function current(tx: Prisma.TransactionClient, a: Actor): Promise<Actor> {
  const s = await repo.session(tx, a.sessionId);
  if (
    !s ||
    s.userId !== a.userId ||
    s.revokedAt ||
    s.expiresAt <= new Date() ||
    s.user.status !== "Active"
  )
    throw new AppError(401, "SESSION_REQUIRED", "Sign in to continue.");
  const admin = s.user.role.name === "Platform Administrator";
  return {
    ...a,
    platformAdmin: admin,
    permissions: admin ? s.user.role.permissions : [],
    scopes: s.user.scopes.map((v) => ({
      id: v.id,
      segmentId: v.segmentId,
      segmentName: v.segment.name,
      applicationId: v.applicationId,
      applicationName: v.application?.name ?? null,
      role: v.role.name,
      permissions: v.role.permissions.filter(
        (g) =>
          (!["Read Only User", "Auditor"].includes(v.role.name) ||
            ["View", "Export"].includes(g.permission)) &&
          (v.role.name !== "Vendor Partner" ||
            (v.applicationId !== null &&
              ["applications", "demand"].includes(g.resource))),
      ),
    })),
  };
}
/** Check assignment and resource View on both saved writes and every subsequent read. */
async function destination(
  tx: Prisma.TransactionClient,
  a: Actor,
  value: string,
) {
  schema.path.parse(value);
  const url = new URL(value, "https://internal.invalid");
  let linked;
  try { linked = await repo.linkedScopes(tx, url.pathname, url.searchParams); }
  catch { throw new AppError(403, "SCOPE_DENIED", "Destination is outside your current access."); }
  for (const scope of linked) {
    const app = scope.applicationId ? await repo.application(tx, scope.applicationId) : null;
    const segment = scope.segmentId ?? app?.segmentId;
    const explicitApp = url.searchParams.get("applicationId");
    const explicitSegment = url.searchParams.get("segmentId");
    const resource = schema.destinations[url.pathname as keyof typeof schema.destinations];
    if (!segment || (explicitApp && scope.applicationId && explicitApp !== scope.applicationId) || (explicitSegment && explicitSegment !== segment) ||
      (resource && !can(a, resource, "View", segment, scope.applicationId ?? undefined)))
      throw new AppError(403, "SCOPE_DENIED", "Destination is outside your current access.");
  }
  let segmentId = url.searchParams.get("segmentId") ?? linked[0]?.segmentId ?? null;
  const applicationId = url.searchParams.get("applicationId") ?? linked[0]?.applicationId ?? null;
  if (applicationId) {
    const app = await repo.application(tx, applicationId);
    if (!app || (segmentId && segmentId !== app.segmentId))
      throw new AppError(
        403,
        "SCOPE_DENIED",
        "Destination is outside your current access.",
      );
    segmentId = app.segmentId;
  }
  if (
    segmentId &&
    (!(await repo.segment(tx, segmentId)) ||
      (!a.platformAdmin &&
        !a.scopes.some(
          (s) =>
            s.segmentId === segmentId &&
            (applicationId
              ? s.applicationId === null || s.applicationId === applicationId
              : s.applicationId === null),
        )))
  )
    throw new AppError(
      403,
      "SCOPE_DENIED",
      "Destination is outside your current access.",
    );
  const resource =
    schema.destinations[url.pathname as keyof typeof schema.destinations];
  if (resource && url.pathname !== "/overview") {
    const allowed = segmentId
      ? can(a, resource, "View", segmentId, applicationId ?? undefined)
      : a.platformAdmin
        ? a.permissions.some(
            (p) => p.resource === resource && p.permission === "View",
          )
        : a.scopes.some((s) =>
            can(a, resource, "View", s.segmentId, s.applicationId ?? undefined),
          );
    if (!allowed)
      throw new AppError(
        403,
        "DESTINATION_DENIED",
        "Destination is not available to your current role.",
      );
  }
  if (url.pathname === "/reports") {
    const category = reportSchema.category.parse(url.searchParams.get("category") ?? "demand-capacity");
    const filters = Object.fromEntries([...url.searchParams].filter(([k]) => !["category", "format"].includes(k)));
    await reporting.cohort(tx, a, category, reportSchema.filters.parse(filters));
  }
  return { segmentId, applicationId };
}
/** Read a safe own profile without exposing credentials or permitting role edits. */
export function getProfile(a: Actor) {
  return repo.transaction(async (tx) => {
    await current(tx, a);
    const p = await repo.profile(tx, a.userId);
    return { ...p, role: p.role.name };
  });
}
/** Update only name and non-login contact fields with compare-and-swap and audit. */
export function patchProfile(a: Actor, raw: unknown, requestId: string) {
  const { version, ...data } = schema.profilePatch.parse(raw);
  return repo.transaction(async (tx) => {
    await current(tx, a);
    if (!(await repo.patchProfile(tx, a.userId, version, data)).count)
      throw new AppError(
        409,
        "STALE_VERSION",
        "Profile changed. Reload before saving.",
      );
    await audit(tx, "ProfileUpdated", requestId, a.userId, a.userId);
    const p = await repo.profile(tx, a.userId);
    return { ...p, role: p.role.name };
  });
}
/** Remove revoked destinations from returned settings without deleting stored history. */
async function projectPreferences(tx: Prisma.TransactionClient, a: Actor) {
  const row = await repo.preferences(tx, a.userId);
  const settings = { ...schema.defaults, ...(row.settings as object) };
  const visible = async (p: string) => {
    try {
      await destination(tx, a, p);
      return true;
    } catch (e) {
      if ((e instanceof AppError && e.status === 403) || e instanceof schemaValidationError) return false;
      throw e;
    }
  };
  const savedFilters = [];
  for (const v of settings.savedFilters)
    if (await visible(v.path)) savedFilters.push(v);
  const favoriteApplicationIds = [];
  for (const id of settings.favoriteApplicationIds)
    if (await visible("/applications?detail=" + id))
      favoriteApplicationIds.push(id);
  const favoriteSegmentIds = [];
  for (const id of settings.favoriteSegmentIds)
    if (await visible("/applications?segmentId=" + id))
      favoriteSegmentIds.push(id);
  return {
    ...settings,
    defaultLandingPage: (await visible(settings.defaultLandingPage))
      ? settings.defaultLandingPage
      : "/overview",
    savedFilters,
    favoriteApplicationIds,
    favoriteSegmentIds,
    version: row.version,
  };
}
/** Restore current backend preferences with scope-safe saved views. */
export function getPreferences(a: Actor) {
  return repo.transaction(async (tx) =>
    projectPreferences(tx, await current(tx, a)),
  );
}
/** Persist validated personal settings and their audit atomically. */
export function patchPreferences(a: Actor, raw: unknown, requestId: string) {
  const { version, ...changes } = schema.preferencePatch.parse(raw);
  return repo.transaction(async (tx) => {
    const actor = await current(tx, a);
    const row = await repo.preferences(tx, a.userId);
    const settings = {
      ...schema.defaults,
      ...(row.settings as object),
      ...changes,
    };
    await destination(tx, actor, settings.defaultLandingPage);
    for (const v of settings.savedFilters) await destination(tx, actor, v.path);
    for (const id of settings.favoriteApplicationIds)
      await destination(tx, actor, "/applications?detail=" + id);
    for (const id of settings.favoriteSegmentIds)
      await destination(tx, actor, "/applications?segmentId=" + id);
    if (
      !(
        await repo.patchPreferences(
          tx,
          a.userId,
          version,
          settings as Prisma.InputJsonObject,
        )
      ).count
    )
      throw new AppError(
        409,
        "STALE_VERSION",
        "Preferences changed. Reload before saving.",
      );
    await audit(tx, "PreferencesUpdated", requestId, a.userId, a.userId);
    return projectPreferences(tx, actor);
  });
}
/** Revalidate owned bookmark destinations before returning them. */
export function getBookmarks(a: Actor, query: unknown = {}) {
  const {page, pageSize} = schema.bookmarkQuery.parse(query);
  return repo.transaction(async (tx) => {
    const actor = await current(tx, a);
    const items = [];
    let total = 0;
    for (let skip = 0; ; skip += 100) {
      const batch = await repo.bookmarks(tx, a.userId, skip, 100);
      for (const b of batch) {
        try {
          await destination(tx, actor, b.path);
          if (total >= (page - 1) * pageSize && items.length < pageSize)
            items.push({id:b.id, name:b.name, path:b.path, version:b.version});
          total += 1;
        } catch (e) {
          if (!(e instanceof AppError && e.status === 403) && !(e instanceof schemaValidationError)) throw e;
        }
      }
      if (batch.length < 100) break;
    }
    return { items, total, page, pageSize };
  });
}
/** Create an owned scoped bookmark and audit in one transaction. */
export function createBookmark(a: Actor, raw: unknown, requestId: string) {
  const data = schema.bookmarkCreate.parse(raw);
  return repo.transaction(async (tx) => {
    const actor = await current(tx, a);
    const scope = await destination(tx, actor, data.path);
    const b = await repo.createBookmark(
      tx,
      a.userId,
      data.name,
      data.path,
      scope.segmentId,
      scope.applicationId,
    );
    await audit(tx, "BookmarkCreated", requestId, a.userId, b.id);
    return { id: b.id, name: b.name, path: b.path, version: b.version };
  });
}
/** Delete an owned bookmark without revealing another user's record. */
export function deleteBookmark(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  schema.uuid.parse(id);
  const data = schema.version.parse((raw as { version?: unknown })?.version);
  return repo.transaction(async (tx) => {
    await current(tx, a);
    const b = await repo.bookmark(tx, a.userId, id);
    if (!b) throw new AppError(404, "NOT_FOUND", "Bookmark not found.");
    if (!(await repo.deleteBookmark(tx, a.userId, id, data)).count)
      throw new AppError(
        409,
        "STALE_VERSION",
        "Bookmark changed. Reload before deleting.",
      );
    await audit(tx, "BookmarkDeleted", requestId, a.userId, id);
  });
}
