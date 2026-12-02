import { summarize as capacitySummary } from "../capacity/service";
import { filters as capacityFilters } from "../capacity/schema";
import { metrics as agentMetrics } from "../agents/repository";
/** Calculate transparent metrics with a closed decimal formula registry. */
import { Prisma, MetricDefinition } from "@prisma/client";
import { RequestHandler } from "express";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as r from "./repository";
import * as s from "./schema";
const groups: Record<string, string[]> = {
  Demand: [
    "Capacity Utilization",
    "Capacity Shortage",
    "Skill Coverage",
    "Capacity At Risk Count",
  ],
  Executive: [
    "Enterprise Quality Score",
    "Release Readiness Score",
    "Segment Quality Score",
    "Application Health Score",
    "Deployment Confidence Score",
    "Business Readiness Score",
    "EQE Compliance Score",
    "Production Stability Score",
    "Automation Maturity Score",
    "AI Adoption Score",
    "Post Deployment Stability",
    "Releases at Risk",
    "Applications at Risk",
    "Quality Gate Failures",
  ],
  Testing: [
    "Test Coverage",
    "Test Execution Pass Rate",
    "Test Completion %",
    "Regression Completion %",
    "Manual Test Count",
    "Automated Test Count",
    "Failed Test Count",
    "Blocked Test Count",
    "Flaky Test Count",
    "Average Execution Duration",
  ],
  Automation: [
    "Automation Coverage",
    "Automation Pass Rate",
    "Automation Stability",
    "Automation ROI",
    "Automation Debt",
    "Automation Growth",
    "AI Generated Automation %",
    "Automation Candidate Count",
  ],
  Release: [
    "Release Readiness",
    "Quality Gate Pass Rate",
    "Defect Threshold Status",
    "Open Critical Defects",
    "Release Certification Time",
    "Deployment Success Rate",
    "Change Failure Rate",
    "Deployment Frequency",
  ],
  Governance: [
    "Procedure Adherence %",
    "Required Evidence Completion %",
    "Approval Compliance %",
    "Resource Readiness",
    "Framework Compliance %",
    "Waiver Count",
    "Risk Acceptance Count",
    "Audit Finding Count",
  ],
  Production: [
    "Defect Escape Rate",
    "Escaped Defects",
    "Production Incidents",
    "Rollbacks",
    "MTTD",
    "MTTR",
    "Availability",
    "Error Rate",
    "Customer Impact",
    "Production Validation Success Rate",
  ],
  Adoption: [
    "Active Users",
    "Monthly Active Users",
    "Segment Adoption",
    "Application Adoption",
    "Feature Usage",
    "Test Repository Usage",
    "Execution Volume",
    "AI Copilot Usage",
    "AI Generated Tests",
    "AI Generated Automation",
    "AI Recommendation Adoption",
    "Reduction in Manual Effort",
    "Testing Cycle Time Improvement",
    "Defect Reduction",
    "Production Incident Reduction",
    "Cost Avoidance",
    "Productivity Gain",
    "Business Value Delivered",
    "AI Usage",
    "Manual Effort Reduction",
    "Cycle Time Reduction",
    "Adoption Score",
    "AI Utilization",
  ],
  Context: [
    "Applications",
    "Active Releases",
    "Open Defects",
    "High Risk Applications",
    "Quality Score",
    "Automation Maturity",
    "Production Stability",
  ],
};
/** Normalize names to stable registry keys, never executable expressions. */
export function key(name: string) {
  return name
    .toLowerCase()
    .replace(/ %/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/_$/g, "");
}
const reductions: Record<string, string> = {
  defect_reduction: "open_defects",
  production_incident_reduction: "production_incidents",
  testing_cycle_time_improvement: "average_execution_duration",
  cycle_time_reduction: "average_execution_duration",
};
const aliases: Record<string, string> = {
  high_risk_applications: "applications_at_risk",
  manual_effort_reduction: "reduction_in_manual_effort",
  automation_maturity: "automation_maturity_score",
  production_stability: "production_stability_score",
};
const ratios = new Set([
  "capacity_utilization",
  "skill_coverage",
  "test_execution_pass_rate",
  "test_completion",
  "automation_coverage",
  "automation_pass_rate",
  "automation_stability",
  "quality_gate_pass_rate",
  "deployment_success_rate",
  "change_failure_rate",
  "defect_escape_rate",
  "production_validation_success_rate",
  "application_adoption",
  "segment_adoption",
  "test_coverage",
  "regression_completion",
  "procedure_adherence",
  "required_evidence_completion",
  "approval_compliance",
  "framework_compliance",
  "ai_recommendation_adoption",
  "ai_generated_automation",
  "resource_readiness",
  "production_stability_score",
  "post_deployment_stability",
  "production_stability",
]);
const counts =
  /Count$|Users$|Defects$|Incidents$|Rollbacks$|Failures$|at Risk$|Applications$|Releases$|Usage$|Volume$|Generated Tests$|Generated Automation$|Customer Impact$|Automation Debt$/;
