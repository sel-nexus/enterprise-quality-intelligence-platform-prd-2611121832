import { projectGrounding } from "../graph/service";
/** Own PostgreSQL queries, scoped aggregates, permission refresh, leases and atomic history. */
import { Prisma, AgentRun } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import * as s from "./schema";
import { assertTestPolicy } from "../admin/repository";
export type Transaction = Prisma.TransactionClient;
/** Commit business, audit and outbox state together; map integrity conflicts. */
export async function transaction<T>(
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  try {
    return await db.$transaction(work, {
      isolationLevel: "Serializable",
      timeout: 20000,
    });
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2025", "P2034"].includes(e.code)
    )
      throw new AppError(
        409,
        "CONFLICT",
        "Related or concurrent change; reload and retry.",
      );
    throw e;
  }
}
/** Read one consistent authorization/data snapshot without locking sessions.
 * Notes: Read-only MVCC does not queue behind same-session mutations. Writes retain Serializable locks.
 */
export function readTransaction<T>(
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return work(tx);
    },
    { isolationLevel: "RepeatableRead", timeout: 20000 },
  );
}
/** Re-read session, user, scope and grants; lock only for mutation fencing. */
export async function current(
  tx: Transaction,
  a: Pick<Actor, "userId" | "sessionId">,
  lock = true,
): Promise<Actor> {
  if (lock)
    await tx.$queryRaw`SELECT id FROM sessions WHERE id=${a.sessionId}::uuid FOR UPDATE`;
  const session = await tx.session.findFirst({
    where: {
      id: a.sessionId,
      userId: a.userId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
  });
  const user = await tx.user.findUnique({
    where: { id: a.userId },
    include: {
      role: { include: { permissions: true } },
      scopes: {
        include: {
          role: { include: { permissions: true } },
          segment: true,
          application: true,
        },
      },
    },
  });
  if (!session || !user || user.status !== "Active")
    throw new AppError(
      401,
      "SESSION_EXPIRED",
      "Current active session required",
    );
  return {
    userId: user.id,
    sessionId: session.id,
    csrfHash: session.csrfHash,
    platformAdmin: user.role.name === "Platform Administrator",
    permissions: user.role.permissions,
    scopes: user.scopes
      .filter((x) => !x.application || x.application.segmentId === x.segmentId)
      .map((x) => ({
        id: x.id,
        segmentId: x.segmentId,
        segmentName: x.segment.name,
        applicationId: x.applicationId,
        applicationName: x.application?.name ?? null,
        role: x.role.name,
        permissions: x.role.permissions,
      })),
  };
}
/** Scope before counting, including exact feature grants. */
export function scope(
  a: Actor,
  q: Partial<ReturnType<typeof s.filters.parse>> = {},
): Prisma.ApplicationWhereInput {
  const OR = a.scopes
    .filter((x) =>
      can(a, "agents", "View", x.segmentId, x.applicationId ?? undefined),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { id: x.applicationId } : {}),
    }));
  const base =
    a.platformAdmin &&
    a.permissions.some(
      (x) => x.resource === "agents" && x.permission === "View",
    )
      ? {}
      : { OR: OR.length ? OR : [{ id: { in: [] } }] };
  return {
    AND: [
      base,
      ...(q.applicationId ? [{ id: q.applicationId }] : []),
      ...(q.segmentId ? [{ segmentId: q.segmentId }] : []),
    ],
  };
}
/** Resolve only visible configured agents and prompts. */
export function agent(tx: Transaction, a: Actor, id: string) {
  return tx.agent.findFirst({
    where: { id, application: scope(a) },
    include: {
      application: { select: { id: true, segmentId: true, version: true } },
      prompts: { orderBy: { version: "desc" }, take: 100 },
    },
  });
}
/** Lock shared configuration before submissions, edits or acceptance. */
export async function lockAgent(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM agents WHERE id=${id}::uuid FOR UPDATE`;
}
/** Lock and read a visible run with persisted critic and proposal evidence. */
export function run(tx: Transaction, a: Actor, id: string) {
  return tx.agentRun.findFirst({
    where: { id, application: scope(a) },
    include: {
      recommendation: true,
      critics: true,
      criticRun: true,
      agent: true,
      promptVersion: true,
      application: { select: { id: true, segmentId: true, version: true } },
    },
  });
}
/** Read paginated records without loading the full cohort. */
export async function list(
  tx: Transaction,
  a: Actor,
  kind: "agents" | "prompts" | "runs" | "recommendations",
  q: ReturnType<typeof s.filters.parse>,
) {
  const common = {
    skip: (q.page - 1) * q.pageSize,
    take: q.pageSize,
    orderBy: { createdAt: "desc" as const },
  };
  const aw: Prisma.AgentWhereInput = {
    application: scope(a, q),
    ...(q.agentId ? { id: q.agentId } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.q ? { name: { contains: q.q, mode: "insensitive" } } : {}),
  };
  if (kind === "agents") {
    const where = { ...aw, ...(q.status ? { status: q.status } : {}) };
    return {
      items: await tx.agent.findMany({
        ...common,
        where,
        include: { application: { select: { id: true, segmentId: true } } },
      }),
      total: await tx.agent.count({ where }),
    };
  }
  if (kind === "prompts") {
    const where = { agent: aw };
    return {
      items: await tx.promptVersion.findMany({ ...common, where }),
      total: await tx.promptVersion.count({ where }),
    };
  }
  const rw: Prisma.AgentRunWhereInput = {
    application: scope(a, q),
    agent: aw,
    ...(q.status && kind === "runs" ? { status: q.status } : {}),
  };
  if (kind === "runs")
    return {
      items: await tx.agentRun.findMany({
        ...common,
        where: rw,
        include: {
          recommendation: true,
          critics: true,
          criticRun: true,
          application: { select: { id: true, segmentId: true } },
        },
      }),
      total: await tx.agentRun.count({ where: rw }),
    };
  const where = { run: rw, ...(q.status ? { status: q.status } : {}) };
  return {
    items: await tx.recommendation.findMany({
      ...common,
      where,
      include: {
        run: {
          include: {
            critics: true,
            criticRun: true,
            agent: true,
            application: { select: { id: true, segmentId: true } },
          },
        },
      },
    }),
    total: await tx.recommendation.count({ where }),
  };
}
/** Aggregate catalog and page metrics in bounded result sets, never loading source payloads.
 * Notes: Preserve application-level configured counts and lifetime/window cohort semantics.
 */
export async function catalogMetrics(
  tx: Transaction,
  a: Actor,
  q: Partial<ReturnType<typeof s.filters.parse>> = {},
  page: { id: string; applicationId: string }[] = [],
) {
  const apps = await tx.application.findMany({
    where: scope(a, q),
    select: { id: true },
  });
  const ids = apps.map((x) => x.id);
  const visible = ids.length
    ? Prisma.sql`application_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.sql`FALSE`;
  const cohort = q.agentId
    ? Prisma.sql`AND r.agent_id=${q.agentId}::uuid`
    : Prisma.empty;
  const pageIds = page.map((x) => x.id);
  const having = pageIds.length
    ? Prisma.sql`GROUPING(r.agent_id)=1 OR r.agent_id IN (${Prisma.join(pageIds.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.sql`GROUPING(r.agent_id)=1`;
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const week = new Date(today.getTime() - 6 * 86400000),
    prior = new Date(week.getTime() - 7 * 86400000),
    now = new Date();
  const days = Array.from(
    { length: 7 },
    (_, i) => new Date(week.getTime() + i * 86400000),
  );
  const dailyColumns = days.flatMap((start, i) => {
    const end = new Date(start.getTime() + 86400000);
    return [
      Prisma.sql`count(*) FILTER (WHERE r.created_at>=${start} AND r.created_at<${end})::int AS ${Prisma.raw(`"e${i}"`)}`,
      Prisma.sql`count(*) FILTER (WHERE r.status='Completed' AND r.ended_at>=${start} AND r.ended_at<${end})::int AS ${Prisma.raw(`"c${i}"`)}`,
    ];
  });
  type Counts = {
    agent_id: string | null;
    [key: string]: number | string | null;
  };
  const configured = await tx.agent.groupBy({
    by: ["applicationId", "status"],
    where: { application: scope(a, q) },
    _count: true,
  });
  const runs = await tx.$queryRaw<Counts[]>(Prisma.sql`
    SELECT r.agent_id,
      count(*)::int AS submitted,
      count(*) FILTER (WHERE p.version>0)::int AS prompt,
      count(*) FILTER (WHERE r.status='Completed')::int AS completed,
      count(*) FILTER (WHERE r.policy_compliant=true)::int AS compliant,
      count(*) FILTER (WHERE r.status='Completed' AND r.policy_compliant=true)::int AS policy,
      count(*) FILTER (WHERE r.status='Completed' AND cr.run_id IS NOT NULL)::int AS critic,
      count(*) FILTER (WHERE r.created_at>=${today})::int AS today,
      count(*) FILTER (WHERE r.created_at>=${week})::int AS weekly,
      count(*) FILTER (WHERE r.status='Completed' AND r.ended_at>=${today})::int AS tasks,
      COALESCE(sum(cf.n),0)::int AS findings, ${Prisma.join(dailyColumns)}
    FROM agent_runs r JOIN prompt_versions p ON p.id=r.prompt_version_id
    LEFT JOIN agent_critic_runs cr ON cr.run_id=r.id
    LEFT JOIN (SELECT run_id,count(*) AS n FROM critic_findings GROUP BY run_id) cf ON cf.run_id=r.id
    WHERE ${visible} ${cohort}
    GROUP BY GROUPING SETS ((r.agent_id),()) HAVING ${having}`);
  const recs = await tx.$queryRaw<Counts[]>(Prisma.sql`
    SELECT r.agent_id,
      count(*) FILTER (WHERE rec.status IN ('Review','Escalated'))::int AS queue,
      count(*) FILTER (WHERE rec.proposal->'discovery'='true'::jsonb)::int AS discoveries,
      count(*) FILTER (WHERE r.status='Completed')::int AS adoption_total,
      count(*) FILTER (WHERE r.status='Completed' AND rec.status='Accepted')::int AS adopted,
      count(*) FILTER (WHERE rec.status IN ('Accepted','Rejected') AND rec.reviewed_at>=${week} AND rec.reviewed_at<${now})::int AS decisions,
      count(*) FILTER (WHERE rec.status='Accepted' AND rec.reviewed_at>=${week} AND rec.reviewed_at<${now})::int AS accepted,
      count(*) FILTER (WHERE rec.status IN ('Accepted','Rejected') AND rec.reviewed_at>=${prior} AND rec.reviewed_at<${week})::int AS prior_decisions,
      count(*) FILTER (WHERE rec.status='Accepted' AND rec.reviewed_at>=${prior} AND rec.reviewed_at<${week})::int AS prior_accepted
    FROM recommendations rec JOIN agent_runs r ON r.id=rec.run_id
    WHERE ${visible} ${cohort}
    GROUP BY GROUPING SETS ((r.agent_id),()) HAVING ${having}`);
  /** Project counts into the existing public metric contract. */
  function project(id: string | null, applicationId?: string) {
    const run = runs.find((x) => x.agent_id === id),
      rec = recs.find((x) => x.agent_id === id);
    const n = (row: Counts | undefined, key: string) => Number(row?.[key] ?? 0);
    const ratio = (numerator: number, denominator: number) => ({
      value: denominator ? (numerator / denominator) * 100 : null,
      numerator,
      denominator,
    });
    const accuracy = ratio(n(rec, "accepted"), n(rec, "decisions")),
      previous = ratio(n(rec, "prior_accepted"), n(rec, "prior_decisions"));
    const config = configured.filter(
      (x) => !applicationId || x.applicationId === applicationId,
    );
    const compliance = (key: string, formula: string) => ({
      ...ratio(
        n(run, key),
        n(run, key === "prompt" ? "submitted" : "completed"),
      ),
      formula,
      provenance:
        "Persisted AgentRun and AgentCriticRun; current scoped lifetime cohort",
    });
    return {
      configured: config.reduce((sum, x) => sum + x._count, 0),
      active: config
        .filter((x) => x.status === "Active")
        .reduce((sum, x) => sum + x._count, 0),
      executionsToday: n(run, "today"),
      executionsWeekly: n(run, "weekly"),
      tasksCompletedToday: n(run, "tasks"),
      queueDepth: n(rec, "queue"),
      criticFindings: n(run, "findings"),
      autonomousTestDiscoveries: n(rec, "discoveries"),
      accuracy,
      trend: {
        previous: previous.value,
        delta:
          accuracy.value !== null && previous.value !== null
            ? accuracy.value - previous.value
            : null,
      },
      recommendationAdoption: {
        ...ratio(n(rec, "adopted"), n(rec, "adoption_total")),
        formula: "acceptedRecommendations/completedRecommendations",
        provenance: "Persisted scoped lifetime recommendations",
      },
      promptPolicyCompliance: n(run, "compliant"),
      daily: days.map((date, i) => ({
        date: date.toISOString().slice(0, 10),
        executions: n(run, `e${i}`),
        completed: n(run, `c${i}`),
      })),
      compliance: {
        prompt: compliance("prompt", "versionedPromptRuns/submittedRuns"),
        policy: compliance("policy", "compliantCompletedRuns/completedRuns"),
        critic: compliance(
          "critic",
          "separatelyCritiquedCompletedRuns/completedRuns",
        ),
      },
      context:
        "SIMULATED. Accuracy = accepted / (accepted + rejected) in current UTC seven-day window; uncalibrated human acceptance, not model correctness. Discoveries count unreviewed deterministic synthetic proposals, not browser exploration. Adoption uses accepted / all completed recommendations; acceptance uses accepted / final human decisions.",
    };
  }
  return {
    metrics: project(null),
    byAgent: new Map(
      page.map((row) => [row.id, project(row.id, row.applicationId)]),
    ),
  };
}
/** Read scoped aggregate metrics without issuing one query per metric. */
export async function metrics(
  tx: Transaction,
  a: Actor,
  q: Partial<ReturnType<typeof s.filters.parse>> = {},
) {
  return (await catalogMetrics(tx, a, q)).metrics;
}
/** Insert configuration, prompt and leased run rows through named repository operations. */
export const insertAgent = (
  tx: Transaction,
  data: Prisma.AgentUncheckedCreateInput,
) => tx.agent.create({ data });
/** Persist or resolve updateAgent within the caller transaction. */
export const updateAgent = (
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.AgentUncheckedUpdateInput,
) =>
  tx.agent.update({
    where: { id, version },
    data: {
      ...data,
      version: { increment: 1 },
      policyVersion: { increment: 1 },
    },
  });
/** Persist or resolve insertPrompt within the caller transaction. */
export const insertPrompt = (
  tx: Transaction,
  data: Prisma.PromptVersionUncheckedCreateInput,
) => tx.promptVersion.create({ data });
/** Persist or resolve insertRun within the caller transaction. */
export const insertRun = (
  tx: Transaction,
  data: Prisma.AgentRunUncheckedCreateInput,
) => tx.agentRun.create({ data });
/** Persist or resolve updateRun within the caller transaction. */
export const updateRun = (
  tx: Transaction,
  id: string,
  data: Prisma.AgentRunUncheckedUpdateInput,
) =>
  tx.agentRun.update({
    where: { id },
    data: { ...data, version: { increment: 1 } },
  });
/** Persist or resolve insertRecommendation within the caller transaction. */
export const insertRecommendation = (
  tx: Transaction,
  data: Prisma.RecommendationUncheckedCreateInput,
) => tx.recommendation.create({ data });
/** Persist or resolve insertCritic within the caller transaction. */
export const insertCritic = (
  tx: Transaction,
  data: Prisma.CriticFindingUncheckedCreateInput,
) => tx.criticFinding.create({ data });
/** Persist or resolve recommendation within the caller transaction. */
export const recommendation = (tx: Transaction, id: string) =>
  tx.recommendation.findUnique({
    where: { id },
    include: {
      run: { include: { critics: true, agent: true, application: true } },
    },
  });
/** Persist or resolve updateRecommendation within the caller transaction. */
export const updateRecommendation = (
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.RecommendationUncheckedUpdateInput,
) =>
  tx.recommendation.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
/** Append auditable outcomes and durable scoped notification events atomically. */
export async function record(
  tx: Transaction,
  action: string,
  actorId: string,
  entityId: string,
  requestId: string,
  applicationId: string,
  segmentId: string,
  trigger = "Approval Required",
) {
  const audit = await tx.auditEvent.create({
    data: { action, actorId, entityId, requestId },
  });
  const event = await tx.notificationEvent.create({
    data: {
      sourceKey: `agents:${audit.id}`,
      auditId: audit.id,
      applicationId,
      segmentId,
      entityId,
      resource: "agents",
      trigger,
      ...(trigger === "AI Risk Alert" ? { processedAt: new Date() } : {}),
    },
  });
  if (trigger === "AI Risk Alert") {
    const leaders = await tx.user.findMany({
      where: {
        status: "Active",
        scopes: {
          some: {
            segmentId,
            OR: [{ applicationId: null }, { applicationId }],
            role: {
              name: {
                in: [
                  "Quality Engineering Manager",
                  "Director Quality Engineering",
                  "AVP Quality Engineering",
                  "VP Quality Engineering",
                ],
              },
              permissions: {
                some: { resource: "agents", permission: "Approve" },
              },
            },
          },
        },
      },
      include: {
        scopes: { include: { role: { include: { permissions: true } } } },
      },
    });
    for (const leader of leaders) {
      const eligible = leader.scopes.some(
        (x) =>
          x.segmentId === segmentId &&
          (!x.applicationId || x.applicationId === applicationId) &&
          [
            "Quality Engineering Manager",
            "Director Quality Engineering",
            "AVP Quality Engineering",
            "VP Quality Engineering",
          ].includes(x.role.name) &&
          ["View", "Approve"].every((permission) =>
            x.role.permissions.some(
              (p) => p.resource === "agents" && p.permission === permission,
            ),
          ),
      );
      if (eligible)
        await tx.notification.create({
          data: {
            userId: leader.id,
            eventId: event.id,
            segmentId,
            applicationId,
            resource: "agents",
            trigger,
            channel: "InApp",
            deliveryStatus: "Available",
          },
        });
    }
  }
}
/** Resolve an application through the sole persistence boundary. */
export function application(tx: Transaction, id: string) {
  return tx.application.findUnique({ where: { id } });
}
/** Serialize recommendation decisions before loading their immutable proposal. */
export async function lockRecommendation(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM recommendations WHERE id=${id}::uuid FOR UPDATE`;
}
/** Persist a separately identifiable mandatory deterministic critic evaluation. */
export function insertCriticRun(
  tx: Transaction,
  data: Prisma.AgentCriticRunUncheckedCreateInput,
) {
  return tx.agentCriticRun.create({ data });
}
/** Revalidate elapsed session expiry before committing audited outcomes. */
export async function checkSession(tx: Transaction, actorId: string) {
  const session = await tx.session.findFirst({
    where: { id: actorId, revokedAt: null, expiresAt: { gt: new Date() } },
  });
  if (!session)
    throw new AppError(
      401,
      "SESSION_EXPIRED",
      "Active session required at commit",
    );
}
/** Read complete bounded same-application evidence only after independent source grants.
 * Notes: Oversized cohorts fail closed rather than mislabel partial analysis as complete.
 */
