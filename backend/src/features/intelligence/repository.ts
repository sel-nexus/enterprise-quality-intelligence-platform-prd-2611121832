/** Query scoped database cohorts and persist metrics with transactional history. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { Filters } from "./schema";
import { sessionActor, currentActor } from "../governance/repository";
import { intelligenceSummary } from "../governance/service";
import { recursiveFindings } from "../environments/service";
import * as environments from "../environments/repository";
export { sessionActor };
export type Transaction = Prisma.TransactionClient;
/** Recognize only database errors that guarantee the entire transaction aborted. */
export function retryableConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2034" ||
      (error.code === "P2010" &&
        ["40001", "40P01"].includes(String(error.meta?.code))))
  );
}
/** Retry complete aborted transactions with a fresh snapshot, never individual writes.
 * Notes: Four attempts retain the requested isolation. Callbacks must keep all
 * effects inside the transaction; exhausted conflicts remain visible as 409.
 */
async function runTransaction<T>(
  work: (tx: Transaction) => Promise<T>,
  isolationLevel: Prisma.TransactionIsolationLevel,
  timeout: number,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(work, { isolationLevel, timeout });
    } catch (error) {
      const retryable = retryableConflict(error);
      if (retryable && attempt < 3) {
        await new Promise((resolve) =>
          setTimeout(
            resolve,
            25 * 2 ** attempt + Math.floor(Math.random() * 25),
          ),
        );
        continue;
      }
      if (
        retryable ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2002", "P2025", "P2003"].includes(error.code))
      )
        throw new AppError(
          409,
          "CONFLICT",
          "Duplicate or stale change. Reload and retry.",
        );
      throw error;
    }
  }
}
/** Read one consistent cohort, including live providers that lock session rows. */
export function transaction<T>(work: (tx: Transaction) => Promise<T>) {
  return runTransaction(work, "RepeatableRead", 30000);
}
/** Commit configuration, observations and audit under the original mapping lock. */
export function mutationTransaction<T>(
  work: (tx: Transaction) => Promise<T>,
  actor?: Actor,
) {
  return runTransaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
      const result = await work(tx);
      if (actor) await sessionActor(tx, actor);
      return result;
    },
    "Serializable",
    15000,
  );
}
/** Apply intelligence grants before any counts or reference projections. */
export function scope(a: Actor): Prisma.ApplicationWhereInput {
  if (
    a.platformAdmin &&
    a.permissions.some(
      (p) => p.resource === "intelligence" && p.permission === "View",
    )
  )
    return {};
  const OR = a.scopes
    .filter((x) =>
      can(a, "intelligence", "View", x.segmentId, x.applicationId ?? undefined),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { id: x.applicationId } : {}),
    }));
  return { OR: OR.length ? OR : [{ id: { in: [] } }] };
}
/** Resolve the complete allowlisted application cohort. */
export function applications(tx: Transaction, a: Actor, q: Filters) {
  return tx.application.findMany({
    where: {
      AND: [
        scope(a),
        {
          ...(q.segmentId ? { segmentId: q.segmentId } : {}),
          ...(q.applicationId ? { id: q.applicationId } : {}),
          ...(q.productArea ? { productArea: q.productArea } : {}),
          ...(q.releaseId || q.riskLevel || q.qualityStatus
            ? {
                releases: {
                  some: {
                    ...(q.releaseId ? { id: q.releaseId } : {}),
                    ...(q.riskLevel ? { riskRating: q.riskLevel } : {}),
                    ...(q.qualityStatus
                      ? { qualityGateStatus: q.qualityStatus }
                      : {}),
                  },
                },
              }
            : {}),
          ...(q.environmentId
            ? {
                environmentMappings: {
                  some: { environmentId: q.environmentId },
                },
              }
            : {}),
        },
      ],
    },
    select: {
      id: true,
      name: true,
      segmentId: true,
      productArea: true,
      segment: { select: { name: true } },
    },
  });
}
/** Read definitions and immutable effective snapshots. */
export function definitions(tx: Transaction) {
  return tx.metricDefinition.findMany({
    include: { histories: { orderBy: { version: "asc" } } },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });
}
/** Aggregate real inputs for a fixed application cohort and equivalent window. */
export async function inputs(
  tx: Transaction,
  ids: string[],
  q: Filters,
  start: Date,
  end: Date,
  actor: Actor,
  historical = false,
) {
  const date = { gte: start, lt: end };
  const cohort = await tx.application.findMany({
    where: { id: { in: ids } },
    select: { id: true, segmentId: true },
  });
  const allowed = (resource: string) =>
    cohort
      .filter((x) => can(actor, resource, "View", x.segmentId, x.id))
      .map((x) => x.id);
  const app = { applicationId: { in: ids } };
  const executionApp = { applicationId: { in: allowed("execution") } };
  const repositoryApp = { applicationId: { in: allowed("repository") } };
  const productionApp = { applicationId: { in: allowed("production") } };
  const releaseApp = { applicationId: { in: allowed("releases") } };
  const defectApp = { applicationId: { in: allowed("sprint") } };
  const governanceApp = { applicationId: { in: allowed("governance") } };
  const ex = {
    ...executionApp,
    createdAt: date,
    ...(q.releaseId ? { releaseId: q.releaseId } : {}),
    ...(q.environmentId ? { environmentId: q.environmentId } : {}),
  };
  const tests: Prisma.TestCaseWhereInput = {
    ...repositoryApp,
    createdAt: { lt: end },
    status: "Active",
    ...(q.releaseId ? { linkedReleaseId: q.releaseId } : {}),
  };
  const dep = {
    ...productionApp,
    deployedAt: date,
    ...(q.releaseId ? { releaseId: q.releaseId } : {}),
  };
  const rel = {
    ...releaseApp,
    createdAt: { lt: end },
    ...(q.riskLevel ? { riskRating: q.riskLevel } : {}),
    ...(q.qualityStatus ? { qualityGateStatus: q.qualityStatus } : {}),
    ...(q.releaseId ? { id: q.releaseId } : {}),
  };
  const results = { execution: ex };
  const completed = { status: { in: ["PASSED", "FAILED", "ERROR"] } };
  const totalTests = await tx.testCase.count({ where: tests });
  const automated = await tx.testCase.count({
    where: { ...tests, automationStatus: "Automated" },
  });
  const planned = await tx.executionResult.count({ where: results });
  const done = await tx.executionResult.count({
    where: { ...results, ...completed },
  });
  const passed = await tx.executionResult.count({
    where: { ...results, status: "PASSED" },
  });
  const autoDone = await tx.executionResult.count({
    where: { ...results, ...completed, automationStatus: "Automated" },
  });
  const autoPassed = await tx.executionResult.count({
    where: { ...results, status: "PASSED", automationStatus: "Automated" },
  });
  const deployments = await tx.deployment.count({ where: dep });
  const successful = await tx.deployment.count({
    where: { ...dep, status: "Succeeded" },
  });
  const failures = await tx.deployment.count({
    where: { ...dep, changeFailure: true },
  });
  const events = {
    ...productionApp,
    occurredAt: date,
    ...(q.releaseId ? { releaseId: q.releaseId } : {}),
  };
  const incidents = await tx.postDeploymentEvent.findMany({
    where: { ...events, kind: "Incident" },
    select: { occurredAt: true, detectedAt: true, resolvedAt: true },
  });
  const escaped = await tx.postDeploymentEvent.count({
    where: { ...events, kind: "EscapedDefect" },
  });
  const allDefects = await tx.defect.count({
    where: { ...defectApp, createdAt: date },
  });
  const open = {
    ...defectApp,
    createdAt: { lt: end },
    status: { notIn: ["Closed", "Resolved"] },
  };
  const critical = await tx.defect.count({
    where: { ...open, severity: "Critical" },
  });
  const gates = await tx.gateResult.findMany({
    where: { evaluation: { release: rel, createdAt: date } },
    distinct: ["evaluationId", "gateId"],
    orderBy: { createdAt: "desc" },
    select: { status: true },
  });
  const prod = await tx.deployment.aggregate({
    where: dep,
    _avg: { availability: true, errorRate: true },
  });
  const usage = await tx.usageEvent.findMany({
    where: { ...app, occurredAt: date, action: "GET" },
    select: { userId: true, applicationId: true, resource: true },
  });
  const visibleUsage = usage.filter((x) => {
    const target = cohort.find((a) => a.id === x.applicationId);
    return (
      target && can(actor, x.resource, "View", target.segmentId, target.id)
    );
  });
  const monthlyUsage = (
    await tx.usageEvent.findMany({
      where: {
        ...app,
        action: "GET",
        occurredAt: { gte: new Date(end.getTime() - 30 * 86400000), lt: end },
      },
      select: { userId: true, applicationId: true, resource: true },
    })
  ).filter((x) => {
    const target = cohort.find((a) => a.id === x.applicationId);
    return (
      target && can(actor, x.resource, "View", target.segmentId, target.id)
    );
  });
  const observations = await tx.metricObservation.findMany({
    where: { ...app, observedAt: date },
    orderBy: { observedAt: "desc" },
  });
  const releases = await tx.release.findMany({
    where: rel,
    select: { id: true, name: true, riskRating: true, applicationId: true },
  });
  const avg = (v: number[]) =>
    v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  const pairs: Record<
    string,
    [Prisma.Decimal.Value | null, Prisma.Decimal.Value | null]
  > = {
    manual_test_count: [totalTests - automated, null],
    automated_test_count: [automated, null],
    automation_coverage: [
      automated,
      await tx.testCase.count({
        where: { ...tests, automationStatus: { in: ["Manual", "Automated"] } },
      }),
    ],
    automation_candidate_count: [
      await tx.testCase.count({
        where: { ...tests, automationStatus: "Manual" },
      }),
      null,
    ],
    test_execution_pass_rate: [passed, done],
    test_completion: [done, planned],
    automation_pass_rate: [autoPassed, autoDone],
    failed_test_count: [
      await tx.executionResult.count({
        where: { ...results, status: { in: ["FAILED", "ERROR"] } },
      }),
      null,
    ],
    blocked_test_count: [
      await tx.executionResult.count({
        where: { ...results, status: "BLOCKED" },
      }),
      null,
    ],
    flaky_test_count: [
      await tx.executionResult.count({ where: { ...results, flaky: true } }),
      null,
    ],
    average_execution_duration: [
      (await tx.execution.aggregate({ where: ex, _avg: { duration: true } }))
        ._avg.duration,
      null,
    ],
    execution_volume: [await tx.execution.count({ where: ex }), null],
    quality_gate_pass_rate: [
      gates.filter((x) => x.status === "Pass").length,
      gates.filter((x) => ["Pass", "Warning", "Fail"].includes(x.status))
        .length,
    ],
    quality_gate_failures: [
      gates.filter((x) => x.status === "Fail").length,
      null,
    ],
    open_critical_defects: [critical, null],
    open_defects: [await tx.defect.count({ where: open }), null],
    releases_at_risk: [
      releases.filter((x) => ["High", "Critical"].includes(x.riskRating))
        .length,
      null,
    ],
    applications_at_risk: [
      new Set(
        releases
          .filter((x) => ["High", "Critical"].includes(x.riskRating))
          .map((x) => x.applicationId),
      ).size,
      null,
    ],
    active_releases: [releases.length, null],
    applications: [ids.length, null],
    deployment_success_rate: [successful, deployments],
    change_failure_rate: [failures, deployments],
    deployment_frequency: [deployments, null],
    production_incidents: [incidents.length, null],
    escaped_defects: [escaped, null],
    defect_escape_rate: [escaped, escaped + allDefects],
    rollbacks: [
      await tx.deployment.count({ where: { ...dep, rollback: true } }),
      null,
    ],
    availability: [prod._avg.availability, null],
    error_rate: [prod._avg.errorRate, null],
    mttd: [
      avg(
        incidents.map(
          (x) => (x.detectedAt.getTime() - x.occurredAt.getTime()) / 60000,
        ),
      ),
      null,
    ],
    mttr: [
      avg(
        incidents
          .filter((x) => x.resolvedAt)
          .map(
            (x) => (x.resolvedAt!.getTime() - x.detectedAt.getTime()) / 60000,
          ),
      ),
      null,
    ],
    production_validation_success_rate: [
      await tx.postDeploymentEvent.count({
        where: { ...events, kind: "Validation", validationStatus: "Passed" },
      }),
      await tx.postDeploymentEvent.count({
        where: {
          ...events,
          kind: "Validation",
          validationStatus: { in: ["Passed", "Failed"] },
        },
      }),
    ],
    active_users: [new Set(visibleUsage.map((x) => x.userId)).size, null],
    monthly_active_users: [
      new Set(monthlyUsage.map((x) => x.userId)).size,
      null,
    ],
    feature_usage: [visibleUsage.length, null],
    test_repository_usage: [
      visibleUsage.filter((x) => x.resource === "repository").length,
      null,
    ],
    application_adoption: [
      new Set(visibleUsage.map((x) => x.applicationId)).size,
      ids.length,
    ],
    waiver_count: [
      await tx.waiver.count({
        where: {
          ...governanceApp,
          createdAt: date,
          ...(q.releaseId ? { releaseId: q.releaseId } : {}),
        },
      }),
      null,
    ],
    risk_acceptance_count: [
      await tx.riskAcceptance.count({
        where: {
          ...governanceApp,
          createdAt: date,
          ...(q.releaseId ? { releaseId: q.releaseId } : {}),
        },
      }),
      null,
    ],
  };
  // Pull immutable release evaluation summaries, never current mutable score fields.
  const evaluations = await tx.evaluation.findMany({
    where: { release: rel, createdAt: date },
    distinct: ["releaseId"],
    orderBy: { createdAt: "desc" },
    select: { snapshot: true },
  });
  const summaries = evaluations.map(
    (x) =>
      (x.snapshot as { summary?: Record<string, number | null> }).summary ?? {},
  );
  for (const [metric, field] of Object.entries({
    release_readiness_score: "overallReadinessScore",
    release_readiness: "overallReadinessScore",
    business_readiness_score: "businessReadinessScore",
    deployment_confidence_score: "deploymentConfidence",
  }))
    pairs[metric] = [
      avg(
        summaries
          .map((x) => x[field])
          .filter((x): x is number => typeof x === "number"),
      ),
      null,
    ];
  const requirementCount = await tx.requirement.count({
    where: { ...repositoryApp, createdAt: { lt: end } },
  });
  const covered = await tx.requirement.count({
    where: {
      ...repositoryApp,
      createdAt: { lt: end },
      tests: { some: { ...tests } },
    },
  });
  pairs.test_coverage = [covered, requirementCount];
  const regression = { ...results, test: { testingType: "Regression" } };
  pairs.regression_completion = [
    await tx.executionResult.count({ where: { ...regression, ...completed } }),
    await tx.executionResult.count({ where: regression }),
  ];
  const required = await tx.executionResult.findMany({
    where: results,
    select: {
      requiredArtifacts: true,
      evidence: { where: { validated: true }, select: { requirement: true } },
    },
  });
  pairs.required_evidence_completion = [
    required.reduce(
      (n, x) =>
        n +
        x.requiredArtifacts.filter((y) =>
          x.evidence.some((e) => e.requirement === y),
        ).length,
      0,
    ),
    required.reduce((n, x) => n + x.requiredArtifacts.length, 0),
  ];
  const requiredApprovals = await tx.release.aggregate({
    where: rel,
    _sum: { requiredApprovals: true },
  });
  pairs.approval_compliance = [
    await tx.approval.count({
      where: {
        ...governanceApp,
        release: rel,
        status: "Approved",
        decidedAt: { lt: end },
        expiresAt: { gte: end },
      },
    }),
    requiredApprovals._sum.requiredApprovals,
  ];
  pairs.automation_stability = [
    await tx.executionResult.count({
      where: {
        ...results,
        ...completed,
        automationStatus: "Automated",
        flaky: false,
        status: "PASSED",
      },
    }),
    autoDone,
  ];
  pairs.automation_debt = [totalTests - automated, null];
  const adopted = new Set(
    visibleUsage.map(
      (x) => cohort.find((a) => a.id === x.applicationId)!.segmentId,
    ),
  );
  pairs.segment_adoption = [
    adopted.size,
    new Set(cohort.map((x) => x.segmentId)).size,
  ];
  pairs.production_stability_score = [
    successful -
      (await tx.deployment.count({
        where: { ...dep, status: "Succeeded", changeFailure: true },
      })),
    deployments,
  ];
  pairs.post_deployment_stability = pairs.production_stability_score;
  pairs.production_stability = pairs.production_stability_score;
  const resources: Record<string, string[]> = {
    repository: [
      "manual_test_count",
      "automated_test_count",
      "automation_coverage",
      "automation_candidate_count",
      "automation_debt",
      "test_coverage",
    ],
    execution: [
      "test_execution_pass_rate",
      "test_completion",
      "automation_pass_rate",
      "automation_stability",
      "failed_test_count",
      "blocked_test_count",
      "flaky_test_count",
      "average_execution_duration",
      "execution_volume",
      "regression_completion",
      "required_evidence_completion",
    ],
    releases: [
      "quality_gate_pass_rate",
      "quality_gate_failures",
      "releases_at_risk",
      "applications_at_risk",
      "active_releases",
      "release_readiness",
      "release_readiness_score",
      "business_readiness_score",
      "deployment_confidence_score",
    ],
    sprint: ["open_critical_defects", "open_defects"],
    production: [
      "deployment_success_rate",
      "change_failure_rate",
      "deployment_frequency",
      "production_incidents",
      "escaped_defects",
      "rollbacks",
      "availability",
      "error_rate",
      "mttd",
      "mttr",
      "production_validation_success_rate",
      "production_stability_score",
      "post_deployment_stability",
      "production_stability",
    ],
    governance: [
      "waiver_count",
      "risk_acceptance_count",
      "approval_compliance",
    ],
  };
  const unavailable: Record<string, string> = {};
  for (const [resource, keys] of Object.entries(resources)) {
    if (allowed(resource).length !== ids.length)
      for (const k of keys) {
        delete pairs[k];
        unavailable[k] =
          `Independent ${resource} View permission required for the entire cohort.`;
      }
  }
  if (
    allowed("sprint").length !== ids.length ||
    allowed("production").length !== ids.length
  ) {
    delete pairs.defect_escape_rate;
    unavailable.defect_escape_rate =
      "Independent sprint and production View permissions required.";
  }
  // These source records have no authoritative environment or release mapping.
  if (q.environmentId)
    for (const k of [
      ...resources.repository,
      ...resources.releases,
      ...resources.sprint,
      ...resources.production,
      ...resources.governance,
      "defect_escape_rate",
    ]) {
      delete pairs[k];
      unavailable[k] = "Environment filter is unsupported by this provider.";
    }
  if (q.releaseId)
    for (const k of [...resources.sprint, "defect_escape_rate"]) {
      delete pairs[k];
      unavailable[k] = "Release filter is unsupported by defect inventory.";
    }
  if (q.releaseId || q.environmentId)
    for (const k of [
      "active_users",
      "monthly_active_users",
      "feature_usage",
      "test_repository_usage",
      "application_adoption",
      "segment_adoption",
    ]) {
      delete pairs[k];
      unavailable[k] =
        "Usage events do not contain release/environment attribution.";
    }
  const providerDetails: Record<string, Prisma.JsonValue> = {};
  const governanceKeys = [
    "eqe_compliance_score",
    "procedure_adherence",
    "framework_compliance",
    "approval_compliance",
  ];
  if (historical || q.startDate || q.endDate || q.environmentId) {
    for (const k of governanceKeys) {
      delete pairs[k];
      unavailable[k] =
        "Governance compliance is a live provider; historical date/environment filters unsupported.";
    }
  } else if (
    allowed("governance").length === ids.length &&
    allowed("repository").length === ids.length &&
    allowed("execution").length === ids.length &&
    allowed("releases").length === ids.length &&
    ids.length
  ) {
    const summaries = await Promise.all(
      cohort.map((x) =>
        intelligenceSummary(tx, actor, {
          applicationId: x.id,
          ...(q.releaseId ? { releaseId: q.releaseId } : {}),
        }),
      ),
    );
    for (const [k, field] of Object.entries({
      eqe_compliance_score: "eqeComplianceScore",
      procedure_adherence: "procedureAdherence",
      framework_compliance: "frameworkCompliance",
      approval_compliance: "approvalCompliance",
    } as const)) {
      const values = summaries.map((x) => x[field]);
      providerDetails[k] = {
        source: values[0]?.source ?? "Governance",
        numerator: values.every((x) => x.numerator !== null)
          ? values.reduce((n, x) => n + (x.numerator ?? 0), 0)
          : null,
        denominator: values.reduce((n, x) => n + (x.denominator ?? 0), 0),
        obligations: summaries.flatMap((x) => x.eqeComplianceScore.provenance),
      };
      if (k === "eqe_compliance_score")
        pairs[k] = [
          values.every((x) => x.numerator !== null) &&
          values.reduce((n, x) => n + (x.denominator ?? 0), 0) > 0
            ? values.reduce((n, x) => n + (x.numerator ?? 0), 0) /
              values.reduce((n, x) => n + (x.denominator ?? 0), 0)
            : null,
          null,
        ];
      else
        pairs[k] = [
          values.reduce((n, x) => n + (x.numerator ?? 0), 0),
          values.reduce((n, x) => n + (x.denominator ?? 0), 0),
        ];
    }
  } else
    for (const k of governanceKeys) {
      delete pairs[k];
      unavailable[k] =
        "Governance compliance requires independent governance, repository, execution and release View permissions.";
    }
  // Resource readiness uses the actual dependency/test-data readiness provider, not a scalar.
  const mapped = await tx.applicationEnvironment.findMany({
    where: {
      applicationId: { in: ids },
      ...(q.environmentId ? { environmentId: q.environmentId } : {}),
    },
    select: { environmentId: true },
  });
  const environmentIds = [...new Set(mapped.map((x) => x.environmentId))];
  if (historical || q.startDate || q.endDate || q.releaseId)
    unavailable.resource_readiness =
      "Resource readiness is live; historical date/release filters unsupported.";
  else if (
    allowed("environments").length === ids.length &&
    allowed("testdata").length === ids.length &&
    allowed("repository").length === ids.length
  ) {
    let ready = 0,
      visible = true;
    for (const id of environmentIds) {
      const row = await environments.find(tx, actor, id);
      if (
        !row ||
        row.applications.some(
          (m) => !cohort.some((x) => x.id === m.applicationId),
        )
      ) {
        visible = false;
        break;
      }
      // Authorize all transitive mapped sources before the readiness engine reads them.
      const pending = [id],
        visited = new Set<string>();
      let ownerReady = true;
      while (pending.length && visible) {
        const targetId = pending.pop()!;
        if (visited.has(targetId)) continue;
        if (visited.size >= 1000) {
          visible = false;
          break;
        }
        visited.add(targetId);
        const target = await environments.dependency(tx, targetId);
        if (
          !target ||
          target.segmentId !== row.segmentId ||
          !target.applications.length ||
          target.applications.some(
            (m) =>
              !["environments", "testdata", "repository"].every((resource) =>
                can(actor, resource, "View", target.segmentId, m.applicationId),
              ),
          )
        ) {
          visible = false;
          break;
        }
        try {
          const responsible = await currentActor(tx, target.ownerId);
          if (
            target.applications.some(
              (m) =>
                !can(
                  responsible,
                  "environments",
                  "View",
                  target.segmentId,
                  m.applicationId,
                ),
            )
          )
            ownerReady = false;
        } catch (error) {
          if (error instanceof AppError && error.status === 403)
            ownerReady = false;
          else throw error;
        }
        pending.push(...target.dependencies.map((edge) => edge.dependencyId));
      }
      if (!visible) break;
      if (ownerReady && !(await recursiveFindings(tx, row)).length) ready++;
    }
    if (visible) {
      pairs.resource_readiness = [ready, environmentIds.length];
      providerDetails.resource_readiness = {
        source:
          "Live recursive environment/test-data readiness with current responsible-party authority",
        numerator: ready,
        denominator: environmentIds.length,
        environmentIds,
      };
    } else
      unavailable.resource_readiness =
        "All mapped application source grants are required for resource readiness.";
  } else
    unavailable.resource_readiness =
      "Resource readiness requires environments, testdata and repository View permissions.";
  const mutableKeys = [
    ...resources.repository,
    ...resources.sprint,
    "applications_at_risk",
    "releases_at_risk",
    "active_releases",
    "test_coverage",
    "regression_completion",
    "approval_compliance",
    "defect_escape_rate",
  ];
  const historicalUnsupported: Record<string, string> = {};
  if (historical)
    for (const k of resources.execution) {
      delete pairs[k];
      historicalUnsupported[k] =
        "Execution/result source state is mutable; no immutable historical result snapshot provider.";
    }
  if (historical || q.startDate || q.endDate)
    for (const k of mutableKeys) {
      delete pairs[k];
      historicalUnsupported[k] =
        "Mutable inventory has no historical status snapshot; only effective immutable measured inputs can support this window.";
    }
  return {
    providerDetails,
    historicalUnsupported,
    pairs,
    observations: q.releaseId || q.environmentId ? [] : observations,
    releases: allowed("releases").length === ids.length ? releases : [],
    usage: visibleUsage,
    unavailable,
  };
}