/** Supply development definitions only; no fabricated measured observations. */
const compositeKeys = new Set([
  "enterprise_quality_score",
  "segment_quality_score",
  "application_health_score",
  "quality_score",
]);
export function baseline() {
  return Object.entries(groups).flatMap(([category, names]) =>
    names.map((name) => {
      const k = key(name);
      const money = /Cost Avoidance|Business Value Delivered/.test(name);
      const duration =
        /MTTD|MTTR|Time|Duration/.test(name) &&
        !/Improvement|Reduction/.test(name);
      const unit =
        k === "capacity_shortage"
          ? "FTE"
          : money
            ? "USD"
            : duration
              ? name === "Average Execution Duration"
                ? "seconds"
                : "minutes"
              : counts.test(name)
                ? "count"
                : /Score|Maturity/.test(name)
                  ? "score"
                  : "percent";
      return {
        key: k,
        name,
        category,
        unit,
        inputUnit: ["capacity_utilization", "skill_coverage"].includes(k)
          ? "FTE"
          : ratios.has(k)
            ? "count"
            : unit,
        description: compositeKeys.has(k)
          ? `${name}: configured weighted execution pass and quality-gate pass components; all inputs required, development baseline, not authoritative certification.`
          : ratios.has(k)
            ? `${name}: numerator divided by eligible denominator, multiplied by 100. Missing denominator is unavailable.`
            : `${name}: scoped recorded input; no inferred financial benefit. Missing measured input is unavailable.`,
        formulaId: compositeKeys.has(k)
          ? "weighted"
          : ratios.has(k)
            ? "ratio"
            : "sum",
        sourcePrecedence: ["internal", "measured"],
        weights: compositeKeys.has(k)
          ? { test_execution_pass_rate: "0.5", quality_gate_pass_rate: "0.5" }
          : {},
        threshold: null,
        freshnessHours: 720,
        effectiveFrom: new Date("2020-01-01T00:00:00Z"),
      };
    }),
  );
}
/** Evaluate only fixed formulas using Decimal, retaining null denominators. */
export function calculate(
  formula: string,
  n: Prisma.Decimal.Value | null,
  d: Prisma.Decimal.Value | null,
): string | null {
  if (n === null) return null;
  const numerator = new Prisma.Decimal(n);
  if (formula === "ratio") {
    if (d === null || new Prisma.Decimal(d).lte(0)) return null;
    return numerator.div(d).mul(100).toFixed(6);
  }
  if (formula === "sum") return numerator.toFixed(6);
  throw new AppError(422, "FORMULA", "Unsupported formula identifier.");
}
/** Require configured metric scope before reading or changing any data. */
export function authorize(
  a: Actor,
  action: string,
  segmentId?: string,
  applicationId?: string,
) {
  const granted = segmentId
    ? can(a, "intelligence", "View", segmentId, applicationId) &&
      can(a, "intelligence", action, segmentId, applicationId)
    : (a.platformAdmin &&
        a.permissions.some(
          (p) => p.resource === "intelligence" && p.permission === action,
        )) ||
      (action === "View" &&
        a.scopes.some((x) =>
          can(
            a,
            "intelligence",
            "View",
            x.segmentId,
            x.applicationId ?? undefined,
          ),
        ));
  if (!granted)
    throw new AppError(403, "FORBIDDEN", "Intelligence permission denied.");
}
/** Return definition context and configuration history within authorized scope. */
export async function definitions(a: Actor) {
  authorize(a, "View");
  return r.transaction(async (tx) => ({
    items: (await r.definitions(tx)).filter(
      (d) =>
        d.scopeKey === "global" ||
        (d.segmentId &&
          can(
            a,
            "intelligence",
            "View",
            d.segmentId,
            d.applicationId ?? undefined,
          )),
    ),
  }));
}
/** Fence configuration changes and retain every effective snapshot atomically. */
export async function configure(
  a: Actor,
  id: string,
  input: unknown,
  requestId: string,
) {
  authorize(a, "View");
  const permitted =
    (a.platformAdmin &&
      a.permissions.some(
        (p) => p.resource === "intelligence" && p.permission === "Configure",
      )) ||
    a.scopes.some((x) =>
      can(
        a,
        "intelligence",
        "Configure",
        x.segmentId,
        x.applicationId ?? undefined,
      ),
    );
  if (!permitted)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Intelligence configuration permission denied.",
    );
  s.observation.shape.definitionId.parse(id);
  const data = s.configuration.parse(input);
  if (data.applicationId && !data.segmentId)
    throw new AppError(422, "SCOPE", "Application scope requires segment.");
  authorize(a, "Configure", data.segmentId, data.applicationId);
  if (new Set(data.sourcePrecedence).size !== data.sourcePrecedence.length)
    throw new AppError(422, "SOURCE", "Sources must be unique.");
  const presented = a;
  return r.mutationTransaction(async (tx) => {
    let a = presented;
    a = await r.sessionActor(tx, presented);
    authorize(a, "Configure", data.segmentId, data.applicationId);
    let current = await tx.metricDefinition.findUnique({ where: { id } });
    if (!current) throw new AppError(404, "NOT_FOUND", "Metric not found.");
    if (data.segmentId) {
      if (data.applicationId) {
        const app = await tx.application.findUnique({
          where: { id: data.applicationId },
        });
        if (!app || app.segmentId !== data.segmentId)
          throw new AppError(
            422,
            "SCOPE",
            "Application and segment must agree.",
          );
      }
      const scopeKey = data.applicationId ?? data.segmentId;
      if (current.scopeKey !== "global" && current.scopeKey !== scopeKey)
        throw new AppError(
          403,
          "FORBIDDEN",
          "Definition belongs to another scope.",
        );
      if (current.scopeKey === "global") {
        const baseKey = current.baseKey ?? current.key;
        const existing = await tx.metricDefinition.findUnique({
          where: { baseKey_scopeKey: { baseKey, scopeKey } },
        });
        if (existing) current = existing;
        else {
          const { id: ignored, createdAt, updatedAt, ...base } = current;
          current = await tx.metricDefinition.create({
            data: {
              ...base,
              weights: base.weights as Prisma.InputJsonValue,
              key: `${baseKey}@${scopeKey}`,
              baseKey,
              scopeKey,
              segmentId: data.segmentId,
              applicationId: data.applicationId ?? null,
            },
          });
          await tx.metricConfigHistory.create({
            data: {
              definitionId: current.id,
              version: current.version,
              effectiveFrom: current.effectiveFrom,
              snapshot: JSON.parse(JSON.stringify(current)),
              actorId: a.userId,
              reason: "Scoped variant initialized from global baseline",
            },
          });
        }
      }
    } else if (current.scopeKey !== "global")
      throw new AppError(
        422,
        "SCOPE",
        "Scoped definition requires matching scope fields.",
      );
    if (current.formulaId === "weighted") {
      const entries = Object.entries(data.weights);
      if (
        !entries.length ||
        entries.some(
          ([k, v]) =>
            ![
              "test_execution_pass_rate",
              "quality_gate_pass_rate",
              "deployment_success_rate",
            ].includes(k) || new Prisma.Decimal(v).lte(0),
        ) ||
        !entries
          .reduce((sum, [, v]) => sum.plus(v), new Prisma.Decimal(0))
          .eq(1)
      )
        throw new AppError(
          422,
          "WEIGHTS",
          "Allowlisted positive component weights must sum to 1.",
        );
    } else if (Object.keys(data.weights).length)
      throw new AppError(
        422,
        "WEIGHTS",
        "Scalar and ratio metrics cannot accept weights.",
      );
    if (
      current.version !== data.version ||
      new Date(data.effectiveFrom) <= current.effectiveFrom
    )
      throw new AppError(
        409,
        "STALE",
        "Reload configuration; effective times must increase.",
      );
    const { reason, version, segmentId, applicationId, ...patch } = data;
    const row = await tx.metricDefinition.update({
      where: { id: current.id, version },
      data: {
        ...patch,
        effectiveFrom: new Date(data.effectiveFrom),
        version: { increment: 1 },
      },
    });
    await tx.metricConfigHistory.create({
      data: {
        definitionId: row.id,
        version: row.version,
        effectiveFrom: row.effectiveFrom,
        snapshot: JSON.parse(JSON.stringify(row)),
        actorId: a.userId,
        reason,
      },
    });
    await audit(tx, "MetricConfigured", requestId, a.userId, id);
    await r.sessionActor(tx, presented);
    return row;
  });
}
/** Persist attributable measured inputs against their effective configuration. */
export async function observe(a: Actor, input: unknown, requestId: string) {
  authorize(a, "View");
  const data = s.observation.parse(input);
  const presented = a;
  return r.mutationTransaction(async (tx) => {
    let a = presented;
    const initialApp = await tx.application.findUnique({
      where: { id: data.applicationId },
    });
    if (initialApp)
      authorize(presented, "Configure", initialApp.segmentId, initialApp.id);
    a = await r.sessionActor(tx, presented);
    const app = await tx.application.findUnique({
      where: { id: data.applicationId },
    });
    if (!app) throw new AppError(422, "REFERENCE", "Application missing.");
    authorize(a, "Configure", app.segmentId, app.id);
    const def = await tx.metricDefinition.findUnique({
      where: { id: data.definitionId },
    });
    if (!def) throw new AppError(404, "NOT_FOUND", "Metric not found.");
    if (
      (def.applicationId && def.applicationId !== app.id) ||
      (def.segmentId && def.segmentId !== app.segmentId)
    )
      throw new AppError(403, "SCOPE", "Definition scope mismatch.");
    const time = new Date(data.observedAt);
    const history = await tx.metricConfigHistory.findFirst({
      where: { definitionId: def.id, effectiveFrom: { lte: time } },
      orderBy: { version: "desc" },
    });
    if (!history || history.version !== data.version)
      throw new AppError(
        409,
        "STALE",
        "Select the effective configuration version.",
      );
    if (time > new Date())
      throw new AppError(
        422,
        "TIME",
        "Measured inputs cannot be future dated.",
      );
    if (data.unit !== def.unit || data.inputUnit !== def.inputUnit)
      throw new AppError(
        422,
        "UNIT",
        "Input and output units must match the definition.",
      );
    if (
      def.formulaId === "ratio" &&
      (!data.denominator ||
        new Prisma.Decimal(data.denominator).lte(0) ||
        new Prisma.Decimal(data.numerator).gt(data.denominator))
    )
      throw new AppError(
        422,
        "DENOMINATOR",
        "Ratio requires a positive denominator and numerator within it.",
      );
    if (
      reductions[def.baseKey ?? def.key] ||
      [
        "automation_growth",
        "automation_roi",
        "reduction_in_manual_effort",
        "manual_effort_reduction",
        "productivity_gain",
      ].includes(def.baseKey ?? def.key)
    )
      throw new AppError(
        422,
        "UNAVAILABLE_PROVIDER",
        "Requires attributable baseline/cost source inputs; submitted scalar is not a reduction or ROI.",
      );
    if (/(^ai_|ai_utilization)/.test(def.key))
      throw new AppError(
        422,
        "UNAVAILABLE_PROVIDER",
        "Governed agent measurements are not available yet.",
      );
    if (def.formulaId === "weighted")
      throw new AppError(
        422,
        "FORMULA",
        "Composite scores require their measured components, not a submitted score.",
      );
    if (def.formulaId !== "ratio" && data.denominator)
      throw new AppError(
        422,
        "DENOMINATOR",
        "Scalar input cannot have a denominator.",
      );
    if (
      ["percent", "score"].includes(def.unit) &&
      def.formulaId !== "ratio" &&
      new Prisma.Decimal(data.numerator).gt(100)
    )
      throw new AppError(
        422,
        "RANGE",
        "Percent and score inputs cannot exceed 100.",
      );
    const { version, ...body } = data;
    const row = await tx.metricObservation.create({
      data: {
        ...body,
        observedAt: time,
        configVersion: version,
        actorId: a.userId,
      },
    });
    await audit(tx, "MetricObserved", requestId, a.userId, row.id);
    await r.sessionActor(tx, presented);
    return row;
  });
}
/** Apply bounded contextual threshold directions; never execute policy text. */
export function thresholdRisk(
  metric: string,
  value: string | null,
  threshold: Prisma.Decimal.Value | null,
) {
  if (value === null || threshold === null) return "Unavailable";
  const lowerIsBetter = new Set([
    "open_critical_defects",
    "quality_gate_failures",
    "change_failure_rate",
    "error_rate",
    "production_incidents",
    "mttd",
    "mttr",
  ]);
  const higherIsBetter = new Set([
    "test_execution_pass_rate",
    "automation_coverage",
    "quality_gate_pass_rate",
    "release_readiness_score",
    "eqe_compliance_score",
    "availability",
    "production_stability_score",
  ]);
  if (!lowerIsBetter.has(metric) && !higherIsBetter.has(metric))
    return "NotApplicable";
  const number = new Prisma.Decimal(value);
  return (
    lowerIsBetter.has(metric) ? number.gt(threshold) : number.lt(threshold)
  )
    ? "Review"
    : "WithinThreshold";
}
/** Build equivalent-window trends from effective snapshots, not mutable config. */
export interface DashboardMetric extends MetricDefinition {
  histories: { version: number; effectiveFrom: Date; reason: string }[];
  value: string | null;
  source: string | null;
  provenance: s.MetricProvenance[];
  freshness: string;
  configVersion: number | null;
  status: string;
  reason: string | null;
  thresholdRisk: string;
  drilldown: string;
  pooling: string;
  partitions: MetricPartition[];
  scopePartitions: {
    applicationId: string;
    segmentId: string;
    metric: DashboardMetric | undefined;
  }[];
  trend: {
    previous: string | null;
    delta: string | null;
    previousConfigVersion: number | null;
    partitions: MetricPartition[];
    reason: string | null;
  };
}
export interface MetricPartition {
  startDate: string;
  endDate: string;
  value: string | null;
  source: string | null;
  provenance: s.MetricProvenance[];
  freshness: string;
  configVersion: number | null;
}
export interface DashboardResult {
  view: string;
  scope: s.Filters;
  startDate: string;
  endDate: string;
  applications: {
    id: string;
    segmentId: string;
    name: string | null;
    productArea: string | null;
    segment: { name: string } | null;
  }[];
  releases: {
    id: string;
    name: string;
    riskRating: string;
    applicationId: string;
  }[];
  metrics: DashboardMetric[];
  recommendations: {
    metricKey: string;
    message: string;
    type: string;
    href: string;
  }[];
  agentMetrics: Awaited<ReturnType<typeof agentMetrics>>;
  capacityMetrics: Awaited<ReturnType<typeof capacitySummary>>;
  futureCapabilities: { agents: string; demand: string };
}
export async function dashboard(
  a: Actor,
  view: string,
  input: unknown,
  transaction?: r.Transaction,
): Promise<DashboardResult> {
  authorize(a, "View");
  s.views.parse(view);
  const q = s.filters.parse(input);
  const end = q.endDate ? new Date(q.endDate) : new Date();
  const start = q.startDate
    ? new Date(q.startDate)
    : new Date(end.getTime() - 30 * 86400000);
  if (start >= end || end > new Date())
    throw new AppError(
      422,
      "TIME",
      "Use a nonfuture ordered half-open date range.",
    );
  const work = async (tx: r.Transaction): Promise<DashboardResult> => {
    const apps = await r.applications(tx, a, q);
    if (q.applicationId && !apps.length)
      throw new AppError(404, "NOT_FOUND", "Application not found in scope.");
    const ids = apps.map((x) => x.id);
    const allDefs = await r.definitions(tx);
    const eligibleDefs = allDefs.filter(
      (d) =>
        d.scopeKey === "global" ||
        (d.segmentId &&
          can(
            a,
            "intelligence",
            "View",
            d.segmentId,
            d.applicationId ?? undefined,
          )),
    );
    const selectedFor = (app: (typeof apps)[number], base: string) =>
      eligibleDefs
        .filter(
          (d) =>
            (d.baseKey ?? d.key) === base &&
            (!d.segmentId || d.segmentId === app.segmentId) &&
            (!d.applicationId || d.applicationId === app.id),
        )
        .sort(
          (x, y) =>
            Number(!!y.applicationId) - Number(!!x.applicationId) ||
            Number(!!y.segmentId) - Number(!!x.segmentId),
        )[0];
    const bases = [...new Set(eligibleDefs.map((d) => d.baseKey ?? d.key))];
    const selectedDefs = bases
      .map(
        (base) =>
          selectedFor(apps[0] ?? { id: "", segmentId: "" }, base) ??
          eligibleDefs.find(
            (d) => d.scopeKey === "global" && (d.baseKey ?? d.key) === base,
          )!,
      )
      .filter(Boolean);
    const heterogeneous = bases.filter(
      (base) => new Set(apps.map((app) => selectedFor(app, base)?.id)).size > 1,
    );
    // Scope partitions never assert an unapproved cross-definition pooling rule.
    const scopedDashboards = heterogeneous.length
      ? await Promise.all(
          apps.map((app) =>
            dashboard(
              a,
              view,
              { ...q, applicationId: app.id, segmentId: app.segmentId },
              tx,
            ),
          ),
        )
      : [];
    const current = await r.inputs(tx, ids, q, start, end, a);
    const prior = await r.inputs(
      tx,
      ids,
      q,
      new Date(start.getTime() - (end.getTime() - start.getTime())),
      start,
      a,
      true,
    );
    const capacityMetrics = await capacitySummary(
      tx,
      a,
      capacityFilters.parse({
        ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        from: start.toISOString(),
        to: end.toISOString(),
      }),
    );
    const priorCapacity = await capacitySummary(
      tx,
      a,
      capacityFilters.parse({
        ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        from: new Date(+start - (+end - +start)).toISOString(),
        to: start.toISOString(),
      }),
    );
    for (const [inputs, c] of [
      [current, capacityMetrics],
      [prior, priorCapacity],
    ] as const) {
      if (
        c.status !== "Available" ||
        q.releaseId ||
        q.environmentId ||
        q.productArea ||
        q.riskLevel ||
        q.qualityStatus
      ) {
        for (const k of [
          "capacity_utilization",
          "capacity_shortage",
          "skill_coverage",
          "capacity_at_risk_count",
        ])
          inputs.unavailable[k] =
            "No matching capacity inputs or unsupported capacity filter.";
      } else {
        inputs.pairs.capacity_utilization = [c.committedFte, c.availableFte];
        inputs.pairs.capacity_shortage = [c.shortageFte, null];
        const requested = c.skills.reduce(
          (n, x) => n.plus(x.requestedFte),
          new Prisma.Decimal(0),
        );
        const fulfilled = c.skills.reduce(
          (n, x) => n.plus(x.fulfilledFte),
          new Prisma.Decimal(0),
        );
        inputs.pairs.skill_coverage = [
          fulfilled.toString(),
          requested.toString(),
        ];
        inputs.pairs.capacity_at_risk_count = [String(c.atRiskCount), null];
      }
    }
    const metrics = await Promise.all(
      selectedDefs.map(async (stored) => {
        const def = { ...stored, key: stored.baseKey ?? stored.key };
        const evaluate = (
          inputs: typeof current,
          bound: Date,
          from: Date = start,
        ) => {
          const h = [...def.histories]
            .reverse()
            .find((x) => x.effectiveFrom < bound);
          if (!h || !ids.length)
            return {
              value: null,
              source: null,
              provenance: [],
              freshness: "Unavailable",
              configVersion: null,
            };
          const config = h.snapshot as unknown as MetricDefinition;
          if (aliases[def.key]) {
            if (inputs.pairs[aliases[def.key]])
              inputs.pairs[def.key] = inputs.pairs[aliases[def.key]];
            if (inputs.unavailable[aliases[def.key]])
              inputs.unavailable[def.key] =
                inputs.unavailable[aliases[def.key]];
          }
          let value: string | null = null;
          let source: string | null = null;
          let provenance: s.MetricProvenance[] = [];
          let freshness = "Unavailable";
          if (def.formulaId === "weighted") {
            const weights = config.weights as Record<string, string>;
            let total = new Prisma.Decimal(0);
            let available = true;
            for (const [component, weight] of Object.entries(weights)) {
              const pair = inputs.pairs[component];
              const result = pair ? calculate("ratio", ...pair) : null;
              if (result === null) {
                available = false;
                break;
              }
              total = total.plus(new Prisma.Decimal(result).mul(weight));
            }
            if (available && Object.keys(weights).length) {
              value = total.toFixed(6);
              source = "internal";
              freshness = "Cohort";
              provenance = [
                {
                  context:
                    "Configured weighted components; all denominators required",
                  source: "internal",
                  configVersion: h.version,
                  numerator: value,
                  denominator: "1",
                  unit: config.unit,
                  inputUnit: config.inputUnit,
                  details: {
                    weights,
                    components: Object.fromEntries(
                      Object.keys(weights).map((k) => [
                        k,
                        {
                          numerator: String(inputs.pairs[k]?.[0] ?? ""),
                          denominator: String(inputs.pairs[k]?.[1] ?? ""),
                        },
                      ]),
                    ),
                  },
                },
              ];
            }
            return {
              value,
              source,
              provenance,
              freshness,
              configVersion: h.version,
            };
          }
          for (const candidate of config.sourcePrecedence) {
            if (inputs.unavailable[def.key]) break;
            if (candidate === "internal" && inputs.pairs[def.key]) {
              const pair = inputs.pairs[def.key];
              value = calculate(def.formulaId, ...pair);
              if (value !== null) {
                source = "internal";
                provenance = [
                  {
                    context:
                      "Persisted EQIP cohort; execution and monitoring may be simulated",
                    source: "internal",
                    configVersion: h.version,
                    numerator: pair[0] === null ? null : String(pair[0]),
                    denominator: pair[1] === null ? null : String(pair[1]),
                    unit: config.unit,
                    inputUnit: config.inputUnit,
                    details: inputs.providerDetails[def.key] ?? null,
                    startDate: from.toISOString(),
                    endDate: bound.toISOString(),
                  },
                ];
                freshness = "Cohort";
                break;
              }
            }
            if (candidate === "measured") {
              const rows = inputs.observations.filter(
                (x) =>
                  x.definitionId === def.id && x.configVersion === h.version,
              );
              if (rows.length) {
                const n = rows.reduce(
                  (sum, x) => sum.plus(x.numerator),
                  new Prisma.Decimal(0),
                );
                const d = rows.every((x) => x.denominator !== null)
                  ? rows.reduce(
                      (sum, x) => sum.plus(x.denominator!),
                      new Prisma.Decimal(0),
                    )
                  : null;
                value = calculate(def.formulaId, n, d);
                if (
                  value !== null &&
                  def.formulaId === "sum" &&
                  ["percent", "score", "minutes", "seconds"].includes(def.unit)
                )
                  value = n.div(rows.length).toFixed(6);
                source = "measured";
                provenance = rows.map((x) => ({
                  source: "measured",
                  configVersion: x.configVersion,
                  numerator: x.numerator.toString(),
                  denominator: x.denominator?.toString() ?? null,
                  unit: x.unit,
                  inputUnit: x.inputUnit,
                  id: x.id,
                  reference: x.sourceReference,
                  provenance: x.provenance,
                  synthetic: x.synthetic,
                  observedAt: x.observedAt.toISOString(),
                }));
                freshness =
                  bound.getTime() - rows[0].observedAt.getTime() >
                  config.freshnessHours * 3600000
                    ? "Stale"
                    : "Fresh";
                break;
              }
            }
          }
          if (value === null)
            provenance = [
              {
                source: null,
                configVersion: h.version,
                numerator: null,
                denominator: null,
                unit: config.unit,
                inputUnit: config.inputUnit,
                unsupportedFilterReasons: [
                  inputs.unavailable[def.key] ??
                    inputs.historicalUnsupported[def.key] ??
                    "No eligible source or denominator",
                ],
              },
            ];
          return {
            value,
            source,
            provenance,
            freshness,
            configVersion: h.version,
          };
        };
        const partition = async (from: Date, to: Date) => {
          const boundaries = [
            from,
            ...def.histories
              .filter((h) => h.effectiveFrom > from && h.effectiveFrom < to)
              .map((h) => h.effectiveFrom),
            to,
          ];
          const parts = [];
          for (let i = 0; i < boundaries.length - 1; i++) {
            const inputs = await r.inputs(
              tx,
              ids,
              q,
              boundaries[i],
              boundaries[i + 1],
              a,
              to <= start,
            );
            parts.push({
              startDate: boundaries[i].toISOString(),
              endDate: boundaries[i + 1].toISOString(),
              ...evaluate(inputs, boundaries[i + 1], boundaries[i]),
            });
          }
          return parts;
        };
        const currentChanges = def.histories.some(
          (h) => h.effectiveFrom > start && h.effectiveFrom < end,
        );
        const priorStart = new Date(
          start.getTime() - (end.getTime() - start.getTime()),
        );
        const priorChanges = def.histories.some(
          (h) => h.effectiveFrom > priorStart && h.effectiveFrom < start,
        );
        // Different definitions are deliberately not pooled into a misleading single score.
        const now = currentChanges
          ? {
              ...evaluate(current, end),
              value: null,
              source: null,
              freshness: "Unavailable",
            }
          : evaluate(current, end);
        const before = priorChanges
          ? {
              ...evaluate(prior, start, priorStart),
              value: null,
              source: null,
              freshness: "Unavailable",
            }
          : evaluate(prior, start, priorStart);
        if (reductions[def.key]) {
          const sourceKey = reductions[def.key];
          const n = current.pairs[sourceKey]?.[0],
            b = prior.pairs[sourceKey]?.[0];
          now.value =
            !currentChanges &&
            !priorChanges &&
            n != null &&
            b != null &&
            new Prisma.Decimal(b).gt(0)
              ? new Prisma.Decimal(b).minus(n).div(b).mul(100).toFixed(6)
              : null;
          now.source = now.value === null ? null : "internal";
          now.freshness = now.value === null ? "Unavailable" : "Cohort";
          before.value = null;
        }
        const scopePartitions = heterogeneous.includes(def.key)
          ? scopedDashboards.map((result, i) => ({
              applicationId: apps[i].id,
              segmentId: apps[i].segmentId,
              metric: result.metrics.find((m) => m.key === def.key),
            }))
          : [];
        if (scopePartitions.length) {
          now.value = null;
          now.source = null;
          now.freshness = "Unavailable";
          before.value = null;
        }
        const delta =
          now.value !== null && before.value !== null
            ? new Prisma.Decimal(now.value).minus(before.value).toFixed(6)
            : null;
        const params = new URLSearchParams(
          Object.entries(q).filter(
            (x): x is [string, string] => typeof x[1] === "string",
          ),
        );
        const routes: Record<string, string> = {
          Testing: "/executions",
          Automation: "/repository",
          Release: "/releases",
          Governance: "/governance",
          Production: "/production",
          Context: "/applications",
          Executive: "/releases",
          Adoption: "/applications",
          Demand: "/capacity",
        };
        return {
          ...def,
          histories: def.histories.map((h) => ({
            version: h.version,
            effectiveFrom: h.effectiveFrom,
            reason: h.reason,
          })),
          ...now,
          scopePartitions,
          pooling: scopePartitions.length ? "NotPooled" : "SingleDefinition",
          partitions: currentChanges ? await partition(start, end) : [],
          thresholdRisk: thresholdRisk(
            def.key,
            now.value,
            (
              def.histories.find((h) => h.version === now.configVersion)
                ?.snapshot as unknown as MetricDefinition
            )?.threshold ?? null,
          ),
          status:
            now.value === null
              ? "Unavailable"
              : now.freshness === "Stale"
                ? "Stale"
                : "Available",
          reason:
            now.value === null
              ? scopePartitions.length
                ? "Heterogeneous scoped definitions; inspect application partitions. No cross-definition pooling rule is asserted."
                : currentChanges
                  ? "Configuration changed within this window; inspect separately evaluated partitions."
                  : (current.unavailable[def.key] ??
                    current.historicalUnsupported[def.key] ??
                    "No eligible source or denominator; configured measured inputs required.")
              : null,
          trend: {
            previous: before.value,
            delta,
            previousConfigVersion: before.configVersion,
            partitions: priorChanges ? await partition(priorStart, start) : [],
            reason:
              before.value === null
                ? (prior.unavailable[def.key] ??
                  prior.historicalUnsupported[def.key] ??
                  "No comparable effective historical source")
                : null,
          },
          drilldown: `${routes[def.category]}?${params}`,
        };
      }),
    );
    return {
      view,
      scope: q,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      applications: apps.map((app) =>
        can(a, "applications", "View", app.segmentId, app.id)
          ? app
          : {
              id: app.id,
              segmentId: app.segmentId,
              name: null,
              productArea: null,
              segment: null,
            },
      ),
      releases: current.releases,
      metrics,
      recommendations: metrics
        .filter(
          (x) =>
            x.thresholdRisk === "Review" ||
            x.status === "Unavailable" ||
            (x.key === "open_critical_defects" &&
              new Prisma.Decimal(x.value ?? 0).gt(0)),
        )
        .slice(0, 5)
        .map((x) => ({
          metricKey: x.key,
          message:
            x.status === "Unavailable"
              ? `Record validated inputs for ${x.name} before making a decision.`
              : `Review ${x.name} before certification.`,
          type: "Rule-based, not AI inference",
          href: x.drilldown,
        })),
      agentMetrics: await agentMetrics(tx, a, q),
      capacityMetrics,
      futureCapabilities: {
        agents:
          "Persisted SIMULATED runs and human review; uncalibrated acceptance ratio",
        demand:
          "Persisted demand/capacity rates and labeled simulated advisory forecasts",
      },
    };
  };
  return transaction ? work(transaction) : r.transaction(work);
}

