/** Enforce scoped maintenance, independent review and preserved repository history. */
import { Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as s from "./schema";
import * as r from "./repository";
import { featureEnabled, assertTestPolicy as policy } from "../admin/repository";
/** Require the exact repository grant and visibility in the requested application. */
function authorize(
  actor: Actor,
  permission: string,
  app: { id: string; segmentId: string },
) {
  if (
    !can(actor, "repository", permission, app.segmentId, app.id) ||
    !can(actor, "repository", "View", app.segmentId, app.id)
  )
    throw new AppError(403, "FORBIDDEN", "Repository scope permission denied.");
}
/** Compile visibility before any projection, count or metric. */
function scope(actor: Actor): Prisma.ApplicationWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "repository" && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((a) =>
      can(
        actor,
        "repository",
        "View",
        a.segmentId,
        a.applicationId ?? undefined,
      ),
    )
    .map((a) => ({
      segmentId: a.segmentId,
      ...(a.applicationId ? { id: a.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Validate real application and active assigned ownership references. */
async function references(
  tx: Prisma.TransactionClient,
  actor: Actor,
  data: { applicationId: string; ownerId: string },
  permission: string,
) {
  const app = await tx.application.findUnique({
    where: { id: data.applicationId },
    select: { id: true, segmentId: true },
  });
  if (!app)
    throw new AppError(422, "INVALID_REFERENCE", "Application does not exist.");
  authorize(actor, permission, app);
  const owner = await tx.user.findFirst({
    where: {
      id: data.ownerId,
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
  if (!owner)
    throw new AppError(
      422,
      "INVALID_OWNER",
      "Owner must be active and assigned to the application.",
    );
  const links = data as {
    linkedRequirementId?: string | null;
    linkedStoryId?: string | null;
    portfolio?: string;
    project?: string;
  };
  const requirement = links.linkedRequirementId
    ? await tx.requirement.findUnique({
        where: { id: links.linkedRequirementId },
      })
    : null;
  const story = links.linkedStoryId
    ? await tx.story.findUnique({ where: { id: links.linkedStoryId } })
    : null;
  if (
    (links.linkedRequirementId && !requirement) ||
    (links.linkedStoryId && !story)
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Traceability reference does not exist.",
    );
  for (const row of [requirement, story])
    if (
      row &&
      (row.applicationId !== app.id ||
        row.portfolio !== links.portfolio ||
        row.project !== links.project)
    )
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Traceability must use the same application, portfolio and project.",
      );
  if (story && requirement && story.requirementId !== requirement.id)
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Story belongs to another requirement.",
    );
  const releaseData = data as {
    linkedReleaseId?: string | null;
    linkedReleaseIds?: string[];
  };
  await r.releaseLinks(
    tx,
    app.id,
    releaseData.linkedReleaseIds ??
      (releaseData.linkedReleaseId ? [releaseData.linkedReleaseId] : []),
  );
  return app;
}
/** Expose test context without fabricating execution evidence. */
export function testDto(row: r.TestRow) {
  return {
    ...row,
    segmentId: row.application.segmentId,
    lastExecutionDate:
      row.results[0]?.execution.startTime?.toISOString() ?? null,
    lastExecutionResult: row.results[0]?.status ?? null,
    executionAvailability: row.results.length
      ? "Persisted simulated execution"
      : "Unavailable: no execution history",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
/** Derive suite coverage and approval solely from linked persisted tests. */
export function suiteDto(row: r.SuiteRow) {
  const tests = row.memberships.map((m) => m.test);
  const active = tests.filter((t) => t.status !== "Retired");
  return {
    ...row,
    memberships: undefined,
    releases: undefined,
    linkedReleaseIds: row.releases.map((x) => x.releaseId),
    testIds: tests.map((t) => t.id),
    includedTests: tests.map(testDto),
    segmentId: row.application.segmentId,
    automationCoverage: active.length
      ? (100 *
          active.filter((t) => t.automationStatus === "Automated").length) /
        active.length
      : null,
    approvalStatus:
      active.length && active.every((t) => t.approvalStatus === "Approved")
        ? "Approved"
        : "Pending",
    lastExecutionResult: row.executions[0]?.status ?? null,
    passRate: row.executions.length
      ? (100 * row.executions.filter((x) => x.status === "Passed").length) /
        row.executions.length
      : null,
    failureRate: row.executions.length
      ? (100 * row.executions.filter((x) => x.status === "Failed").length) /
        row.executions.length
      : null,
    averageDuration: row.executions.filter((x) => x.duration != null).length
      ? row.executions.reduce((n, x) => n + (x.duration ?? 0), 0) /
        row.executions.filter((x) => x.duration != null).length
      : null,
    executionHistory: row.executions,
    executionAvailability: row.executions.length
      ? "Persisted simulated execution"
      : "Unavailable: no execution history",
  };
}
/** Read a scoped detail before exposing history or related projections. */
export async function detail(
  actor: Actor,
  kind: "tests" | "suites",
  id: string,
) {
  s.uuid.parse(id);
  if (kind === "tests") {
    const row = await r.db.testCase.findFirst({
      where: { id, application: scope(actor) },
      include: r.context,
    });
    if (!row)
      throw new AppError(
        404,
        "NOT_FOUND",
        "Test not found in accessible scope.",
      );
    return testDto(row);
  }
  const row = await r.db.testSuite.findFirst({
    where: {
      id,
      application: scope(actor),
      memberships: { every: { test: { application: scope(actor) } } },
    },
    include: r.suiteContext,
  });
  if (!row)
    throw new AppError(
      404,
      "NOT_FOUND",
      "Suite not found in accessible scope.",
    );
  return suiteDto(row);
}
/** Read immutable versions only after validating scoped test visibility. */
export async function versions(actor: Actor, id: string) {
  await detail(actor, "tests", id);
  return {
    items: await r.db.testVersion.findMany({
      where: { testId: id },
      orderBy: { version: "desc" },
    }),
  };
}
/** Filter repository inputs before pagination and grounded inventory statistics. */
export async function list(
  actor: Actor,
  kind: "tests" | "suites",
  raw: unknown,
) {
  const q = s.listSchema.parse(raw);
  const app = {
    AND: [
      scope(actor),
      {
        ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        ...(q.applicationId ? { id: q.applicationId } : {}),
      },
    ],
  };
  const common = {
    application: app,
    ...(q.q
      ? {
          OR: [
            { name: { contains: q.q, mode: "insensitive" as const } },
            { code: { contains: q.q, mode: "insensitive" as const } },
          ],
        }
      : {}),
    ...(q.ownerId ? { ownerId: q.ownerId } : {}),
    ...(q.type ? { type: q.type } : {}),
  };
  return r.db.$transaction(
    async (tx) => {
      if (kind === "suites") {
        const where: Prisma.TestSuiteWhereInput = {
          ...common,
          memberships: { every: { test: { application: scope(actor) } } },
        };
        const rows = await tx.testSuite.findMany({
          where,
          include: r.suiteContext,
          orderBy: { [q.sort]: q.direction },
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        });
        return {
          items: rows.map(suiteDto),
          total: await tx.testSuite.count({ where }),
          page: q.page,
          pageSize: q.pageSize,
        };
      }
      const where: Prisma.TestCaseWhereInput = {
        ...common,
        ...(q.status ? { status: q.status } : {}),
        ...(q.automationStatus ? { automationStatus: q.automationStatus } : {}),
        ...(q.testingType ? { testingType: q.testingType } : {}),
        ...(q.portfolio ? { portfolio: q.portfolio } : {}),
        ...(q.project ? { project: q.project } : {}),
        ...(q.startDate || q.endDate
          ? { createdAt: { gte: q.startDate, lte: q.endDate } }
          : {}),
      };
      const rows = await tx.testCase.findMany({
        where,
        include: r.context,
        orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
      });
      const active = rows.filter((t) => t.status === "Active");
      const dispositions = Object.fromEntries(
        ["Automated", "Manual", "NotRequired", "NotFeasible"].map((key) => [
          key,
          {
            count: active.filter((t) => t.automationStatus === key).length,
            percentage: active.length
              ? (100 *
                  active.filter((t) => t.automationStatus === key).length) /
                active.length
              : null,
          },
        ]),
      );
      const eligible = active.filter((t) =>
        ["Manual", "Automated"].includes(t.automationStatus),
      );
      const byApplication = [
        ...new Set(active.map((t) => t.applicationId)),
      ].map((id) => {
        const tests = active.filter((t) => t.applicationId === id);
        return {
          applicationId: id,
          name: tests[0].application.name,
          total: tests.length,
          share: (100 * tests.length) / active.length,
          manualPercentage:
            (100 *
              tests.filter((t) => t.automationStatus === "Manual").length) /
            tests.length,
          testingTypes: Object.fromEntries(
            s.testingTypes.map((type) => [
              type,
              tests.filter((t) => t.testingType === type).length,
            ]),
          ),
        };
      });
      return {
        items: rows
          .slice((q.page - 1) * q.pageSize, q.page * q.pageSize)
          .map(testDto),
        total: rows.length,
        page: q.page,
        pageSize: q.pageSize,
        metrics: {
          active: active.length,
          dispositions,
          testBedAutomation: active.length
            ? (100 *
                active.filter((t) => t.automationStatus === "Automated")
                  .length) /
              active.length
            : null,
          eligibleAutomation: eligible.length
            ? (100 *
                eligible.filter((t) => t.automationStatus === "Automated")
                  .length) /
              eligible.length
            : null,
          byApplication,
          topManualApplications: [...byApplication].sort(
            (a, b) => b.manualPercentage - a.manualPercentage,
          ),
          testingTypes: Object.fromEntries(
            s.testingTypes.map((type) => [
              type,
              active.filter((t) => t.testingType === type).length,
            ]),
          ),
          context:
            "Authorized filtered active tests; dates use creation date. Missing denominators are unavailable.",
        },
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
/** Create a complete test with its first version and audit. */
async function insert(
  tx: Prisma.TransactionClient,
  actor: Actor,
  data: s.TestInput,
  requestId: string,
) {
  await policy(tx,data);
  await references(tx, actor, data, "Create");
  const row = await tx.testCase.create({
    data: { ...data, createdById: actor.userId },
    include: r.context,
  });
  await r.history(tx, row, actor.userId, "Created", "Initial version");
  await audit(tx, "TestCreated", requestId, actor.userId, row.id);
  return testDto(row);
}
/** Validate and commit one new test. */
export async function createTest(
  actor: Actor,
  raw: unknown,
  requestId: string,
) {
  const data = s.testSchema.parse(raw);
  return r.transaction((tx) => insert(tx, actor, data, requestId));
}
/** Validate all rows before one atomic import, rolling back duplicates and invalid references. */
export async function importTests(
  actor: Actor,
  raw: unknown,
  requestId: string,
) {
  const data = s.importSchema.parse(raw);
  return r.transaction(async (tx) => {
    if (!await featureEnabled(tx,"repository-import")) throw new AppError(403,"FEATURE_DISABLED","Repository import is disabled by administration.");
    const items = [];
    for (const item of data.items)
      items.push(await insert(tx, actor, item, requestId));
    return { items };
  });
}
/** Preserve previous snapshots; reset approval after editing and prohibit scope moves. */
export async function patchTest(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const patch = s.testPatch.parse(raw);
  return r.transaction(async (tx) => {
    const old = await tx.testCase.findFirst({
      where: { id, application: scope(actor) },
      include: r.context,
    });
    if (!old) throw new AppError(404, "NOT_FOUND", "Test not found.");
    authorize(actor, "Edit", old.application);
    if (old.version !== patch.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Test changed. Reload before editing.",
      );
    if (old.status === "Retired")
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Retired tests cannot be edited.",
      );
    const { version, ...changes } = patch;
    const data = s.testSchema.parse({
      ...Object.fromEntries(
        Object.keys(s.testSchema.shape).map((k) => [
          k,
          old[k as keyof typeof old],
        ]),
      ),
      ...changes,
    });
    if (data.applicationId !== old.applicationId)
      throw new AppError(
        409,
        "SCOPE_IMMUTABLE",
        "Clone into a new context instead.",
      );
    await policy(tx,data);
    await references(tx, actor, data, "Edit");
    const row = await tx.testCase.update({
      where: { id, version },
      data: {
        ...data,
        version: { increment: 1 },
        approvalStatus: "Pending",
        approvedById: null,
        approvedAt: null,
        approvalReason: null,
      },
      include: r.context,
    });
    await r.history(
      tx,
      row,
      actor.userId,
      "Edited",
      "Content changed; approval reset",
    );
    await audit(tx, "TestEdited", requestId, actor.userId, id);
    return testDto(row);
  });
}
/** Apply independently authorized approval, clone or retirement with optimistic concurrency. */
export async function action(
  actor: Actor,
  id: string,
  operation: "clone" | "approve" | "retire",
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const data =
    operation === "clone"
      ? s.cloneSchema.parse(raw)
      : s.actionSchema.parse(raw);
  return r.transaction(async (tx) => {
    const old = await tx.testCase.findFirst({
      where: { id, application: scope(actor) },
      include: r.context,
    });
    if (!old) throw new AppError(404, "NOT_FOUND", "Test not found.");
    authorize(
      actor,
      operation === "approve"
        ? "Approve"
        : operation === "clone"
          ? "Create"
          : "Edit",
      old.application,
    );
    if (old.version !== data.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Test changed. Reload first.",
      );
    if (operation === "clone") {
      const clone = s.cloneSchema.parse(raw);
      return insert(
        tx,
        actor,
        s.testSchema.parse({
          ...Object.fromEntries(
            Object.keys(s.testSchema.shape).map((k) => [
              k,
              old[k as keyof typeof old],
            ]),
          ),
          code: clone.code,
          name: clone.name,
          status: "Draft",
        }),
        requestId,
      );
    }
    if (
      old.status === "Retired" ||
      (operation === "approve" && old.approvalStatus === "Approved")
    )
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Action is not valid for the current state.",
      );
    if (
      operation === "approve" &&
      (old.createdById === actor.userId ||
        old.ownerId === actor.userId ||
        (
          await tx.testVersion.findFirst({
            where: { testId: id, action: "Edited" },
            orderBy: { version: "desc" },
          })
        )?.actorId === actor.userId)
    )
      throw new AppError(
        403,
        "SELF_APPROVAL",
        "Creator, owner or latest editor cannot approve their own test.",
      );
    const row = await tx.testCase.update({
      where: { id, version: data.version },
      data: {
        version: { increment: 1 },
        ...(operation === "retire"
          ? { status: "Retired" }
          : {
              approvalStatus: "Approved",
              approvedById: actor.userId,
              approvedAt: new Date(),
              approvalReason: data.reason,
            }),
      },
      include: r.context,
    });
    await r.history(tx, row, actor.userId, operation, data.reason);
    await audit(
      tx,
      operation === "approve" ? "TestApproved" : "TestRetired",
      requestId,
      actor.userId,
      id,
    );
    return testDto(row);
  });
}
/** Validate same-application suite membership and persist mapping with audit. */
export async function writeSuite(
  actor: Actor,
  raw: unknown,
  requestId: string,
  id?: string,
) {
  if (id) s.uuid.parse(id);
  const patch = id ? s.suitePatch.parse(raw) : null;
  return r.transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
    const old = id
      ? await tx.testSuite.findFirst({
          where: { id, application: scope(actor) },
          include: r.suiteContext,
        })
      : null;
    if (id && !old) throw new AppError(404, "NOT_FOUND", "Suite not found.");
    if (old) authorize(actor, "Edit", old.application);
    if (old && patch && old.version !== patch.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Suite changed. Reload first.",
      );
    const data = s.suiteSchema.parse(
      old
        ? {
            ...Object.fromEntries(
              Object.keys(s.suiteSchema.shape).map((k) => [
                k,
                k === "testIds"
                  ? old.memberships.map((m) => m.testId)
                  : old[k as keyof typeof old],
              ]),
            ),
            ...Object.fromEntries(
              Object.entries(patch!).filter(([k]) => k !== "version"),
            ),
          }
        : raw,
    );
    if (old && old.applicationId !== data.applicationId)
      throw new AppError(
        409,
        "SCOPE_IMMUTABLE",
        "Suite application cannot change.",
      );
    await policy(tx,data);
    await references(tx, actor, data, id ? "Edit" : "Create");
    for (const testId of data.testIds) {
      const test = await tx.testCase.findFirst({
        where: {
          id: testId,
          applicationId: data.applicationId,
          status: { not: "Retired" },
          application: scope(actor),
        },
      });
      if (!test)
        throw new AppError(
          422,
          "INVALID_MEMBERSHIP",
          "Included tests must be accessible, non-retired and belong to this application.",
        );
    }
    const { testIds, ...fields } = data;
    if (old) await tx.suiteMembership.deleteMany({ where: { suiteId: id } });
    const row = old
      ? await tx.testSuite.update({
          where: { id, version: patch!.version },
          data: {
            ...fields,
            version: { increment: 1 },
            memberships: { create: testIds.map((testId) => ({ testId })) },
          },
          include: r.suiteContext,
        })
      : await tx.testSuite.create({
          data: {
            ...fields,
            memberships: { create: testIds.map((testId) => ({ testId })) },
            mappings: { create: { applicationId: data.applicationId } },
          },
          include: r.suiteContext,
        });
    await audit(
      tx,
      id ? "SuiteEdited" : "SuiteCreated",
      requestId,
      actor.userId,
      row.id,
    );
    return suiteDto(row);
  });
}