export async function evidence(
  tx: Transaction,
  a: Actor,
  app: { id: string; segmentId: string },
) {
  const resources = [
    "repository",
    "execution",
    "releases",
    "production",
    "testdata",
  ];
  const denied = resources.filter(
    (resource) => !can(a, resource, "View", app.segmentId, app.id),
  );
  if (denied.length)
    return {
      tests: [],
      requirements: [],
      defects: [],
      results: [],
      releases: [],
      deployments: [],
      events: [],
      denied,
    };
  const where = { applicationId: app.id },
    take = 1001,
    orderBy = { id: "asc" as const };
  const [tests, requirements, defects, results, releases, deployments, events] =
    await Promise.all([
      tx.testCase.findMany({ where, take, orderBy }),
      tx.requirement.findMany({ where, take, orderBy }),
      tx.defect.findMany({ where, take, orderBy }),
      tx.executionResult.findMany({
        where,
        take,
        orderBy,
        include: {
          execution: {
            select: { environmentId: true, buildNumber: true, simulated: true },
          },
        },
      }),
      tx.release.findMany({ where, take, orderBy }),
      tx.deployment.findMany({ where, take, orderBy }),
      tx.postDeploymentEvent.findMany({ where, take, orderBy }),
    ]);
  if (
    [tests, requirements, defects, results, releases, deployments, events].some(
      (rows) => rows.length > 1000,
    )
  )
    throw new AppError(
      409,
      "EVIDENCE_LIMIT",
      "Evidence cohort exceeds 1000 per source; narrow application scope",
    );
  return {
    tests,
    requirements,
    defects,
    results,
    releases,
    deployments,
    events,
    denied,
  };
}
/** Read measured counts for backward-compatible summary clients. */
export async function facts(tx: Transaction, applicationId: string) {
  return {
    tests: await tx.testCase.count({ where: { applicationId } }),
    requirements: await tx.requirement.count({ where: { applicationId } }),
    defects: await tx.defect.count({ where: { applicationId } }),
    executions: await tx.execution.count({ where: { applicationId } }),
    releases: await tx.release.count({ where: { applicationId } }),
    datasets: await tx.dataSet.count({ where: { applicationId } }),
    deployments: await tx.deployment.count({ where: { applicationId } }),
  };
}
/** Create exactly one human-accepted draft, retaining immutable repository provenance. */
export async function applyDraft(
  tx: Transaction,
  run: AgentRun,
  reviewerId: string,
) {
  const proposal = await tx.recommendation.findUniqueOrThrow({
    where: { runId: run.id },
  });
  const candidate = proposal.proposal as {
    requirementId?: string;
    requirementVersion?: number;
    name?: string;
  };
  const requirement = await tx.requirement.findFirst({
    where: {
      id: candidate.requirementId ?? "00000000-0000-0000-0000-000000000000",
      applicationId: run.applicationId,
    },
  });
  if (!requirement || requirement.version !== candidate.requirementVersion)
    throw new AppError(409, "STALE_EVIDENCE", "Candidate requirement changed");
  await assertTestPolicy(tx, {
    type: "ManualTestCase",
    testingType: "Functional",
  });
  const test = await tx.testCase.create({
    data: {
      code: `AI-${run.id}`,
      name: candidate.name ?? "Human accepted simulated coverage review",
      linkedRequirementId: requirement.id,
      type: "ManualTestCase",
      testingType: "Functional",
      applicationId: run.applicationId,
      ownerId: reviewerId,
      createdById: reviewerId,
      status: "Draft",
      priority: "Medium",
      automationStatus: "Manual",
      framework: "",
      coverageArea: "SIMULATED proposed coverage review",
      portfolio: "Synthetic",
      project: "Synthetic",
      evidenceRequirements: ["Human validated steps and results"],
      tags: ["SIMULATED", "Human accepted proposal"],
    },
  });
  await tx.testVersion.create({
    data: {
      testId: test.id,
      version: 1,
      actorId: reviewerId,
      action: "AgentProposalAccepted",
      reason: "Distinct authorized human accepted draft proposal",
      snapshot: JSON.parse(JSON.stringify(test)),
    },
  });
  return test.id;
}
/** Claim recoverable work with skip-locked row leasing. */
export async function claim(workerId: string, leaseMs: number) {
  return transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM agent_runs WHERE (status='Queued' AND available_at<=now()) OR (status='Running' AND lease_until<now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!rows.length) return null;
    const previous = await tx.agentRun.findUniqueOrThrow({
      where: { id: rows[0].id },
    });
    if (previous.attempts >= previous.maxAttempts) {
      await tx.agentRun.update({
        where: { id: previous.id },
        data: {
          status: "Failed",
          lastError: "Lease attempts exhausted",
          workerId: null,
          leaseUntil: null,
          endedAt: new Date(),
        },
      });
      return null;
    }
    return tx.agentRun.update({
      where: { id: rows[0].id },
      data: {
        status: "Running",
        workerId,
        attempts: { increment: 1 },
        leaseUntil: new Date(Date.now() + leaseMs),
      },
    });
  });
}
/** Fence stale leases before output or retry state changes. */
export async function fence(tx: Transaction, job: AgentRun) {
  await tx.$queryRaw`SELECT id FROM agent_runs WHERE id=${job.id}::uuid FOR UPDATE`;
  const row = await tx.agentRun.findUniqueOrThrow({ where: { id: job.id } });
  if (
    row.status !== "Running" ||
    row.workerId !== job.workerId ||
    row.attempts !== job.attempts ||
    !row.leaseUntil ||
    row.leaseUntil.getTime() <= Date.now()
  )
    throw new AppError(409, "LEASE_LOST", "Worker lease lost");
}

