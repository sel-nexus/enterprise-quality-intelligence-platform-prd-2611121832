/** Calculate decimal capacity conservation and persist isolated what-if evaluations. */
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import { event } from "../integrations/service";
import * as r from "./repository";
import * as s from "./schema";
const D = Prisma.Decimal;
/** Require view and action in the precise record scope. */
export function authorize(
  a: Actor,
  p: string,
  row: { segmentId: string; applicationId: string | null },
) {
  if (
    !can(
      a,
      "capacity",
      "View",
      row.segmentId,
      row.applicationId ?? undefined,
    ) ||
    !can(a, "capacity", p, row.segmentId, row.applicationId ?? undefined)
  )
    throw new AppError(403, "FORBIDDEN", "Capacity permission denied.");
}
/** Integrate FTE rates over a window, rather than summing sequential periods. */
export function weighted(
  rows: {
    availableFte: Prisma.Decimal;
    committedFte: Prisma.Decimal;
    periodStart: Date;
    periodEnd: Date;
  }[],
  from: Date,
  to: Date,
) {
  if (+from >= +to)
    throw new AppError(
      422,
      "INVALID_PERIOD",
      "Use an ordered capacity window.",
    );
  const groups = new Map<string, typeof rows>();
  for (const [i, row] of rows.entries()) {
    const x = row as typeof row & {
      providerCohort?: string | null;
      source?: string;
      segmentId?: string;
      applicationId?: string | null;
      skill?: string;
    };
    const key = x.providerCohort
      ? `${x.providerCohort}:${x.skill}`
      : `independent:${i}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  let available = new D(0),
    committed = new D(0);
  for (const group of groups.values()) {
    const boundaries = [
      ...new Set([
        +from,
        +to,
        ...group.flatMap((x) => [
          Math.max(+from, Math.min(+to, +x.periodStart)),
          Math.max(+from, Math.min(+to, +x.periodEnd)),
        ]),
      ]),
    ].sort((a, b) => a - b);
    for (let i = 0; i < boundaries.length - 1; i++) {
      const lo = boundaries[i],
        hi = boundaries[i + 1];
      const candidates = group.filter(
        (x) => +x.periodStart < hi && +x.periodEnd > lo,
      );
      candidates.sort((a, b) => {
        const left = a as typeof a & {
          providerObservedAt?: Date;
          providerVersion?: number;
          sourceKey?: string;
        };
        const right = b as typeof b & {
          providerObservedAt?: Date;
          providerVersion?: number;
          sourceKey?: string;
        };
        return (
          +(right.providerObservedAt ?? new Date(0)) -
            +(left.providerObservedAt ?? new Date(0)) ||
          (right.providerVersion ?? 1) - (left.providerVersion ?? 1) ||
          (right.sourceKey ?? "").localeCompare(left.sourceKey ?? "")
        );
      });
      if (!candidates.length) continue;
      const x = candidates[0],
        weight = new D(hi - lo).div(+to - +from);
      available = available.plus(x.availableFte.mul(weight));
      committed = committed.plus(x.committedFte.mul(weight));
    }
  }
  return { available, committed };
}
/** Preserve conservation and unavailable denominators. */
export function metrics(
  available: Prisma.Decimal,
  committed: Prisma.Decimal,
  demand: Prisma.Decimal,
) {
  return {
    availableFte: available.toFixed(2),
    committedFte: committed.toFixed(2),
    uncommittedFte: D.max(0, available.minus(committed)).toFixed(2),
    overCapacityFte: D.max(0, committed.minus(available)).toFixed(2),
    shortageFte: D.max(0, demand.minus(available)).toFixed(2),
    utilization: available.isZero()
      ? null
      : committed.div(available).mul(100).toFixed(2),
  };
}
/** Persist source audit and outbox atomically. */
async function record(
  tx: r.Tx,
  a: Actor,
  id: string,
  segmentId: string,
  applicationId: string | null,
  requestId: string,
) {
  await audit(tx, "CapacityCreated", requestId, a.userId, id);
  await event(tx, {
    sourceKey: "capacity:" + id,
    trigger: "Capacity Alert",
    resource: "capacity",
    segmentId,
    applicationId,
    entityId: id,
  });
}
/** Reject invalid FK mappings and assignment conservation before insertion. */
export async function create(a: Actor, raw: unknown, requestId: string) {
  const x = s.snapshot.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    authorize(current, "Create", x);
    const p = await tx.demandPortfolio.findUnique({
        where: { id: x.portfolioId },
      }),
      team = await tx.demandTeam.findUnique({ where: { id: x.squadId } }),
      app = x.applicationId
        ? await tx.application.findUnique({ where: { id: x.applicationId } })
        : null;
    if (
      !p ||
      p.segmentId !== x.segmentId ||
      !team ||
      !team.active ||
      team.portfolioId !== p.id ||
      (x.applicationId && (!app || app.segmentId !== x.segmentId))
    )
      throw new AppError(
        422,
        "INVALID_MAPPING",
        "Use matching portfolio, squad and application.",
      );
    let assigned = new D(0);
    const seen = new Set<string>();
    for (const assignment of x.assignments) {
      const d = await tx.demand.findUnique({
        where: { id: assignment.demandId },
      });
      if (
        !d ||
        seen.has(d.id) ||
        d.portfolioId !== x.portfolioId ||
        d.applicationId !== x.applicationId ||
        !can(
          current,
          "demand",
          "View",
          d.segmentId,
          d.applicationId ?? undefined,
        ) ||
        new D(assignment.fte).lte(0) ||
        new D(assignment.fte).gt(d.committedFte)
      )
        throw new AppError(
          422,
          "INVALID_ASSIGNMENT",
          "Assignment must match authorized committed demand.",
        );
      seen.add(d.id);
      assigned = assigned.plus(assignment.fte);
    }
    if (x.assignments.length && !assigned.eq(x.committedFte))
      throw new AppError(
        422,
        "CONSERVATION",
        "Assignment total must equal committed FTE.",
      );
    const overlap = await tx.capacitySnapshot.findFirst({
      where: {
        portfolioId: x.portfolioId,
        squadId: x.squadId,
        applicationId: x.applicationId,
        skill: x.skill,
        source: "Manual",
        periodStart: { lt: new Date(x.periodEnd) },
        periodEnd: { gt: new Date(x.periodStart) },
      },
    });
    if (overlap)
      throw new AppError(409, "OVERLAP", "Capacity periods overlap.");
    const { assignments, ...fields } = x;
    const row = await r.create(tx, {
      ...fields,
      periodStart: new Date(x.periodStart),
      periodEnd: new Date(x.periodEnd),
      sourceKey: randomUUID(),
      assignments: { create: assignments },
    });
    await record(
      tx,
      current,
      row.id,
      row.segmentId,
      row.applicationId,
      requestId,
    );
    return row;
  }, a);
}
/** Return scoped actual snapshot inventory with reference choices. */
export async function list(a: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a),
      rows = await r.snapshots(tx, current, q);
    const demandRows = await r.demands(tx, current, q);
    const visibleDemandIds = new Set(demandRows.map((d) => d.id));
    return {
      items: rows
        .map((x) => ({
          ...x,
          assignments: x.assignments.filter((y) =>
            visibleDemandIds.has(y.demandId),
          ),
        }))
        .slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
      choices: await r.choices(tx, current),
      segments: (
        await tx.segment.findMany({ select: { id: true, name: true } })
      ).filter((x) => can(current, "capacity", "View", x.id)),
      applications: (
        await tx.application.findMany({
          select: { id: true, name: true, segmentId: true },
        })
      ).filter((x) => can(current, "capacity", "View", x.segmentId, x.id)),
      demands: demandRows.map((x) => ({
        id: x.id,
        name: x.initiativeName,
        portfolioId: x.portfolioId,
        applicationId: x.applicationId,
        committedFte: x.committedFte,
      })),
      skills: [...new Set(rows.map((x) => x.skill))],
      actions: {
        create: current.permissions.some(
          (x) => x.resource === "capacity" && x.permission === "Create",
        ),
        edit: current.permissions.some(
          (x) => x.resource === "capacity" && x.permission === "Edit",
        ),
      },
    };
  }, a);
}
/** Derive actual next90 gaps and labeled advisory recommendations from persisted inputs. */
export async function summarize(
  tx: r.Tx,
  a: Actor,
  q: ReturnType<typeof s.filters.parse>,
) {
  const from = q.from ? new Date(q.from) : new Date(),
    to = q.to ? new Date(q.to) : new Date(+from + 90 * 86400000);
  const rows = await r.snapshots(tx, a, q),
    demands = (await r.demands(tx, a, q)).filter(
      (x) => x.targetGoLiveDate >= from && x.targetGoLiveDate < to,
    );
  return calculateSummary(rows, demands, from, to);
}
/** Recalculate all gaps from the same scoped frozen inputs, without writing actuals. */
export function calculateSummary(
  rows: Awaited<ReturnType<typeof r.snapshots>>,
  demands: Awaited<ReturnType<typeof r.demands>>,
  from: Date,
  to: Date,
) {
  const rates = weighted(rows, from, to);
  const total = demands.reduce((n, x) => n.plus(x.estimatedFte), new D(0));
  const skills = [...new Set(demands.flatMap((x) => x.skillRequirements))].map(
    (skill) => {
      const requested = demands.reduce(
        (n, x) =>
          x.skillRequirements.includes(skill)
            ? n.plus(x.estimatedFte.div(x.skillRequirements.length))
            : n,
        new D(0),
      );
      const available = weighted(
        rows.filter((x) => x.skill === skill),
        from,
        to,
      ).available;
      const fulfilled = [...new Set(demands.map((x) => x.portfolioId))].reduce(
        (n, id) => {
          const requestedHere = demands
            .filter(
              (x) =>
                x.portfolioId === id && x.skillRequirements.includes(skill),
            )
            .reduce(
              (n, x) => n.plus(x.estimatedFte.div(x.skillRequirements.length)),
              new D(0),
            );
          return n.plus(
            D.min(
              requestedHere,
              weighted(
                rows.filter((x) => x.portfolioId === id && x.skill === skill),
                from,
                to,
              ).available,
            ),
          );
        },
        new D(0),
      );
      return {
        skill,
        requestedFte: requested.toFixed(2),
        availableFte: available.toFixed(2),
        fulfilledFte: fulfilled.toFixed(2),
        shortageFte: D.max(0, requested.minus(fulfilled)).toFixed(2),
      };
    },
  );
  const requested = skills.reduce((n, x) => n.plus(x.requestedFte), new D(0)),
    fulfilled = skills.reduce((n, x) => n.plus(x.fulfilledFte), new D(0));
  const portfolios = [
    ...new Map([
      ...rows.map((x) => [x.portfolio.id, x.portfolio] as const),
      ...demands.map((x) => [x.portfolio.id, x.portfolio] as const),
    ]).values(),
  ]
    .map((p) => {
      const v = weighted(
        rows.filter((x) => x.portfolioId === p.id),
        from,
        to,
      );
      const demand = demands
        .filter((x) => x.portfolioId === p.id)
        .reduce((n, x) => n.plus(x.estimatedFte), new D(0));
      return {
        id: p.id,
        name: p.name,
        demandFte: demand.toFixed(2),
        ...metrics(v.available, v.committed, demand),
      };
    })
    .sort((a, b) => new D(b.demandFte).cmp(a.demandFte));
  const atRisk = demands
    .map((x) => {
      const codes = [...x.riskReasons];
      const p = portfolios.find((p) => p.id === x.portfolioId);
      if (p && new D(p.shortageFte).gt(0)) codes.push("CAPACITY_SHORTAGE");
      if (
        x.skillRequirements.some((skill) => {
          const requestedHere = demands
            .filter(
              (d) =>
                d.portfolioId === x.portfolioId &&
                d.skillRequirements.includes(skill),
            )
            .reduce(
              (n, d) => n.plus(d.estimatedFte.div(d.skillRequirements.length)),
              new D(0),
            );
          return requestedHere.gt(
            weighted(
              rows.filter(
                (r) => r.portfolioId === x.portfolioId && r.skill === skill,
              ),
              from,
              to,
            ).available,
          );
        })
      )
        codes.push("SKILL_SHORTAGE");
      if ((x.application?.dependencies.length ?? 0) > 1)
        codes.push("MULTIPLE_DEPENDENCIES");
      if (
        x.application?.environmentMappings.some(
          (e) =>
            e.environment.healthStatus !== "Healthy" ||
            e.environment.availabilityStatus !== "Available",
        )
      )
        codes.push("ENVIRONMENT_NOT_READY");
      if (
        x.skillRequirements.some((s) => /manual/i.test(s)) &&
        skills.some(
          (s) => /manual/i.test(s.skill) && new D(s.shortageFte).gt(0),
        )
      )
        codes.push("MANUAL_TESTING_BANDWIDTH");
      return {
        id: x.id,
        initiativeName: x.initiativeName,
        portfolio: x.portfolio.name,
        targetGoLiveDate: x.targetGoLiveDate,
        riskLevel: codes.length > 1 ? "High" : x.riskLevel,
        reasonCodes: [...new Set(codes)],
      };
    })
    .filter((x) => x.reasonCodes.length || x.riskLevel === "High");
  return {
    status: rows.length ? "Available" : "Unavailable",
    reason: rows.length
      ? "Time-weighted persisted FTE rates; half-open UTC window."
      : "No authorized snapshots in this scope.",
    window: { from, to },
    totalDemandFte: total.toFixed(2),
    ...metrics(rates.available, rates.committed, total),
    skillCoverage: requested.isZero()
      ? null
      : fulfilled.div(requested).mul(100).toFixed(2),
    skills,
    portfolios,
    atRisk,
    atRiskCount: atRisk.length,
    provenance: rows.map((x) => ({
      id: x.id,
      source: x.source,
      simulated: x.simulated,
      provenance: x.provenance,
    })),
    recommendations: {
      simulated: true,
      confidence: "Uncalibrated heuristic, not a prediction",
      narrative: `Demand ${total.toFixed(2)} FTE versus ${rates.available.toFixed(2)} available; ${atRisk.length} at-risk initiatives.`,
      items: skills
        .filter((x) => new D(x.shortageFte).gt(0))
        .map(
          (x) =>
            `Consider reallocation or prioritization for ${x.skill}: ${x.shortageFte} FTE shortage. Human decision required.`,
        ),
    },
  };
}
/** Return a consistent authenticated summary. */
export async function summary(a: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(
    async (tx) => summarize(tx, await r.sessionActor(tx, a), q),
    a,
  );
}
/** Produce twelve rolling months with actual inputs and explicitly simulated carry-forward bands. */
export async function forecast(a: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a),
      rows = await r.snapshots(tx, current, q),
      start = q.from ? new Date(q.from) : new Date();
    const anchor = new Date(
      Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1),
    );
    const points = [];
    let carry = new D(0);
    for (let i = 0; i < 12; i++) {
      const from = new Date(
          Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + i, 1),
        ),
        to = new Date(
          Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + i + 1, 1),
        );
      const observed = rows.some(
        (x) => x.periodStart < to && x.periodEnd > from,
      );
      const v = weighted(rows, from, to);
      if (observed) carry = v.available;
      const info = await summarize(tx, current, {
        ...q,
        from: from.toISOString(),
        to: to.toISOString(),
      });
      points.push({
        month: from.toISOString(),
        actualCapacityFte: observed ? v.available.toFixed(2) : null,
        actualDemandFte: info.totalDemandFte,
        forecastCapacityFte: carry.toFixed(2),
        lowerFte: carry.mul("0.80").toFixed(2),
        upperFte: carry.mul("1.20").toFixed(2),
        simulated: true,
      });
    }
    return {
      points,
      simulated: true,
      provenance:
        "Carry forward latest observed monthly rate; illustrative +/-20% range, not calibrated confidence.",
      confidence: "Simulated uncalibrated bands",
    };
  }, a);
}
/** Save a frozen actual baseline and transfer proposal, not actual changes. */
export async function createScenario(
  a: Actor,
  raw: unknown,
  requestId: string,
) {
  const x = s.scenario.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    authorize(current, "Create", x);
    const rows = await r.snapshots(
      tx,
      current,
      s.filters.parse({
        segmentId: x.segmentId,
        ...(x.applicationId ? { applicationId: x.applicationId } : {}),
      }),
    );
    const ids = new Set(rows.map((x) => x.id));
    if (!rows.length)
      throw new AppError(
        422,
        "INVALID_TRANSFER",
        "No authorized baseline snapshots.",
      );
    for (const t of x.transfers)
      if (
        t.fromSnapshotId === t.toSnapshotId ||
        !ids.has(t.fromSnapshotId) ||
        !ids.has(t.toSnapshotId) ||
        new D(t.fte).lte(0)
      )
        throw new AppError(
          422,
          "INVALID_TRANSFER",
          "Use distinct authorized snapshots and positive FTE.",
        );
    const from = new Date(Math.min(...rows.map((x) => +x.periodStart))),
      to = new Date(Math.max(...rows.map((x) => +x.periodEnd)));
    const demandInputs = (
      await r.demands(
        tx,
        current,
        s.filters.parse({
          segmentId: x.segmentId,
          ...(x.applicationId ? { applicationId: x.applicationId } : {}),
        }),
      )
    ).filter((d) => d.targetGoLiveDate >= from && d.targetGoLiveDate < to);
    const row = await tx.capacityScenario.create({
      data: {
        ...x,
        baseline: JSON.parse(
          JSON.stringify({ rows, demands: demandInputs, from, to }),
        ),
        transfers: x.transfers,
      },
    });
    await audit(
      tx,
      "CapacityScenarioCreated",
      requestId,
      current.userId,
      row.id,
    );
    return row;
  }, a);
}
/** Recheck all frozen capacity and demand scopes before returning scenario content.
 * Raises: Forbidden when any frozen scope is no longer visible.
 */
function authorizeBaseline(a: Actor, baseline: Prisma.JsonValue) {
  const saved = baseline as unknown as {
    rows?: { segmentId: string; applicationId: string | null }[];
    demands?: { segmentId: string; applicationId: string | null }[];
  };
  const rows = Array.isArray(baseline)
    ? (baseline as unknown as NonNullable<typeof saved.rows>)
    : (saved.rows ?? []);
  for (const x of rows) authorize(a, "View", x);
  for (const d of saved.demands ?? [])
    if (!can(a, "demand", "View", d.segmentId, d.applicationId ?? undefined))
      throw new AppError(403, "FORBIDDEN", "Baseline demand access changed.");
}
/** Read a scenario independently of inventory pages and filters. */
export async function scenarioDetail(a: Actor, id: string) {
  s.uuid.parse(id);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const row = await tx.capacityScenario.findUnique({ where: { id } });
    if (
      !row ||
      !can(
        current,
        "capacity",
        "View",
        row.segmentId,
        row.applicationId ?? undefined,
      )
    )
      throw new AppError(404, "NOT_FOUND", "Scenario not found.");
    authorizeBaseline(current, row.baseline);
    return row;
  }, a);
}
/** List only scenarios visible in all their frozen scopes. */
export async function scenarios(a: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const rows = (
      await tx.capacityScenario.findMany({
        where: {
          ...(q.segmentId ? { segmentId: q.segmentId } : {}),
          ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        },
        orderBy: { createdAt: "desc" },
      })
    ).filter((x) =>
      can(
        current,
        "capacity",
        "View",
        x.segmentId,
        x.applicationId ?? undefined,
      ),
    );
    const visible = rows.filter((x) => {
      try {
        authorizeBaseline(current, x.baseline);
        return true;
      } catch (e) {
        if (e instanceof AppError && e.status === 403) return false;
        throw e;
      }
    });
    return {
      items: visible.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
      total: visible.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  }, a);
}
/** Re-evaluate saved proposals against frozen actuals and reject stale or non-conserving transfers. */
export async function evaluate(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = s.evaluate.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a),
      row = await tx.capacityScenario.findUnique({ where: { id } });
    if (
      !row ||
      !can(
        current,
        "capacity",
        "View",
        row.segmentId,
        row.applicationId ?? undefined,
      )
    )
      throw new AppError(404, "NOT_FOUND", "Scenario not found.");
    authorize(current, "Edit", row);
    if (row.version !== input.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Scenario changed. Reload; your proposal is retained.",
      );
    const saved = row.baseline as unknown as {
      rows: Awaited<ReturnType<typeof r.snapshots>>;
      demands: Awaited<ReturnType<typeof r.demands>>;
      from: string;
      to: string;
    };
    if (Array.isArray(row.baseline))
      throw new AppError(
        409,
        "LEGACY_BASELINE",
        "Recreate the legacy scenario to freeze demand inputs.",
      );
    const baseline = saved.rows.map((x) => ({
      ...x,
      periodStart: new Date(x.periodStart),
      periodEnd: new Date(x.periodEnd),
      providerObservedAt: new Date(x.providerObservedAt),
      availableFte: new D(x.availableFte),
      committedFte: new D(x.committedFte),
    }));
    const demands = saved.demands.map((x) => ({
      ...x,
      estimatedFte: new D(x.estimatedFte),
      committedFte: new D(x.committedFte),
      targetGoLiveDate: new Date(x.targetGoLiveDate),
    }));
    for (const x of baseline) authorize(current, "View", x);
    if (
      demands.some(
        (d) =>
          !can(
            current,
            "demand",
            "View",
            d.segmentId,
            d.applicationId ?? undefined,
          ),
      )
    )
      throw new AppError(403, "FORBIDDEN", "Baseline demand access changed.");
    const values = new Map(baseline.map((x) => [x.id, new D(x.availableFte)]));
    for (const t of s.scenario.shape.transfers.parse(row.transfers)) {
      const from = baseline.find((x) => x.id === t.fromSnapshotId)!,
        to = baseline.find((x) => x.id === t.toSnapshotId)!;
      if (!from || !to)
        throw new AppError(
          422,
          "INVALID_TRANSFER",
          "Saved transfer references are invalid.",
        );
      if (from.providerCohort && from.providerCohort === to.providerCohort)
        throw new AppError(
          422,
          "INCOMPATIBLE_TRANSFER",
          "Cannot transfer within the same authoritative provider stream.",
        );
      if (
        from.skill !== to.skill ||
        +from.periodStart !== +to.periodStart ||
        +from.periodEnd !== +to.periodEnd
      )
        throw new AppError(
          422,
          "INCOMPATIBLE_TRANSFER",
          "Transfer must retain skill and identical period.",
        );
      values.set(from.id, values.get(from.id)!.minus(t.fte));
      values.set(to.id, values.get(to.id)!.plus(t.fte));
      if (values.get(from.id)!.lt(from.committedFte))
        throw new AppError(
          422,
          "INSUFFICIENT_CAPACITY",
          "Cannot reallocate committed FTE.",
        );
    }
    const before = calculateSummary(
      baseline,
      demands,
      new Date(saved.from),
      new Date(saved.to),
    );
    const after = calculateSummary(
      baseline.map((x) => ({ ...x, availableFte: values.get(x.id)! })),
      demands,
      new Date(saved.from),
      new Date(saved.to),
    );
    if (
      before.availableFte !== after.availableFte ||
      before.committedFte !== after.committedFte
    )
      throw new AppError(
        422,
        "CONSERVATION",
        "Transfers must conserve authoritative window capacity.",
      );
    const evaluation = {
      simulated: true,
      actualsUnchanged: true,
      provenance: "Frozen baseline; no actual allocation is applied",
      before,
      after,
      comparison: baseline.map((x) => ({
        id: x.id,
        beforeFte: x.availableFte.toFixed(2),
        afterFte: values.get(x.id)!.toFixed(2),
      })),
    };
    await audit(tx, "CapacityScenarioEvaluated", requestId, current.userId, id);
    return tx.capacityScenario.update({
      where: { id, version: input.version },
      data: { evaluation, version: { increment: 1 } },
    });
  }, a);
}
/** Convert durable staged source outcomes exactly once, with no source-network access. */
export async function processStaged(tx: r.Tx) {
  const staged = await tx.integrationCapacitySnapshot.findMany({
    where: { status: "Staged" },
    include: { syncRecord: { include: { integration: true } } },
    orderBy: { createdAt: "asc" },
  });
  for (const x of staged) {
    const integration = x.syncRecord.integration;
    const teams = await tx.demandTeam.findMany({
      where: { active: true, portfolio: { segmentId: x.segmentId } },
      select: { id: true, name: true, portfolioId: true },
    });
    const matching = teams.filter((t) => t.name === x.resourceType);
    const candidates = matching.length ? matching : teams;
    if (candidates.length !== 1)
      throw new AppError(
        422,
        "CAPACITY_MAPPING_MISSING",
        "Capacity resource partition must identify exactly one active squad in the source segment; name the squad for the resource type or retain a single active squad.",
      );
    const team = candidates[0];
    const key = "sync:" + x.id;
    if (
      !(await tx.capacitySnapshot.findUnique({ where: { sourceKey: key } }))
    ) {
      const job = await tx.integrationJob.findUniqueOrThrow({
        where: { id: x.syncRecord.jobId },
      });
      const providerCohort = [
        x.source,
        x.segmentId,
        integration.applicationId ?? "segment",
        x.resourceType,
        team.portfolioId,
        team.id,
      ].join(":");
      const previous = await tx.capacitySnapshot.aggregate({
        where: { providerCohort },
        _max: { providerVersion: true },
      });
      const row = await r.create(tx, {
        segmentId: x.segmentId,
        applicationId: integration.applicationId,
        portfolioId: team.portfolioId,
        squadId: team.id,
        skill: x.skill,
        availableFte: x.availableFte,
        committedFte: x.committedFte,
        periodStart: x.periodStart,
        periodEnd: x.periodEnd,
        source: x.source,
        sourceKey: key,
        stagingId: x.id,
        providerCohort,
        providerVersion: (previous._max.providerVersion ?? 0) + 1,
        providerObservedAt: job.createdAt,
        simulated: true,
        provenance:
          "Persisted simulated " + x.source + " sync " + x.syncRecordId,
      });
      await audit(tx, "CapacitySyncConverted", x.syncRecordId, null, row.id);
      await event(tx, {
        sourceKey: key,
        trigger: "Capacity Alert",
        resource: "capacity",
        segmentId: x.segmentId,
        applicationId: integration.applicationId,
        entityId: row.id,
      });
    }
    await tx.integrationCapacitySnapshot.update({
      where: { id: x.id },
      data: { status: "Processed" },
    });
  }
  return staged.length;
}
/** Drain legacy staging in a serialized worker transaction. */
export function processPending() {
  return r.transaction((tx) => processStaged(tx));
}
