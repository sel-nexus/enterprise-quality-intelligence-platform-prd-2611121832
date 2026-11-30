import * as production from "../production/service";
import { validReview } from "../governance/repository";
/** Evaluate measured readiness without inventing approvals or accepting expressions. */
import { Prisma, GateDefinition } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import { issues, matches, owned } from "../testdata/service";
import * as s from "./schema";
import * as r from "./repository";
/** Require separate view, configure, create/edit or execute grants. */
export function authorize(
  actor: Actor,
  permission: string,
  row: { segmentId: string; applicationId: string },
) {
  if (
    !can(actor, "releases", "View", row.segmentId, row.applicationId) ||
    !can(actor, "releases", permission, row.segmentId, row.applicationId)
  )
    throw new AppError(403, "FORBIDDEN", "Release permission denied.");
}
/** Reject stale expected versions. */
function version(row: { version: number }, v: number) {
  if (row.version !== v)
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      "Release changed. Reload first.",
    );
}
/** Hide foreign scope records exactly like missing records. */
async function find(tx: r.Transaction, actor: Actor, id: string) {
  s.uuid.parse(id);
  const row = await r.find(tx, actor, id);
  if (!row) throw new AppError(404, "NOT_FOUND", "Release not found.");
  return row;
}
/** Validate active owners, actual application and same-application suites. */
async function validate(
  tx: r.Transaction,
  actor: Actor,
  data: ReturnType<typeof s.fields.parse>,
  permission: string,
) {
  authorize(actor, permission, data);
  const ref = await r.references(tx, data);
  if (
    !ref.app ||
    ref.app.segmentId !== data.segmentId ||
    ref.app.lifecycleStatus !== "Active" ||
    ref.suites.length !== data.suiteIds.length ||
    ref.suites.some((x) => x.applicationId !== data.applicationId)
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Use an active same-segment application and its suites.",
    );
  for (const id of [data.ownerId, data.qeOwnerId]) {
    const owner = ref.owners.find((x) => x.id === id);
    if (
      !owner ||
      !(
        owner.role.name === "Platform Administrator" ||
        owner.scopes.some(
          (x) =>
            x.segmentId === data.segmentId &&
            (!x.applicationId || x.applicationId === data.applicationId),
        )
      )
    )
      throw new AppError(
        422,
        "INVALID_OWNER",
        "Owners must be active and assigned to application.",
      );
  }
}
/** Supply documented inferred weights and fixed rule identity. */
export function baseline(releaseId: string) {
  return s.names.map((name, i) =>
    s.gateSchema.parse({
      releaseId,
      name,
      rule: s.rules[i],
      component:
        i < 2
          ? "Business"
          : i === 11 || i === 12 || i === 15
            ? "Operational"
            : i === 5 || i === 6 || i === 7
              ? "Technical"
              : "Quality",
      weight: 1,
      passThreshold: 100,
      warningThreshold: 80,
      mandatory: true,
      applicable: true,
      waiverEligible: false,
      provenance: "Inferred baseline v1; measured registry",
    }),
  );
}
/** Create full release and sixteen gates in one audited transaction. */
export async function create(actor: Actor, raw: unknown, requestId: string) {
  const data = s.fields.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx);
    await validate(tx, actor, data, "Create");
    const row = await r.insert(tx, data);
    for (const gate of baseline(row.id)) await r.gateSave(tx, gate);
    await audit(tx, "ReleaseCreated", requestId, actor.userId, row.id);
    return find(tx, actor, row.id);
  });
}
/** Read scoped inventory. */
export function list(actor: Actor, raw: unknown) {
  return r.list(actor, s.filters.parse(raw));
}
/** Read current release and immutable history. */
export function detail(actor: Actor, id: string) {
  return r.transaction(async (tx) => {const row=await find(tx, actor, id);return {...row,production:await production.summary(tx,actor,{releaseId:id})};});
}
/** Preserve historical scope while editing configuration. */
export async function patch(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.patchSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx);
    const row = await find(tx, actor, id);
    authorize(actor, "Edit", row);
    version(row, input.version);
    const data = s.fields.parse({
      ...Object.fromEntries(
        Object.keys(s.fields.shape).map((k) => [k, row[k as keyof r.Row]]),
      ),
      releaseDate: row.releaseDate.toISOString(),
      suiteIds: row.suites.map((x) => x.suiteId),
      ...Object.fromEntries(
        Object.entries(input).filter(([k]) => k !== "version"),
      ),
    });
    if (
      data.applicationId !== row.applicationId ||
      data.segmentId !== row.segmentId
    )
      throw new AppError(
        409,
        "HISTORY_RETAINED",
        "Release scope is immutable.",
      );
    await validate(tx, actor, data, "Edit");
    await r.save(tx, id, input.version, data);
    await audit(tx, "ReleaseEdited", requestId, actor.userId, id);
    return find(tx, actor, id);
  });
}
/** Configure gates separately from evaluation permissions. */
export async function gateCreate(
  actor: Actor,
  raw: unknown,
  requestId: string,
) {
  const data = s.gateSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx);
    const row = await find(tx, actor, data.releaseId);
    authorize(actor, "Configure", row);
    const gate = await r.gateSave(tx, data);
    await audit(tx, "GateCreated", requestId, actor.userId, gate.id);
    return gate;
  });
}
/** Version and audit gate changes; disallow moving gate history. */
export async function gatePatch(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = s.gatePatch.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx);
    const old = await r.gate(tx, id);
    if (!old) throw new AppError(404, "NOT_FOUND", "Gate not found.");
    const row = await find(tx, actor, old.releaseId);
    authorize(actor, "Configure", row);
    version(old, input.version);
    const data = s.gateSchema.parse({
      ...Object.fromEntries(
        Object.keys(s.gateFields.shape).map((k) => [
          k,
          old[k as keyof typeof old],
        ]),
      ),
      ...Object.fromEntries(
        Object.entries(input).filter(([k]) => k !== "version"),
      ),
    });
    if (data.releaseId !== old.releaseId || data.name !== old.name)
      throw new AppError(
        409,
        "HISTORY_RETAINED",
        "Gate identity is immutable.",
      );
    const gate = await r.gateSave(tx, data, id, input.version);
    await audit(tx, "GateConfigured", requestId, actor.userId, id);
    return gate;
  });
}
/** Read only gates under visible releases. */
export function gates(actor: Actor, raw: unknown) {
  return r.gates(actor, s.gateFilters.parse(raw));
}
export interface Signal {
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  source: string;
  records: string[];
}
/** Return unavailable rather than a fabricated ratio for an empty denominator. */
function ratio(
  n: number,
  d: number,
  source: string,
  records: string[] = [],
): Signal {
  return {
    value: d ? (100 * n) / d : null,
    numerator: d ? n : null,
    denominator: d || null,
    source,
    records,
  };
}
/** Build all fixed measured rule signals using latest release result per planned test. */
export function signals(
  row: r.Row,
  input: Awaited<ReturnType<typeof r.inputs>>,
) {
  const tests = input.tests;
  const all = input.executions.flatMap((x) => x.results);
  const latest = tests.map((t) => all.find((x) => x.testId === t.id));
  const completed = (indices: number[]) =>
    indices.filter(
      (i) => latest[i] && ["PASSED", "FAILED"].includes(latest[i]!.status),
    ).length;
  const subset = (
    predicate: (t: (typeof tests)[number]) => boolean,
    pass = false,
  ) => {
    const indices = tests.map((_, i) => i).filter((i) => predicate(tests[i]));
    return ratio(
      pass
        ? indices.filter((i) => latest[i]?.status === "PASSED").length
        : completed(indices),
      indices.length,
      "Latest explicitly release-linked results",
      indices.map((i) => tests[i].id),
    );
  };
  const planned = tests.map((_, i) => i);
  const required = tests.flatMap((t, i) =>
    t.evidenceRequirements.map((key) => ({
      key,
      result: latest[i],
      testId: t.id,
    })),
  );
  const usable = input.datasets.filter((x) => !issues(x).length && owned(x));
  const dataRequirements = row.suites.flatMap((x) =>
    x.suite.testDataRequirements.map((key) => ({ key, suiteId: x.suiteId })),
  );
  const env = input.environments;
  const healthy = env.filter(
    (x) => !input.environmentFindings.find((f) => f.id === x.id)?.issues.length,
  );
  const coveredStories = new Set(
    tests.filter((t) => t.status === "Active").map((t) => t.linkedStoryId),
  );
  const coveredRequirements = new Set(
    tests
      .filter((t) => t.status === "Active")
      .flatMap((t) => [t.linkedRequirementId, t.linkedStory?.requirementId]),
  );
  const unavailable = (source: string): Signal => ({
    value: null,
    numerator: null,
    denominator: null,
    source,
    records: [],
  });
  return {
    planning: ratio(
      tests.filter((t) => t.status === "Active").length,
      tests.length,
      "Selected suites and explicitly linked active tests",
      tests.map((t) => t.id),
    ),
    coverage: ratio(
      input.stories.filter((x) => coveredStories.has(x.id)).length +
        input.requirements.filter((x) => coveredRequirements.has(x.id)).length,
      input.stories.length + input.requirements.length,
      "All application stories and requirements (conservative scope; no release backlog mapping provider)",
      [...input.stories, ...input.requirements].map((x) => x.id),
    ),
    manual: subset((t) => t.automationStatus === "Manual"),
    automation: subset((t) => t.automationStatus === "Automated"),
    regression: subset(
      (t) => t.testingType === "Regression" || t.type === "RegressionSuite",
      true,
    ),
    unit: unavailable("No release-scoped unit coverage measurement provider"),
    codeQuality: unavailable(
      "SonarQube and CAST release measurements unavailable",
    ),
    security: subset((t) => t.type === "SecurityTest", true),
    performance: subset((t) => t.type === "PerformanceTest", true),
    accessibility: subset((t) => t.type === "AccessibilityTest", true),
    defects: ratio(
      input.defects.length ? 0 : 1,
      1,
      "All current open application defects (conservative scope)",
      input.defects.map((d) => d.id),
    ),
    environment: ratio(
      healthy.length,
      env.length,
      "Current recursive environment readiness including incidents, dependencies and current-owner test data",
      env.map((x) => x.id),
    ),
    data: ratio(
      dataRequirements.filter((req) =>
        usable.some(
          (x) =>
            x.suites.some((m) => m.suiteId === req.suiteId) &&
            matches(x, req.key),
        ),
      ).length,
      dataRequirements.length,
      "Exact suite requirements and usable current-owner mapped datasets",
      usable.map((x) => x.id),
    ),
    evidence: ratio(
      required.filter((x) =>
        x.result?.evidence.some((e) => e.validated && e.requirement === x.key),
      ).length,
      required.length,
      "Validated latest per-result required artifact matches",
      required.map((x) => x.testId),
    ),
    approvals: row.requiredApprovals === 0
      ? { value: 100, numerator: 0, denominator: 0, source: "Explicit zero required approvals", records: [] }
      : ratio(Math.min(row.requiredApprovals, new Set(input.reviews.approvals.filter(a=>!a.procedureId && validReview(a)).map(a=>a.reviewerId)).size), row.requiredApprovals, "Current distinct authorized unexpired release approvals", input.reviews.approvals.map(a=>a.id)),
    monitoring: unavailable(
      "No measured post-deployment monitoring configuration",
    ),
    testCompletion: ratio(
      completed(planned),
      tests.length,
      "Latest release result completion",
      tests.map((t) => t.id),
    ),
  };
}
/** Apply fixed thresholds; never synthesize an approved waiver. */
export function gateResult(gate: GateDefinition, signal: Signal, waiver?: {id:string; justification:string; decisionReason:string|null; expiresAt:Date}) {
  const availability = waiver && gate.applicable && gate.waiverEligible ? "Measured" : !gate.applicable
    ? "Not Applicable"
    : signal.value === null
      ? "Unavailable"
      : "Measured";
  const status = waiver && gate.applicable && gate.waiverEligible ? "Waived" : !gate.applicable
    ? "Not Applicable"
    : signal.value === null
      ? "Fail"
      : signal.value >= gate.passThreshold
        ? "Pass"
        : signal.value >= gate.warningThreshold
          ? "Warning"
          : "Fail";
  return {
    gateId: gate.id,
    gateVersion: gate.version,
    name: gate.name,
    component: gate.component,
    weight: gate.weight,
    mandatory: gate.mandatory,
    waiverEligible: gate.waiverEligible,
    status,
    availability,
    value: gate.applicable ? signal.value : null,
    reason: waiver && status === "Waived" ? `Approved waiver ${waiver.id}: ${waiver.justification}; ${waiver.decisionReason}; expires ${waiver.expiresAt.toISOString()}` :
      availability === "Unavailable"
        ? signal.source
        : status === "Not Applicable"
          ? "Explicitly configured not applicable"
          : `${signal.source}; ${signal.numerator}/${signal.denominator}`,
    definition: gate,
    evidence: { ...signal, ...(waiver && status === "Waived" ? {waiver} : {}) },
  };
}
/** Prioritize missing mandatory data, hard blockers, waiver candidates and measured risk. */
export function recommend(
  results: ReturnType<typeof gateResult>[],
  critical: number,
  score: number | null,
) {
  if (
    critical > 0 ||
    results.some((x) => x.mandatory && x.availability === "Unavailable" && x.status !== "Waived")
  )
    return "Blocked";
  const failed = results.filter((x) => x.mandatory && x.status === "Fail");
  if (failed.some((x) => !x.waiverEligible)) return "Not Ready";
  if (failed.length) return "Waiver Required";
  if (score === null) return "Blocked";
  return results.some((x) => x.status === "Warning" || x.status === "Fail" || x.status === "Waived")
    ? "Ready with Risk"
    : "Ready";
}
/** Persist complete measured components and gate-definition/evidence snapshots atomically. */
export async function evaluate(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const expected = s.versionSchema.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx);
    const row = await find(tx, actor, id);
    authorize(actor, "Execute", row);
    version(row, expected.version);
    const input = await r.inputs(tx, row);
    const measured = signals(row, input);
    const results = row.gates.map((g) =>
      gateResult(g, measured[g.rule as (typeof s.rules)[number]], input.reviews.waivers.find(w=>w.gateId===g.id && w.gateVersion===g.version && validReview(w,"Waive"))),
    );
    const component = (name: string) => {
      const selected = results.filter(
        (x) => x.component === name && x.status !== "Not Applicable" && x.status !== "Waived",
      );
      return !selected.length || selected.some((x) => x.value === null)
        ? null
        : selected.reduce((n, x) => n + x.value! * x.weight, 0) /
            selected.reduce((n, x) => n + x.weight, 0);
    };
    const scores = ["Business", "Technical", "Quality", "Operational"].map(
      component,
    );
    const available = results.filter((x) => x.status !== "Not Applicable" && x.status !== "Waived");
    const overall =
      available.length && !available.some((x) => x.value === null)
        ? available.reduce((n, x) => n + x.value! * x.weight, 0) /
          available.reduce((n, x) => n + x.weight, 0)
        : null;
    const critical = input.defects.filter(
      (x) => x.severity === "Critical",
    ).length;
    const recommendation = recommend(results, critical, overall);
    const status = (rule: string) =>
      results.find((x) => x.definition.rule === rule)?.status ?? "Unavailable";
    const summary = {
      overallReadinessScore: overall,
      businessReadinessScore: scores[0],
      technicalReadinessScore: scores[1],
      qualityReadinessScore: scores[2],
      operationalReadinessScore: scores[3],
      deploymentConfidence: overall,
      riskRating:
        recommendation === "Ready"
          ? "Low"
          : recommendation === "Ready with Risk"
            ? "Medium"
            : "High",
      qualityGateStatus: results.some((x) => x.status === "Fail")
        ? "Fail"
        : results.some((x) => x.status === "Warning")
          ? "Warning"
          : "Pass",
      recommendation,
      openDefects: input.defects.length,
      criticalDefects: critical,
      testCompletion: measured.testCompletion.value,
      automationExecution: measured.automation.value,
      regressionStatus: status("regression"),
      securityStatus: status("security"),
      performanceStatus: status("performance"),
      accessibilityStatus: status("accessibility"),
    };
    const snapshot = JSON.parse(
      JSON.stringify({
        summary,
        components: measured,
        formula:
          "weighted-mean-v1; unavailable propagates; component grouping in captured definitions",
        risks: results
          .filter((x) => x.status === "Fail" || x.status === "Warning")
          .map((x) => ({ gate: x.name, reason: x.reason })),
        drilldowns: {
          stories: input.stories,
          requirements: input.requirements,
          environmentFindings: input.environmentFindings,
          tests: input.tests.map((x) => ({
            id: x.id,
            name: x.name,
            type: x.type,
            automationStatus: x.automationStatus,
            story: x.linkedStory,
            feature: x.linkedRequirement,
          })),
          suites: row.suites.map((x) => x.suite),
          results: input.executions.flatMap((x) =>
            x.results.map((y) => ({
              id: y.id,
              testId: y.testId,
              status: y.status,
              automationStatus: y.automationStatus,
              evidence: y.evidence,
            })),
          ),
          defects: input.defects,
          environments: input.environments.map((x) => ({
            id: x.id,
            name: x.name,
            version: x.version,
            healthStatus: x.healthStatus,
            readiness: x.readiness,
          })),
          data: input.datasets.map((x) => ({
            id: x.id,
            name: x.name,
            issues: issues(x),
          })),
          approvals: {
            availability: "Measured",
            required: row.requiredApprovals,
            history: input.reviews.approvals.map(({reviewer,...a})=>({...a,reviewer:{id:reviewer.id,name:reviewer.name},valid:validReview({...a,reviewer})})),
          },
          waivers: { availability: "Measured", history: input.reviews.waivers.map(({reviewer,...w})=>({...w,reviewer:{id:reviewer.id,name:reviewer.name},valid:validReview({...w,reviewer},"Waive")})) },
          unit: "Unavailable",
          codeCoverage: "Unavailable",
          sonarQube: "Unavailable",
          checkmarx: "Unavailable",
          cast: "Unavailable",
          pipeline: input.executions.map((x) => ({
            id: x.id,
            buildNumber: x.buildNumber,
            status: x.status,
            pipelineReference: x.pipelineReference,
          })),
          deployment: await production.summary(tx, actor, { releaseId: row.id }),
          aiRiskSummary: "Unavailable; no AI analysis requested",
        },
      }),
    ) as Prisma.InputJsonValue;
    await r.record(
      tx,
      row,
      actor.userId,
      summary,
      snapshot,
      results.map((x) => ({
        gate: {
          connect: { id_releaseId: { id: x.gateId, releaseId: row.id } },
        },
        gateVersion: x.gateVersion,
        status: x.status,
        availability: x.availability,
        value: x.value,
        reason: x.reason,
        definition: JSON.parse(JSON.stringify(x.definition)),
        evidence: JSON.parse(JSON.stringify(x.evidence)),
      })),
    );
    await audit(tx, "ReleaseEvaluated", requestId, actor.userId, id);
    return find(tx, actor, id);
  });
}
