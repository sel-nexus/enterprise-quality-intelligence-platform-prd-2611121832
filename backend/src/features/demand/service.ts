import * as capacity from "../capacity/service";
import * as capacitySchema from "../capacity/schema";
/** Enforce demand triage, funding, routing and auditable intake-to-closure policy. */
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import { event } from "../integrations/service";
import * as r from "./repository";
import * as s from "./schema";
export const transitions: Record<string, string[]> = {
  New: ["In Review"],
  "In Review": ["Queued", "On Hold"],
  Queued: ["On Hold"],
  Approved: ["In Progress", "On Hold"],
  "In Progress": ["Delivered", "On Hold"],
  "On Hold": ["In Review"],
  Delivered: ["Closed"],
  Closed: [],
};
/** Require independent mutation and view grants. */
export function authorize(
  a: Actor,
  p: string,
  row: { segmentId: string; applicationId?: string | null },
) {
  if (
    !can(a, "demand", "View", row.segmentId, row.applicationId ?? undefined) ||
    !can(a, "demand", p, row.segmentId, row.applicationId ?? undefined)
  )
    throw new AppError(403, "FORBIDDEN", "Demand permission denied.");
}
/** Reject stale requests before any state or event changes. */
function version(row: { version: number }, expected: number) {
  if (row.version !== expected)
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      "Demand changed. Reload before continuing.",
    );
}
/** Resolve scoped records without revealing hidden IDs. */
async function find(tx: r.Tx, a: Actor, id: string) {
  s.uuid.parse(id);
  const row = await r.find(tx, a, id);
  if (!row) throw new AppError(404, "NOT_FOUND", "Demand not found.");
  return row;
}
/** Validate FK mappings, effort conservation and dates. */
async function validate(
  tx: r.Tx,
  a: Actor,
  row:
    | r.Row
    | (ReturnType<typeof s.intake.parse> & {
        ownerId?: string | null;
        teamId?: string | null;
        committedFte?: string | Prisma.Decimal;
      }),
) {
  authorize(a, "View", row);
  const refs = await r.references(tx, row);
  if (
    !refs.portfolio ||
    refs.portfolio.segmentId !== row.segmentId ||
    (row.applicationId &&
      (!refs.app ||
        refs.app.segmentId !== row.segmentId ||
        refs.app.lifecycleStatus !== "Active")) ||
    (row.teamId &&
      (!refs.team ||
        !refs.team.active ||
        refs.team.portfolioId !== row.portfolioId))
  )
    throw new AppError(
      422,
      "INVALID_MAPPING",
      "Use matching active portfolio, application and squad.",
    );
  if (
    new Date(row.targetGoLiveDate) < new Date(row.requestedDate) ||
    new Prisma.Decimal(row.estimatedFte).lte(0) ||
    new Prisma.Decimal(row.committedFte ?? 0).gt(row.estimatedFte)
  )
    throw new AppError(
      422,
      "INVALID_EFFORT",
      "Dates and positive effort must be consistent.",
    );
  if (row.ownerId) {
    const owner = await r.currentActor(tx, row.ownerId);
    authorize(owner, "Edit", row);
  }
}
/** Persist history, audit and durable notification events in the source transaction. */
async function record(
  tx: r.Tx,
  a: Actor,
  row: r.Row,
  action: string,
  reason: string,
  requestId: string,
  trigger = "Demand Status Change",
) {
  await r.history(tx, row, a.userId, action, reason);
  await audit(tx, "Demand" + action, requestId, a.userId, row.id);
  await event(tx, {
    sourceKey: `demand:${row.id}:${row.version}:${trigger}`,
    trigger,
    resource: "demand",
    segmentId: row.segmentId,
    applicationId: row.applicationId,
    entityId: row.id,
  });
  if (row.riskReasons.length)
    await event(tx, {
      sourceKey: `demand:${row.id}:${row.version}:risk`,
      trigger: "At Risk Initiative Flag",
      resource: "demand",
      segmentId: row.segmentId,
      applicationId: row.applicationId,
      entityId: row.id,
    });
}
/** Return complete versioned detail with available lifecycle actions. */
export function detail(a: Actor, id: string) {
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const row = await find(tx, current, id);
    return {
      ...row,
      allowedTransitions: can(
        current,
        "demand",
        "Edit",
        row.segmentId,
        row.applicationId ?? undefined,
      )
        ? transitions[row.status]
        : [],
      canEdit: can(
        current,
        "demand",
        "Edit",
        row.segmentId,
        row.applicationId ?? undefined,
      ),
      canReview:
        row.requestorId !== current.userId &&
        can(
          current,
          "demand",
          "Approve",
          row.segmentId,
          row.applicationId ?? undefined,
        ) &&
        can(
          current,
          "governance",
          "Approve",
          row.segmentId,
          row.applicationId ?? undefined,
        ),
    };
  }, a);
}
/** Return paginated database records and safe contextual reference choices. */
export async function list(a: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const rows = await r.rows(tx, current, q);
    const choices = await r.choices(tx, current);
    return {
      items: rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
      choices,
      canCreate: choices.portfolios.some(
        (p) =>
          can(current, "demand", "Create", p.segmentId) ||
          choices.applications.some(
            (x) =>
              x.segmentId === p.segmentId &&
              can(current, "demand", "Create", x.segmentId, x.id),
          ),
      ),
    };
  }, a);
}
/** Create new intake only; status and requestor are server owned. */
export async function create(a: Actor, raw: unknown, requestId: string) {
  const input = s.intake.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    authorize(current, "Create", input);
    await validate(tx, current, input);
    const row = await r.create(tx, {
      ...input,
      attachments: input.attachments,
      requestedDate: new Date(input.requestedDate),
      targetGoLiveDate: new Date(input.targetGoLiveDate),
      code: "DEM-" + randomUUID(),
      requestorId: current.userId,
    });
    await record(
      tx,
      current,
      row,
      "Created",
      "New intake",
      requestId,
      "New Demand Intake",
    );
    return find(tx, current, row.id);
  }, a);
}
/** Edit current intake or tracking fields while invalidating review snapshots. */
export async function patch(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const { version: expected, reason, ...input } = s.patch.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const row = await find(tx, current, id);
    authorize(current, "Edit", row);
    version(row, expected);
    if (["Delivered", "Closed"].includes(row.status))
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Delivered records are immutable.",
      );
    if (
      ["Approved", "In Progress"].includes(row.status) &&
      Object.keys(input).some(
        (k) =>
          !["notes", "attachments", "riskReasons", "riskLevel"].includes(k),
      )
    )
      throw new AppError(
        409,
        "REVIEW_REQUIRED",
        "Return to review before changing approved scope or effort.",
      );
    await validate(tx, current, { ...row, ...input } as r.Row);
    const saved = await r.save(tx, row, {
      ...input,
      ...(input.requestedDate
        ? { requestedDate: new Date(input.requestedDate) }
        : {}),
      ...(input.targetGoLiveDate
        ? { targetGoLiveDate: new Date(input.targetGoLiveDate) }
        : {}),
      ...(row.approvalStatus === "Pending"
        ? { approvalStatus: "Not Requested" }
        : {}),
    });
    await record(tx, current, saved, "Edited", reason, requestId);
    return find(tx, current, id);
  }, a);
}
/** Apply the exact transition graph and funded assignment invariants. */
export async function transition(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.transition.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const row = await find(tx, current, id);
    authorize(current, "Edit", row);
    version(row, input.version);
    if (!transitions[row.status]?.includes(input.status))
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Transition is not allowed.",
      );
    const { version: expected, reason, ...change } = input;
    if (
      input.status !== "In Progress" &&
      (input.ownerId ||
        input.teamId ||
        input.committedFte ||
        input.funded !== undefined)
    )
      throw new AppError(
        422,
        "INVALID_ASSIGNMENT",
        "Funding and assignment belong to start work.",
      );
    if (
      input.status === "In Progress" &&
      (!input.ownerId ||
        !input.teamId ||
        !input.funded ||
        !input.committedFte ||
        new Prisma.Decimal(input.committedFte).lte(0) ||
        row.approvalStatus !== "Approved")
    )
      throw new AppError(
        409,
        "FUNDING_REQUIRED",
        "Approved, funded positive FTEs and owner/squad required.",
      );
    await validate(tx, current, { ...row, ...change } as r.Row);
    const saved = await r.save(tx, row, {
      ...change,
      ...(input.status === "In Review"
        ? { approvalStatus: "Not Requested", funded: false, committedFte: 0 }
        : {}),
    });
    await record(tx, current, saved, "Transitioned", reason, requestId);
    return find(tx, current, id);
  }, a);
}
/** Route queued demand to a distinct, currently authorized portfolio reviewer. */
export async function requestApproval(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.approval.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const row = await find(tx, current, id);
    authorize(current, "Edit", row);
    version(row, input.version);
    if (row.status !== "Queued" || row.approvalStatus === "Pending")
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Queue demand before requesting approval.",
      );
    let reviewerId: string | undefined;
    for (const route of await r.routes(tx, row.portfolioId)) {
      if (
        route.reviewer.status !== "Active" ||
        route.reviewerId === row.requestorId ||
        route.reviewerId === current.userId ||
        route.reviewer.role.name !== route.roleName
      )
        continue;
      const reviewer = await r.currentActor(tx, route.reviewerId);
      if (
        can(
          reviewer,
          "demand",
          "Approve",
          row.segmentId,
          row.applicationId ?? undefined,
        ) &&
        can(
          reviewer,
          "governance",
          "Approve",
          row.segmentId,
          row.applicationId ?? undefined,
        )
      ) {
        reviewerId = route.reviewerId;
        break;
      }
    }
    if (!reviewerId)
      throw new AppError(
        403,
        "ROUTING_DENIED",
        "No distinct active reviewer for this portfolio and segment.",
      );
    await r.request(tx, row, reviewerId, input.reason);
    const saved = await r.save(tx, row, { approvalStatus: "Pending" });
    await record(
      tx,
      current,
      saved,
      "ApprovalRequested",
      input.reason,
      requestId,
      "Approval Required (Demand)",
    );
    return find(tx, current, id);
  }, a);
}
/** Accept governance's reviewed snapshot inside the same atomic decision transaction. */
export async function applyApproval(
  tx: r.Tx,
  a: Actor,
  approval: {
    demandId: string | null;
    demandVersion: number | null;
    reviewerId: string;
    requesterId: string;
    status: string;
  },
  reason: string,
  requestId: string,
) {
  if (!approval.demandId) return;
  const row = await find(tx, a, approval.demandId);
  authorize(a, "Approve", row);
  version(row, approval.demandVersion ?? 0);
  if (
    row.requestorId === a.userId ||
    approval.requesterId === a.userId ||
    approval.reviewerId !== a.userId ||
    !["Approved", "Rejected"].includes(approval.status) ||
    row.status !== "Queued" ||
    row.approvalStatus !== "Pending"
  )
    throw new AppError(
      409,
      "INVALID_REVIEW",
      "Demand no longer matches review.",
    );
  const routes = await r.routes(tx, row.portfolioId);
  const route = routes.find((x) => x.reviewerId === a.userId);
  if (!route || route.reviewer.role.name !== route.roleName)
    throw new AppError(
      403,
      "ROUTING_DENIED",
      "Portfolio review authority changed.",
    );
  const saved = await r.save(tx, row, {
    approvalStatus: approval.status,
    status: approval.status === "Approved" ? "Approved" : "In Review",
  });
  await record(tx, a, saved, "Reviewed", reason, requestId);
}
/** Aggregate actual next-90-day FTEs; never invent unavailable capacity inputs. */
export async function summary(a: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const rows = await r.rows(tx, current, {
      ...q,
      from: undefined,
      to: undefined,
    });
    const now = new Date(),
      end = new Date(now.getTime() + 90 * 86400000),
      prior = new Date(now.getTime() - 90 * 86400000);
    const active = rows.filter(
      (x) =>
        !["Delivered", "Closed"].includes(x.status) &&
        x.targetGoLiveDate >= now &&
        x.targetGoLiveDate <= end,
    );
    const sum = (xs: r.Row[], field: "estimatedFte" | "committedFte") =>
      xs.reduce((n, x) => n.plus(x[field]), new Prisma.Decimal(0));
    const total = sum(active, "estimatedFte"),
      previous = sum(
        rows.filter(
          (x) => x.targetGoLiveDate >= prior && x.targetGoLiveDate < now,
        ),
        "estimatedFte",
      );
    const groups: Record<string, string[]> = {
      "Requirements/Discovery": ["New"],
      Scoping: ["In Review"],
      Estimating: ["Queued"],
      "Approved/Funded": ["Approved", "In Progress"],
      "On Hold": ["On Hold"],
    };
    const capacityData = await capacity.summarize(
      tx,
      current,
      capacitySchema.filters.parse({
        ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        ...(q.portfolioId ? { portfolioId: q.portfolioId } : {}),
        from: now.toISOString(),
        to: end.toISOString(),
      }),
    );
    return {
      window: { from: now, to: end },
      totalFte: total.toFixed(2),
      deltaFte: total.minus(previous).toFixed(2),
      committedFte: sum(
        active.filter((x) => x.funded && x.approvalStatus === "Approved"),
        "committedFte",
      ).toFixed(2),
      pipeline: Object.entries(groups).map(([name, status]) => {
        const xs = active.filter((x) => status.includes(x.status)),
          fte = sum(xs, "estimatedFte");
        return {
          name,
          count: xs.length,
          fte: fte.toFixed(2),
          percentage: total.isZero()
            ? null
            : fte.div(total).mul(100).toFixed(2),
        };
      }),
      portfolios: (await r.choices(tx, current)).portfolios
        .map((p) => ({
          id: p.id,
          name: p.name,
          fte: sum(
            active.filter((x) => x.portfolioId === p.id),
            "estimatedFte",
          ).toFixed(2),
        }))
        .sort((a, b) => new Prisma.Decimal(b.fte).cmp(a.fte)),
      atRisk: capacityData.atRisk.flatMap((risk) => {
        const record = active.find((x) => x.id === risk.id);
        return record
          ? [
              {
                ...record,
                riskLevel: risk.riskLevel,
                riskReasons: risk.reasonCodes,
              },
            ]
          : [];
      }),
      recentIntake: (await r.rows(tx, current, q))
        .filter((x) => ["New", "In Review", "Queued"].includes(x.status))
        .slice(0, 10),
      capacity: capacityData,
    };
  }, a);
}