/** Require all original analysis source grants before exposing retained mixed-source evidence.
 * Notes: Stored inference has no field-level source lineage; partial disclosure is unsafe.
 */
export function sourceVisible(
  a: Actor,
  app: { id: string; segmentId: string },
) {
  return [
    "repository",
    "execution",
    "releases",
    "production",
    "testdata",
  ].every((resource) => can(a, resource, "View", app.segmentId, app.id));
}
/** Reproject historical evidence without modifying immutable persisted records.
 * Returns: Governance metadata with mixed-source payloads withheld on current denial.
 */
export async function projectHistory<T>(
  tx: Transaction,
  a: Actor,
  row: T,
  applicationId: string,
): Promise<T> {
  const app = await application(tx, applicationId);
  if (app && sourceVisible(a, app)) return projectGrounding(tx, a, row);
  const withheld =
    "Source evidence withheld: current independent View grants required";
  const payloads = new Set([
    "output",
    "proposal",
    "result",
    "appliedEntityId",
    "confidence",
    "reviewReason",
  ]);
  const text = new Set([
    "input",
    "summary",
    "message",
    "content",
    "reason",
    "lastError",
  ]);
  /** Remove mixed-source JSON and free text while retaining workflow identity and chronology. */
  function redact(value: unknown): unknown {
    if (value === null || typeof value !== "object" || value instanceof Date)
      return value;
    if (Array.isArray(value)) return value.map(redact);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        payloads.has(key)
          ? null
          : text.has(key) && item !== null
            ? withheld
            : redact(item),
      ]),
    );
  }
  return redact(row) as T;
}