/** Persist an attributable read intent before a successful response is released.
 * Notes: Only GET reads are counted. Mutations are not claimed as usage. Failure
 * prevents the response; the durable intent is a server access event, not a
 * claim that the client received the body. No writes occur after HTTP finish.
 */
export const captureUsage: RequestHandler = (req, res, next) => {
  const send = res.json.bind(res);
  let captured = false;
  res.json = (body: unknown) => {
    if (
      captured ||
      req.method !== "GET" ||
      !req.actor ||
      res.statusCode < 200 ||
      res.statusCode >= 300
    )
      return send(body);
    captured = true;
    void recordUsage(
      req.actor,
      req.method,
      req.originalUrl.split("?")[0],
      req.query.applicationId,
      req.requestId,
      body,
    )
      .then(() => send(body))
      .catch(next);
    return res;
  };
  next();
};
/** Resolve an actual scoped resource before recording server usage. */
export async function recordUsage(
  a: Actor,
  action: string,
  path: string,
  applicationId: unknown,
  requestId: string,
  body?: unknown,
) {
  const match = path.match(
    /^\/api\/v1\/(applications|tests|executions|intelligence)(?:\/([0-9a-f-]{36}))?/,
  );
  if (!match) return;
  await r.transaction(async (tx) => {
    let id =
      typeof applicationId === "string" &&
      s.observation.shape.applicationId.safeParse(applicationId).success
        ? applicationId
        : undefined;
    const resource =
      match[1] === "tests"
        ? "repository"
        : match[1] === "executions"
          ? "execution"
          : match[1];
    const resourceId = match[2];
    if (resourceId) {
      if (resource === "applications") id = resourceId;
      else if (resource === "repository")
        id = (await tx.testCase.findUnique({ where: { id: resourceId } }))
          ?.applicationId;
      else if (resource === "execution")
        id = (await tx.execution.findUnique({ where: { id: resourceId } }))
          ?.applicationId;
    }
    if (!id) {
      const payload = body as
        | {
            items?: { id?: string; applicationId?: string }[];
            applications?: { id: string }[];
          }
        | undefined;
      const candidates = (payload?.applications ?? payload?.items ?? []).slice(
        0,
        100,
      );
      const ids = candidates
        .map((item) =>
          "applicationId" in item
            ? item.applicationId
            : resource === "applications" || resource === "intelligence"
              ? item.id
              : undefined,
        )
        .filter(
          (x): x is string =>
            typeof x === "string" &&
            s.observation.shape.applicationId.safeParse(x).success,
        );
      const visible = await tx.application.findMany({
        where: { AND: [r.scope(a), { id: { in: ids } }] },
        select: { id: true, segmentId: true },
      });
      const authorized = visible.filter((app) =>
        can(a, resource, "View", app.segmentId, app.id),
      );
      await tx.usageReadIntent.create({
        data: {
          userId: a.userId,
          resource,
          requestId,
          applicationIds: authorized.map((app) => app.id),
          returnedItemCount: candidates.length,
          semantics: "ListAccessIntent; item view not measured",
        },
      });
      return;
    }
    const app = await tx.application.findFirst({
      where: { AND: [r.scope(a), { id }] },
    });
    if (!app || !can(a, resource, "View", app.segmentId, app.id)) return;
    await tx.usageEvent.create({
      data: {
        userId: a.userId,
        applicationId: app.id,
        resource,
        resourceId: resourceId ?? null,
        action,
        requestId,
      },
    });
  });
}
