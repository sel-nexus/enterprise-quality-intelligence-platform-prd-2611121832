/** Own scoped execution projections and transactional concurrency boundaries. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import * as schema from "./schema";
export type Transaction = Prisma.TransactionClient;
export const include = {
  datasets: true,
  environment:{select:{id:true,name:true,healthStatus:true,availabilityStatus:true}},
  application: { select: { id: true, name: true, segmentId: true } },
  suite: { select: { id: true, name: true, code: true } },
  actor: { select: { id: true, name: true } },
  results: { include: { evidence: true } },
  evidence: true,
  job: true,
  favorites: true,
} satisfies Prisma.ExecutionInclude;
export type Row = Prisma.ExecutionGetPayload<{ include: typeof include }>;
/** Restrict all reads before aggregation and pagination. */
export function scope(actor: Actor): Prisma.ApplicationWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "execution" && p.permission === "View",
    )
  )
    return {};
  const visibleScopes = actor.scopes
    .filter((s) =>
      can(
        actor,
        "execution",
        "View",
        s.segmentId,
        s.applicationId ?? undefined,
      ),
    )
    .map((s) => ({
      segmentId: s.segmentId,
      ...(s.applicationId ? { id: s.applicationId } : {}),
    }));
  return visibleScopes.length ? { OR: visibleScopes } : { id: { in: [] } };
}
/** Keep business writes atomic and retry only recognized serialization/deadlock failures.
 * Notes: Replay the complete callback in a fresh snapshot, at most three attempts.
 *   Callbacks must keep effects inside the transaction. Business/version errors are never retried.
 */
export async function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(work, { isolationLevel: "Serializable" });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ["P2002", "P2003", "P2025", "P2034"].includes(error.code)
      ) {
        const retry = error.code === "P2034" && attempt < 3;
        // Allow only bounded database identifiers; never log messages, queries or payloads.
        const identifier = (value: unknown) =>
          typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value)
            ? value : null;
        console.warn(JSON.stringify({
          event: "execution_transaction_conflict",
          code: error.code,
          constraint: identifier(error.meta?.constraint ?? error.meta?.field_name),
          target: Array.isArray(error.meta?.target)
            ? error.meta.target.map(identifier).filter(Boolean) : null,
          sqlState: typeof error.meta?.code === "string" && /^[0-9A-Z]{5}$/.test(error.meta.code)
            ? error.meta.code : null,
          attempt,
          retry,
        }));
        if (retry) {
          await new Promise(resolve => setTimeout(resolve, attempt * 10));
          continue;
        }
        throw new AppError(409, "CONFLICT", "Concurrent or duplicate change. Reload and retry.");
      }
      throw error;
    }
  }
}
/** Calculate required completion from matching validated per-result evidence only. */
export function completion(row: Row) {
  const required = row.results.reduce(
    (n, r) => n + r.requiredArtifacts.length,
    0,
  );
  const attached = row.results.reduce(
    (n, r) =>
      n +
      r.requiredArtifacts.filter((a) =>
        r.evidence.some((e) => e.validated && e.requirement === a),
      ).length,
    0,
  );
  return {
    required,
    attached,
    percentage: required ? (100 * attached) / required : null,
  };
}
/** Project personal favorites and safe durable job state without worker internals. */
export function dto(row: Row, actor: Actor) {
  return {
    ...row,
    datasets: undefined,
    datasetIds: row.datasets.map(x => x.datasetId),
    favorites: undefined,
    favorite: row.favorites.some((f) => f.userId === actor.userId),
    job: row.job
      ? {
          id: row.job.id,
          status: row.job.status,
          attempts: row.job.attempts,
          lastError: row.job.lastError,
        }
      : null,
    evidenceCompletion: completion(row),
    logs: row.evidence.filter((e) => e.kind === "Logs"),
    screenshots: row.evidence.filter((e) => e.kind === "Screenshot"),
    videoEvidence: row.evidence.filter((e) => e.kind === "Video"),
    defectsCreated: row.results
      .filter((r) => r.defectId)
      .map((r) => r.defectId),
  };
}

/** Calculate equivalent-window execution metrics from retained snapshots.
 * Notes: Coverage denominator is current active inventory, not a fabricated historical snapshot.
 */
export function metrics(rows: Row[], activeIds: Set<string>) {
  const terminal = rows.filter((x) =>
    ["Passed", "Failed", "Blocked"].includes(x.status),
  );
  const durations = terminal.filter((x) => x.duration != null);
  const results = rows.flatMap((x) => x.results);
  const ratio = (n: number, d: number) => (d ? (100 * n) / d : null);
  return {
    total: rows.length,
    passRate: ratio(
      terminal.filter((x) => x.status === "Passed").length,
      terminal.length,
    ),
    failureRate: ratio(
      terminal.filter((x) => x.status === "Failed").length,
      terminal.length,
    ),
    averageDuration: durations.length
      ? durations.reduce((n, x) => n + x.duration!, 0) / durations.length
      : null,
    defectsFound: new Set(results.map((x) => x.defectId).filter(Boolean)).size,
    testCoverage: ratio(
      new Set(
        results
          .filter((x) => x.status !== "NOT_EXECUTED" && activeIds.has(x.testId))
          .map((x) => x.testId),
      ).size,
      activeIds.size,
    ),
    rerunCount: rows.filter((x) => x.rerunOfId).length,
  };
}

