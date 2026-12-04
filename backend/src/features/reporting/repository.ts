/** Project finite source DTOs, scope before aggregation and retain durable export history. */
import { Prisma, ReportExport } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import {
  currentActor,
  sessionActor,
  transaction,
} from "../governance/repository";
import { transaction as snapshotTransaction } from "../intelligence/repository";
import { Category, Cohort, Filters } from "./schema";
export { db, currentActor, sessionActor, transaction };
export type Tx = Prisma.TransactionClient;
/** Read a consistent provider snapshot without the global mapping mutation lock.
 * Notes: Retain the exclusive session fence used by nested metric providers,
 * serializing revocation and checking wall-clock expiry again before commit.
 * Only fully aborted database conflicts retry, with the provider's four-attempt bound.
 */
export function readTransaction<T>(work: (tx: Tx, actor: Actor) => Promise<T>, actor: Actor) {
  return snapshotTransaction(async (tx) => {
    const current = await sessionActor(tx, actor);
    const result = await work(tx, current);
    await sessionActor(tx, actor);
    return result;
  });
}
export const resources: Record<Category, string[]> = {
  executive: [
    "intelligence",
    "applications",
    "execution",
    "repository",
    "releases",
    "production",
    "governance",
    "capacity",
    "demand",
  ],
  segment: ["applications"],
  application: ["applications"],
  release: ["releases"],
  "test-repository": ["repository"],
  execution: ["execution"],
  automation: ["repository"],
  defect: ["repository"],
  governance: [
    "governance",
    "intelligence",
    "execution",
    "repository",
    "releases",
  ],
  "post-deployment": ["production"],
  adoption: ["intelligence"],
  "ai-impact": ["agents", "intelligence"],
  "demand-capacity": ["demand", "capacity", "intelligence"],
};
/** Require reporting and independent source grants at an exact scope. */
export function allowed(
  a: Actor,
  c: Category,
  s: string,
  app: string | null,
  exporting = false,
) {
  return (
    can(a, "reporting", "View", s, app ?? undefined) &&
    (!exporting || can(a, "reporting", "Export", s, app ?? undefined)) &&
    resources[c].every((r) => can(a, r, "View", s, app ?? undefined))
  );
}
/** Resolve a bounded cohort and reject explicitly requested foreign scopes. */
export async function cohort(
  tx: Tx,
  a: Actor,
  c: Category,
  q: Filters,
  exporting = false,
): Promise<Cohort> {
  if (
    q.segmentId &&
    !a.platformAdmin &&
    !a.scopes.some(
      (s) =>
        s.segmentId === q.segmentId &&
        allowed(a, c, s.segmentId, s.applicationId, exporting),
    )
  )
    throw new AppError(403, "FORBIDDEN", "Scope is not authorized.");
  const apps = await tx.application.findMany({
    where: {
      ...(q.segmentId ? { segmentId: q.segmentId } : {}),
      ...(q.applicationId ? { id: q.applicationId } : {}),
      ...(!a.platformAdmin
        ? {
            OR: a.scopes
              .filter((s) =>
                allowed(a, c, s.segmentId, s.applicationId, exporting),
              )
              .map((s) => ({
                segmentId: s.segmentId,
                ...(s.applicationId ? { id: s.applicationId } : {}),
              })),
          }
        : {}),
    },
    select: { id: true, segmentId: true, version: true },
    take: 1001,
  });
  if (apps.length > 1000)
    throw new AppError(
      422,
      "COHORT_LIMIT",
      "Narrow the scope to at most 1000 applications.",
    );
  if (q.applicationId && !apps.length)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Application is not authorized or unavailable.",
    );
  const result: Cohort = apps
    .filter((x) => allowed(a, c, x.segmentId, x.id, exporting))
    .map((x) => ({
      segmentId: x.segmentId,
      applicationId: x.id,
      version: x.version,
    }));
  if (q.applicationId && !result.length)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Export or source authority is required.",
    );
  if (!q.applicationId) {
    const segs = await tx.segment.findMany({
      where: q.segmentId ? { id: q.segmentId } : {},
      select: { id: true, version: true },
    });
    for (const s of segs)
      if (allowed(a, c, s.id, null, exporting))
        result.push({
          segmentId: s.id,
          applicationId: null,
          version: s.version,
        });
  }
  if (
    !result.length &&
    !a.scopes.some((s) =>
      allowed(a, c, s.segmentId, s.applicationId, exporting),
    )
  )
    throw new AppError(
      403,
      "FORBIDDEN",
      "Reporting and source View grants are required.",
    );
  return result;
}
/** Revalidate every saved scope and mapping version rather than silently shrinking a file. */
export async function revalidate(tx: Tx, a: Actor, c: Category, co: Cohort) {
  for (const x of co) {
    if (!allowed(a, c, x.segmentId, x.applicationId, true))
      throw new AppError(403, "GRANT_REVOKED", "Export authority changed.");
    const row = x.applicationId
      ? await tx.application.findUnique({
          where: { id: x.applicationId },
          select: { version: true, segmentId: true },
        })
      : await tx.segment.findUnique({
          where: { id: x.segmentId },
          select: { version: true },
        });
    if (
      !row ||
      row.version !== x.version ||
      ("segmentId" in row && row.segmentId !== x.segmentId)
    )
      throw new AppError(
        409,
        "SOURCE_CHANGED",
        "Source scope changed; request a new export.",
      );
  }
}
/** Require original usage resource View for every resource included in the requested window. */
export async function usageGrants(tx: Tx, a: Actor, co: Cohort, q: Filters) {
  const events = await tx.usageEvent.groupBy({
    by: ["applicationId", "resource"],
    where: {
      applicationId: {
        in: co.flatMap((x) => (x.applicationId ? [x.applicationId] : [])),
      },
      ...(q.from || q.to
        ? {
            occurredAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lt: new Date(q.to) } : {}),
            },
          }
        : {}),
    },
  });
  for (const e of events) {
    const scope = co.find((x) => x.applicationId === e.applicationId);
    if (
      !scope ||
      !can(
        a,
        e.resource,
        "View",
        scope.segmentId,
        scope.applicationId ?? undefined,
      )
    )
      throw new AppError(
        403,
        "SOURCE_GRANT_REVOKED",
        "Original usage resource authority is required.",
      );
  }
}
/** Reject source selections and filters not consumed by the selected category. */
export function validateFilters(c: Category, q: Filters) {
  const kinds =
    c === "test-repository"
      ? ["tests", "suites"]
      : c === "demand-capacity"
        ? ["demand", "capacity"]
        : [];
  if (q.inventoryKind && !kinds.includes(q.inventoryKind))
    throw new AppError(
      422,
      "UNSUPPORTED_FILTER",
      "Inventory kind is not supported for this category.",
    );
  if (
    q.q &&
    ![
      "application",
      "segment",
      "test-repository",
      "automation",
      "execution",
      "demand-capacity",
    ].includes(c)
  )
    throw new AppError(
      422,
      "UNSUPPORTED_FILTER",
      "Search is not supported for this category.",
    );
  if (q.q && c === "demand-capacity" && q.inventoryKind !== "demand")
    throw new AppError(
      422,
      "UNSUPPORTED_FILTER",
      "Search requires demand inventory selection.",
    );
  if (
    q.status &&
    (![
      "test-repository",
      "automation",
      "execution",
      "defect",
      "governance",
      "post-deployment",
      "demand-capacity",
    ].includes(c) ||
      q.inventoryKind === "suites" ||
      q.inventoryKind === "capacity" ||
      (c === "demand-capacity" && !q.inventoryKind))
  )
    throw new AppError(
      422,
      "UNSUPPORTED_FILTER",
      "Status is not supported for this source selection.",
    );
  if (
    q.automationStatus &&
    (!["test-repository", "automation"].includes(c) ||
      q.inventoryKind === "suites")
  )
    throw new AppError(
      422,
      "UNSUPPORTED_FILTER",
      "Automation status requires test inventory.",
    );
  if (q.inventoryKind === "suites" && (q.from || q.to))
    throw new AppError(
      422,
      "UNSUPPORTED_FILTER",
      "Suite inventory does not support date filtering.",
    );
}
/** Read allowlisted fields only, with real source-time filtering and a hard output bound. */
export async function source(
  tx: Tx,
  c: Category,
  co: Cohort,
  q: Filters,
  actor?: Actor,
) {
  validateFilters(c, q);
  const ids = co.flatMap((x) => (x.applicationId ? [x.applicationId] : []));
  const segments = co.filter((x) => !x.applicationId).map((x) => x.segmentId);
  const date = {
    ...(q.from ? { gte: new Date(q.from) } : {}),
    ...(q.to ? { lt: new Date(q.to) } : {}),
  };
  const timed = !!q.from || !!q.to;
  const app = { applicationId: { in: ids } };
  const scoped = {
    OR: [app, { applicationId: null, segmentId: { in: segments } }],
  };
  const opt = { take: 5001, orderBy: { id: "asc" as const } };
  let rows: Record<string, unknown>[];
  switch (c) {
    case "application":
    case "segment":
      rows = await tx.application.findMany({
        ...opt,
        where: {
          id: { in: ids },
          ...(timed ? { updatedAt: date } : {}),
          ...(q.q
            ? {
                OR: [
                  { name: { contains: q.q, mode: "insensitive" } },
                  { code: { contains: q.q, mode: "insensitive" } },
                  {
                    businessOwner: {
                      name: { contains: q.q, mode: "insensitive" },
                    },
                  },
                  { technologyStack: { has: q.q } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          code: true,
          segmentId: true,
          lifecycleStage: true,
          criticality: true,
          qualityScore: true,
          version: true,
          updatedAt: true,
        },
      });
      break;
    case "release":
      rows = await tx.release.findMany({
        ...opt,
        where: { ...app, ...(timed ? { releaseDate: date } : {}) },
        select: {
          id: true,
          code: true,
          applicationId: true,
          releaseDate: true,
          recommendation: true,
          riskRating: true,
          qualityGateStatus: true,
          version: true,
        },
      });
      break;
    case "test-repository":
    case "automation":
      if (q.inventoryKind === "suites") {
        rows = await tx.testSuite.findMany({
          ...opt,
          where: {
            ...app,
            memberships: { every: { test: { applicationId: { in: ids } } } },
            ...(q.q
              ? {
                  OR: [
                    { name: { contains: q.q, mode: "insensitive" } },
                    { code: { contains: q.q, mode: "insensitive" } },
                  ],
                }
              : {}),
          },
          select: {
            id: true,
            code: true,
            applicationId: true,
            type: true,
            version: true,
          },
        });
        break;
      }
      rows = await tx.testCase.findMany({
        ...opt,
        where: {
          ...app,
          ...(timed ? { updatedAt: date } : {}),
          ...(q.q
            ? {
                OR: [
                  { name: { contains: q.q, mode: "insensitive" } },
                  { code: { contains: q.q, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          code: true,
          applicationId: true,
          status: true,
          automationStatus: true,
          framework: true,
          approvalStatus: true,
          version: true,
          updatedAt: true,
        },
      });
      break;
    case "execution":
      rows = await tx.execution.findMany({
        ...opt,
        where: {
          ...app,
          ...(timed ? { createdAt: date } : {}),
          ...(q.status ? { status: q.status } : {}),
          ...(q.q
            ? {
                OR: [
                  { code: { contains: q.q, mode: "insensitive" } },
                  { suite: { name: { contains: q.q, mode: "insensitive" } } },
                  { buildNumber: { contains: q.q, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          code: true,
          applicationId: true,
          status: true,
          duration: true,
          simulated: true,
          createdAt: true,
          version: true,
        },
      });
      break;
    case "defect":
      rows = await tx.defect.findMany({
        ...opt,
        where: { ...app, ...(timed ? { createdAt: date } : {}) },
        select: {
          id: true,
          code: true,
          applicationId: true,
          severity: true,
          status: true,
          synthetic: true,
          version: true,
        },
      });
      break;
    case "governance":
      rows = await tx.procedure.findMany({
        ...opt,
        where: { ...scoped, ...(timed ? { updatedAt: date } : {}) },
        select: {
          id: true,
          code: true,
          segmentId: true,
          applicationId: true,
          status: true,
          configVersion: true,
          updatedAt: true,
        },
      });
      break;
    case "post-deployment":
      rows = await tx.deployment.findMany({
        ...opt,
        where: { ...app, ...(timed ? { deployedAt: date } : {}) },
        select: {
          id: true,
          code: true,
          applicationId: true,
          status: true,
          productionHealth: true,
          validationStatus: true,
          monitoringSimulated: true,
          deployedAt: true,
          version: true,
        },
      });
      break;
    case "ai-impact":
      rows = await tx.agentRun.findMany({
        ...opt,
        where: { ...app, ...(timed ? { createdAt: date } : {}) },
        select: {
          id: true,
          applicationId: true,
          capability: true,
          status: true,
          simulated: true,
          confidence: true,
          policyCompliant: true,
          createdAt: true,
          agentVersion: true,
        },
      });
      break;
    case "adoption":
      if (!actor)
        throw new AppError(403, "FORBIDDEN", "Usage authority required.");
      await usageGrants(tx, actor, co, q);
      rows = await tx.usageEvent
        .groupBy({
          by: ["applicationId", "resource"],
          where: { ...app, ...(timed ? { occurredAt: date } : {}) },
          _count: { id: true },
        })
        .then((xs) =>
          xs.map((x) => ({
            applicationId: x.applicationId,
            resource: x.resource,
            eventCount: x._count.id,
          })),
        );
      break;
    case "executive":
      rows = await tx.metricObservation.findMany({
        ...opt,
        where: { ...app, ...(timed ? { observedAt: date } : {}) },
        select: {
          id: true,
          applicationId: true,
          definitionId: true,
          configVersion: true,
          numerator: true,
          denominator: true,
          unit: true,
          source: true,
          synthetic: true,
          observedAt: true,
        },
      });
      break;
    case "demand-capacity": {
      const demand =
        q.inventoryKind === "capacity"
          ? []
          : await tx.demand.findMany({
              ...opt,
              where: {
                AND: [scoped],
                ...(timed
                  ? q.inventoryKind === "demand"
                    ? {
                        requestedDate: {
                          ...(q.from ? { gte: new Date(q.from) } : {}),
                          ...(q.to ? { lte: new Date(q.to) } : {}),
                        },
                      }
                    : { targetGoLiveDate: date }
                  : {}),
                ...(q.status ? { status: q.status } : {}),
                ...(q.q
                  ? {
                      OR: [
                        { code: { contains: q.q, mode: "insensitive" } },
                        {
                          initiativeName: {
                            contains: q.q,
                            mode: "insensitive",
                          },
                        },
                        {
                          application: {
                            name: { contains: q.q, mode: "insensitive" },
                          },
                        },
                      ],
                    }
                  : {}),
              },
              select: {
                id: true,
                code: true,
                segmentId: true,
                applicationId: true,
                status: true,
                riskLevel: true,
                estimatedFte: true,
                committedFte: true,
                targetGoLiveDate: true,
                version: true,
              },
            });
      const capacity =
        q.inventoryKind === "demand"
          ? []
          : await tx.capacitySnapshot.findMany({
              ...opt,
              where: {
                ...scoped,
                ...(q.from ? { periodEnd: { gt: new Date(q.from) } } : {}),
                ...(q.to ? { periodStart: { lt: new Date(q.to) } } : {}),
              },
              select: {
                id: true,
                segmentId: true,
                applicationId: true,
                skill: true,
                availableFte: true,
                committedFte: true,
                periodStart: true,
                periodEnd: true,
                source: true,
                simulated: true,
                providerCohort: true,
                providerObservedAt: true,
                providerVersion: true,
              },
            });
      rows = [
        ...demand.map((x) => ({ kind: "Demand", ...x })),
        ...capacity
          .filter(
            (x) =>
              !x.providerCohort ||
              !capacity.some(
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
          )
          .map((x) => ({ kind: "Capacity", ...x })),
      ];
      break;
    }
  }
  if (rows.length > 5000)
    throw new AppError(
      422,
      "REPORT_LIMIT",
      "Narrow filters; report exceeds 5000 rows.",
    );
  if (q.status) rows = rows.filter((x) => x.status === q.status);
  if (q.automationStatus)
    rows = rows.filter((x) => x.automationStatus === q.automationStatus);
  return rows;
}
/** Append immutable transition evidence and scoped audit in the same transaction. */
export async function history(tx: Tx, row: ReportExport, action: string) {
  await tx.reportExportHistory.create({
    data: {
      exportId: row.id,
      version: row.version,
      action,
      checksum: row.checksum,
    },
  });
  await tx.auditEvent.create({
    data: {
      action,
      requestId: row.id,
      actorId: row.ownerId,
      entityId: row.id,
      category: "Data",
    },
  });
}
