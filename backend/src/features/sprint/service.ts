/** Enforce scoped sprint policy and calculate measured coverage without double counting. */
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as s from "./schema";
import * as r from "./repository";
/** Compile existing repository grants before any count or metric. */
export function scope(actor: Actor): Prisma.ApplicationWhereInput {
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
  if (!OR.length)
    throw new AppError(403, "FORBIDDEN", "Sprint view permission denied.");
  return { OR };
}
/** Require visibility and the exact maintenance grant. */
function authorize(
  actor: Actor,
  permission: string,
  app: { id: string; segmentId: string },
) {
  if (
    !can(actor, "repository", "View", app.segmentId, app.id) ||
    !can(actor, "repository", permission, app.segmentId, app.id)
  )
    throw new AppError(403, "FORBIDDEN", "Sprint permission denied.");
}
/** Build authorized filters without accepting client-controlled scope predicates. */
function where(
  actor: Actor,
  q: z.infer<(typeof s.listSchemas)[s.Kind]>,
): r.Filter {
  return {
    application: {
      AND: [
        scope(actor),
        {
          ...(q.applicationId ? { id: q.applicationId } : {}),
          ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        },
      ],
    },
    ...Object.fromEntries(
      ["portfolio", "project", "squad", "sprint", "pi", "status", "ownerId"]
        .filter((k) => q[k as keyof typeof q] !== undefined)
        .map((k) => [k, q[k as keyof typeof q]]),
    ),
    ...(q.q
      ? {
          OR: [
            { name: { contains: q.q, mode: "insensitive" } },
            { code: { contains: q.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}
/** Project derived segment identity and retain the full traceability inventory. */
function dto<T extends { application: { segmentId: string } }>(row: T) {
  return { ...row, segmentId: row.application.segmentId };
}
/** Return one scoped detail or a non-disclosing missing result. */
export async function detail(actor: Actor, kind: s.Kind, id: string) {
  s.uuid.parse(id);
  const rows = await r.readTransaction((tx) =>
    r.rows(tx, kind, { id, application: scope(actor) }),
  );
  if (!rows[0])
    throw new AppError(
      404,
      "NOT_FOUND",
      "Record not found in accessible scope.",
    );
  return dto(rows[0]);
}
/** Read authorized filtered records and paginate after scope filtering. */
export async function list(actor: Actor, kind: s.Kind, raw: unknown) {
  const q = s.listSchemas[kind].parse(raw);
  return r.readTransaction(async (tx) => {
    const rows = await r.rows(tx, kind, where(actor, q));
    return {
      items: rows
        .slice((q.page - 1) * q.pageSize, q.page * q.pageSize)
        .map(dto),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}
/** Validate active ownership and same-context links before committing. */
async function references(
  tx: Prisma.TransactionClient,
  actor: Actor,
  data:
    | z.infer<typeof s.defectSchema>
    | z.infer<typeof s.storySchema>
    | z.infer<typeof s.requirementSchema>,
  permission: string,
) {
  const app = await r.application(tx, data.applicationId);
  if (!app)
    throw new AppError(422, "INVALID_REFERENCE", "Application does not exist.");
  authorize(actor, permission, app);
  const owner = await r.assignedOwner(tx, data.ownerId, app);
  if (!owner)
    throw new AppError(
      422,
      "INVALID_OWNER",
      "Owner must be active and assigned.",
    );
  const { requirement, story, test } = await r.linkedReferences(tx, data);
  for (const [key, row] of [
    ["requirementId", requirement],
    ["storyId", story],
    ["testId", test],
  ] as const) {
    if (
      key in data &&
      data[key as keyof typeof data] &&
      (!row ||
        row.applicationId !== data.applicationId ||
        row.portfolio !== data.portfolio ||
        row.project !== data.project)
    )
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Links must exist in the same application, portfolio and project.",
      );
  }
  if (
    story &&
    (story.squad !== data.squad ||
      story.sprint !== data.sprint ||
      story.pi !== data.pi ||
      (requirement && story.requirementId !== requirement.id))
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Defect and story scope must agree.",
    );
  if (test && story && test.linkedStoryId !== story.id)
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Test must link to this story.",
    );
}
/** Create or optimistically edit a complete record with a transactional audit. */
export async function write(
  actor: Actor,
  kind: s.Kind,
  raw: unknown,
  requestId: string,
  id?: string,
) {
  if (id) s.uuid.parse(id);
  const schema = s.schemas[kind];
  const parsed = id
    ? schema
        .partial()
        .extend({ version: z.number().int().positive() })
        .strict()
        .parse(raw)
    : schema.parse(raw);
  if (id && Object.keys(parsed).length < 2)
    throw new AppError(422, "VALIDATION_ERROR", "Submit changes.");
  return r.transaction(async (tx) => {
    const old = id
      ? (await r.rows(tx, kind, { id, application: scope(actor) }))[0]
      : null;
    if (id && !old) throw new AppError(404, "NOT_FOUND", "Record not found.");
    if (old) {
      authorize(actor, "Edit", old.application);
      if (old.version !== ("version" in parsed ? parsed.version : undefined))
        throw new AppError(
          409,
          "VERSION_CONFLICT",
          "Record changed. Reload latest.",
        );
    }
    const data = schema.parse({
      ...Object.fromEntries(
        Object.keys(schema.shape).map((k) => [k, old?.[k as keyof typeof old]]),
      ),
      ...Object.fromEntries(
        Object.entries(parsed).filter(([k]) => k !== "version"),
      ),
    });
    if (
      old &&
      ["applicationId", "portfolio", "project", "squad", "sprint", "pi"].some(
        (k) => old[k as keyof typeof old] !== data[k as keyof typeof data],
      )
    )
      throw new AppError(
        409,
        "SCOPE_IMMUTABLE",
        "Create a new scoped record instead.",
      );
    await references(tx, actor, data, old ? "Edit" : "Create");
    const row = await r.saveRecord(tx, kind, data, id, old?.version);
    await audit(
      tx,
      `${kind}${old ? "Edited" : "Created"}`,
      requestId,
      actor.userId,
      row.id,
    );
    return dto(row);
  });
}
/** Calculate a percentage only when its denominator is available. */
function ratio(n: number, d: number) {
  return d ? (100 * n) / d : null;
}
/** Requery persisted story links, six PI cohorts and squad defects in one consistent read. */
export async function quality(
  actor: Actor,
  raw: unknown,
): Promise<s.QualityDto> {
  const q = s.listSchema.parse(raw);
  const w = where(actor, q);
  return r.readTransaction(async (tx) => {
    const stories = await r.storyCohort(tx, w, q.view === "Jira");
    const categories = { automatedOnly: 0, noTests: 0, manual: 0, other: 0 };
    for (const story of stories) {
      if (!story.tests.length) categories.noTests++;
      else if (story.tests.some((t) => t.automationStatus === "Manual"))
        categories.manual++;
      else if (story.tests.every((t) => t.automationStatus === "Automated"))
        categories.automatedOnly++;
      else categories.other++;
    }
    const tests = [
      ...new Map(
        stories.flatMap((story) => story.tests).map((t) => [t.id, t]),
      ).values(),
    ];
    const dispositions = Object.fromEntries(
      ["Automated", "Manual", "NotRequired", "NotFeasible"].map((key) => {
        const count = tests.filter((t) => t.automationStatus === key).length;
        return [key, { count, percentage: ratio(count, tests.length) }];
      }),
    );
    const trendWhere = {
      ...w,
      sprint: undefined,
      pi: undefined,
      status: undefined,
    };
    const cohorts = await r.storyCohort(tx, trendWhere);
    const latest = q.pi ?? Math.max(0, ...cohorts.map((t) => t.pi));
    const trends = latest
      ? Array.from(
          { length: Math.min(6, latest) },
          (_, i) => latest - Math.min(6, latest) + 1 + i,
        ).map((pi) => {
          const rows = cohorts.filter((t) => t.pi === pi);
          const linked = [
            ...new Map(
              rows.flatMap((t) => t.tests).map((t) => [t.id, t]),
            ).values(),
          ];
          const automated = linked.filter(
            (t) => t.automationStatus === "Automated",
          ).length;
          return {
            pi,
            stories: rows.length,
            jiraTickets: rows.filter((t) => t.jiraKey).length,
            testCases: linked.length,
            completedStories: rows.filter((t) =>
              ["Completed", "Closed"].includes(t.status),
            ).length,
            inSprintAutomation: ratio(automated, linked.length),
            automationInSprint: automated,
            automationBacklog: rows.filter((t) => t.automationBacklog).length,
            availability: rows.length
              ? "Measured current persisted cohort"
              : "Unavailable",
            synthetic: rows.some((t) => t.synthetic),
          };
        })
      : [];
    const defects = await r.defectCohort(tx, { ...w, status: undefined });
    const grid = [...new Set(defects.map((d) => d.squad))]
      .sort()
      .map((squad) => {
        const rows = defects.filter((d) => d.squad === squad);
        return {
          squad,
          total: rows.length,
          open: rows.filter((d) => d.status !== "Closed").length,
          closed: rows.filter((d) => d.status === "Closed").length,
          missingAcher: rows.filter((d) => !d.acherId).length,
        };
      });
    const last = trends.at(-1),
      previous = trends.at(-2);
    return s.qualityDtoSchema.parse({
      totalStories: stories.length,
      categories,
      uniqueLinkedTests: tests.length,
      dispositions,
      inSprintAutomationRate: ratio(
        dispositions.Automated.count,
        dispositions.Automated.count + dispositions.Manual.count,
      ),
      trends,
      jiraDelta:
        last &&
        previous &&
        last.availability !== "Unavailable" &&
        previous.availability !== "Unavailable"
          ? last.jiraTickets - previous.jiraTickets
          : null,
      defects: {
        items: grid.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
        total: grid.length,
        page: q.page,
        pageSize: q.pageSize,
        totals: {
          total: defects.length,
          open: defects.filter((d) => d.status !== "Closed").length,
          closed: defects.filter((d) => d.status === "Closed").length,
          missingAcher: defects.filter((d) => !d.acherId).length,
        },
      },
      context:
        "Non-retired unique tests linked to selected stories. Manual takes precedence; other means only exemptions or mixed automated/exempt tests. Automation rate uses Automated / (Automated + Manual). Trends are current persisted PI cohorts, not historical Jira sync snapshots.",
      synthetic: stories.some((t) => t.synthetic),
      measuredAt: new Date().toISOString(),
    });
  });
}