/** Insert same-application immutable test snapshots after the execution exists. */
export async function snapshotResults(
  tx: Prisma.TransactionClient,
  executionId: string,
  tests: {
    id: string;
    applicationId: string;
    version: number;
    code: string;
    name: string;
    automationStatus: string;
    evidenceRequirements: string[];
  }[],
) {
  await tx.executionResult.createMany({
    data: tests.map((t) => ({
      executionId,
      applicationId: t.applicationId,
      testId: t.id,
      testVersion: t.version,
      testKey: t.code,
      testSummary: t.name,
      automationStatus: t.automationStatus,
      requiredArtifacts: t.evidenceRequirements,
    })),
  });
}

/** Build allowlisted filters shared by list and summary. */
export function where(
  actor: Actor,
  q: ReturnType<typeof schema.filters.parse>,
): Prisma.ExecutionWhereInput {
  return {
    application: {
      AND: [scope(actor), ...(q.segmentId ? [{ segmentId: q.segmentId }] : [])],
    },
    ...(q.applicationId ? { applicationId: q.applicationId } : {}),
    ...(q.suiteId ? { suiteId: q.suiteId } : {}),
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
    ...Object.fromEntries(
      ["businessUnit", "vp", "squad"]
        .filter((k) => q[k as keyof typeof q])
        .map((k) => [k, q[k as keyof typeof q]]),
    ),
    ...(q.startDate || q.endDate
      ? { createdAt: { gte: q.startDate, lte: q.endDate } }
      : {}),
  };
}

/** Run a consistent read snapshot or fenced runner unit without remapping runner errors. */
export function unitOfWork<T>(
  work: (tx: Transaction) => Promise<T>,
  isolationLevel: Prisma.TransactionIsolationLevel = "RepeatableRead",
) {
  return db.$transaction(work, { isolationLevel });
}

/** Read an execution only inside the actor’s visible application scope. */
export function findExecution(tx: Transaction, actor: Actor, id: string) {
  return tx.execution.findFirst({
    where: { id, application: scope(actor) },
    include: include,
  });
}

/** Read suite membership and test snapshots for submission validation. */
export function findRunnableSuite(tx: Transaction, suiteId: string) {
  return tx.testSuite.findUnique({
    where: { id: suiteId },
    include: { application: true, memberships: { include: { test: true } } },
  });
}

/** Insert queued metadata in the snapshot and audit transaction. */
export function insertExecution(
  tx: Transaction,
  data: Prisma.ExecutionUncheckedCreateInput,
) {
  return tx.execution.create({ data });
}

/** Fence a source execution change against its expected version. */
export function advanceExecutionVersion(
  tx: Transaction,
  id: string,
  version: number,
) {
  return tx.execution.update({
    where: { id, version },
    data: { version: { increment: 1 } },
  });
}

/** Read the newest 25 scoped builds including persisted result outcomes. */
export function buildHistory(tx: Transaction, actor: Actor, suiteId: string) {
  return tx.execution.findMany({
    where: { suiteId: suiteId, application: scope(actor) },
    orderBy: { createdAt: "desc" },
    take: 25,
    include: { results: true },
  });
}

/** Read at most 1000 scoped historical result statuses for selected tests. */
export function resultHistory(
  tx: Transaction,
  actor: Actor,
  testIds: string[],
) {
  return tx.executionResult.findMany({
    where: {
      testId: { in: testIds },
      execution: { application: scope(actor) },
    },
    orderBy: { createdAt: "desc" },
    take: 1000,
    select: {
      id: true,
      testId: true,
      executionId: true,
      status: true,
      createdAt: true,
    },
  });
}

/** Apply deterministic sorting and pagination after the scoped filter. */
export function pageExecutions(
  tx: Transaction,
  filter: Prisma.ExecutionWhereInput,
  q: ReturnType<typeof schema.filters.parse>,
) {
  return tx.execution.findMany({
    where: filter,
    include: include,
    orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
    skip: (q.page - 1) * q.pageSize,
    take: q.pageSize,
  });
}

/** Count the same scoped inventory used by pagination. */
export function countExecutions(
  tx: Transaction,
  filter: Prisma.ExecutionWhereInput,
) {
  return tx.execution.count({ where: filter });
}

/** Resolve a defect only in the execution’s application. */
export function findApplicationDefect(
  tx: Transaction,
  id: string,
  applicationId: string,
) {
  return tx.defect.findFirst({ where: { id, applicationId } });
}

/** Persist analysis and increment its optimistically checked version. */
export function saveAnalysis(
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.ExecutionResultUncheckedUpdateInput,
) {
  return tx.executionResult.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
}

/** Insert validated reference metadata in the version and audit transaction. */
export function attachEvidence(
  tx: Transaction,
  data: Prisma.EvidenceUncheckedCreateInput,
) {
  return tx.evidence.create({ data });
}

/** Idempotently retain only the selected user’s favorite. */
export function addFavorite(tx: Transaction, id: string, userId: string) {
  return tx.executionFavorite.upsert({
    where: {
      executionId_userId: { executionId: id, userId: userId },
    },
    create: { executionId: id, userId: userId },
    update: {},
  });
}

/** Idempotently remove only the selected user’s favorite. */
export function removeFavorite(tx: Transaction, id: string, userId: string) {
  return tx.executionFavorite.deleteMany({
    where: { executionId: id, userId: userId },
  });
}

/** Read scoped dashboard inputs in chronological order. */
export function summaryExecutions(
  tx: Transaction,
  filter: Prisma.ExecutionWhereInput,
) {
  return tx.execution.findMany({
    where: filter,
    include: include,
    orderBy: { createdAt: "asc" },
  });
}

/** Read current active inventory inside the selected application and segment scope. */
export function activeTests(
  tx: Transaction,
  actor: Actor,
  q: ReturnType<typeof schema.filters.parse>,
) {
  return tx.testCase.findMany({
    where: {
      application: {
        AND: [
          scope(actor),
          ...(q.segmentId ? [{ segmentId: q.segmentId }] : []),
        ],
      },
      ...(q.applicationId ? { applicationId: q.applicationId } : {}),
      status: "Active",
    },
  });
}

/** Read equivalent current and prior UTC windows without the inventory date bounds. */
export function trendExecutions(
  tx: Transaction,
  filter: Prisma.ExecutionWhereInput,
  start: number,
  end: number,
) {
  return tx.execution.findMany({
    where: {
      ...filter,
      createdAt: { gte: new Date(start - 7 * 86400000), lt: new Date(end) },
    },
    include: include,
  });
}

/** Read the newest 30 audits for scoped execution identifiers. */
export function executionLog(tx: Transaction, ids: string[]) {
  return tx.auditEvent.findMany({
    where: { entityId: { in: ids } },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
}

/** Read current actor status, role grants and application scopes for runner authorization. */
export function queuedActor(tx: Transaction, actorId: string) {
  return tx.user.findUnique({
    where: { id: actorId },
    include: {
      role: { include: { permissions: true } },
      scopes: {
        include: {
          role: { include: { permissions: true } },
          application: true,
        },
      },
    },
  });
}

/** Read a persisted execution after the runner lease has been fenced. */
export function runnerExecution(tx: Transaction, id: string) {
  return tx.execution.findUniqueOrThrow({ where: { id }, include });
}

/** Record runner start while retaining the first start time across retries. */
export function startExecution(tx: Transaction, row: Row) {
  return tx.execution.update({
    where: { id: row.id },
    data: {
      status: "In Progress",
      startTime: row.startTime ?? new Date(),
      endTime: null,
      version: { increment: 1 },
    },
  });
}

/** Read only the persisted scenario for the simulated retry decision. */
export function executionScenario(id: string) {
  return db.execution.findUniqueOrThrow({
    where: { id },
    select: { scenario: true },
  });
}

/** Persist a computed runner outcome in the fenced completion transaction. */
export function saveRunnerResult(
  tx: Transaction,
  id: string,
  data: Prisma.ExecutionResultUncheckedUpdateInput,
) {
  return tx.executionResult.update({ where: { id }, data });
}

/** Idempotently insert the simulated runner log reference in the completion transaction. */
export function saveRunnerEvidence(
  tx: Transaction,
  data: Prisma.EvidenceUncheckedCreateInput,
) {
  return tx.evidence.upsert({
    where: {
      executionId_reference: {
        executionId: data.executionId!,
        reference: data.reference,
      },
    },
    create: data,
    update: {},
  });
}

/** Persist terminal execution metadata in the fenced completion transaction. */
export function finishExecution(
  tx: Transaction,
  id: string,
  data: Prisma.ExecutionUncheckedUpdateInput,
) {
  return tx.execution.update({ where: { id }, data });
}

/** Clear the lease and mark durable completion with results and audit. */
export function completeJob(tx: Transaction, id: string) {
  return tx.job.update({
    where: { id: id },
    data: {
      status: "Completed",
      endedAt: new Date(),
      leaseUntil: null,
      lastError: null,
    },
  });
}

/** Insert schedule-specific retry bounds in the occurrence transaction. */
export function insertScheduledJob(tx:Transaction,executionId:string,actorId:string,maxAttempts:number,retryDelayMs:number){return tx.job.create({data:{executionId,actorId,maxAttempts,retryDelayMs}});}


/** Validate release and optional gate links through actual persisted scope. */
export async function releaseLink(tx:Transaction,applicationId:string,releaseId:string|null,gateId:string|null=null){if(!releaseId){if(gateId)throw new AppError(422,"INVALID_REFERENCE","Gate requires release");return;}const row=await tx.release.findUnique({where:{id:releaseId}});if(!row||row.applicationId!==applicationId)throw new AppError(422,"INVALID_REFERENCE","Release must belong to application");if(gateId&&!await tx.gateDefinition.findFirst({where:{id:gateId,releaseId}}))throw new AppError(422,"INVALID_REFERENCE","Gate must belong to release");}
