import * as production from "../production/service";
/** Persist simulation submissions, scoped results and validated evidence with audit. */
import * as testdata from "../testdata/service";
import { planning, executionReady } from "../environments/service";
import * as environments from "../environments/repository";
import { completed, runnerAuthorized } from "../scheduling/service";
import { Job } from "@prisma/client";
import { createHash } from "node:crypto";
import { Actor } from "../../types/contracts";
import { AppError } from "../../middleware/errors";
import { can } from "../identity/service";
import { audit } from "../../platform/audit";
import { enqueue, fence, fail } from "../../platform/jobs";
import * as s from "./schema";
import * as r from "./repository";
/** Require separate visibility and mutation grants. */
function authorize(
  actor: Actor,
  permission: string,
  app: { id: string; segmentId: string },
) {
  if (
    !can(actor, "execution", "View", app.segmentId, app.id) ||
    !can(actor, "execution", permission, app.segmentId, app.id)
  )
    throw new AppError(403, "FORBIDDEN", "Execution scope permission denied.");
}
/** Resolve accessible execution with all persisted result context. */
async function find(tx: r.Transaction, actor: Actor, id: string) {
  s.uuid.parse(id);
  const row = await r.findExecution(tx, actor, id);
  if (!row)
    throw new AppError(
      404,
      "NOT_FOUND",
      "Execution not found in accessible scope.",
    );
  return row;
}
/** Capture a stable runnable suite snapshot and its durable job. */
async function insert(
  tx: r.Transaction,
  actor: Actor,
  data: zInput,
  requestId: string,
  rerunOfId?: string,
) {
  const suite = await r.findRunnableSuite(tx, data.suiteId);
  if (!suite || suite.applicationId !== data.applicationId)
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Suite must belong to the application.",
    );
  authorize(actor, "Execute", suite.application);
  const tests = suite.memberships.map((m) => m.test);
  if (
    !tests.length ||
    tests.length > 1000 ||
    tests.some(
      (t) => t.applicationId !== suite.applicationId || t.status !== "Active",
    )
  )
    throw new AppError(
      409,
      "NOT_RUNNABLE",
      "Suite must contain 1–1000 active same-application tests.",
    );
  const { releaseId, environmentId, reservationId, ...fields } = data;
  await r.releaseLink(tx,data.applicationId,releaseId);
  if(environmentId) await planning(tx,actor,environmentId,data.applicationId);
  const selectedData = await testdata.planning(tx,actor,data.applicationId,environmentId,data.suiteId,data.datasetIds);
  const execution = await r.insertExecution(tx, {
    releaseId,
    environmentId,
    reservationId,
    ...fields,
    datasetIds: selectedData.map(x => x.id),
    actorId: actor.userId,
    segmentId: suite.application.segmentId,
    rerunOfId,
  });
  await r.snapshotResults(tx, execution.id, tests);
  const job = await enqueue(tx, execution.id, actor.userId);
  await audit(tx, "ExecutionQueued", requestId, actor.userId, execution.id);
  return {
    jobId: job.id,
    executionId: execution.id,
    status: "Queued",
    simulated: true,
  };
}
type zInput = ReturnType<typeof s.createSchema.parse> & { reservationId: string | null };
/** Parse the optional environment reservation without broadening unrelated execution fields. */
function submission(raw: unknown): zInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...s.createSchema.parse(raw), reservationId: null };
  const { reservationId, ...fields } = raw as Record<string, unknown>;
  const id = reservationId == null ? null : s.uuid.parse(reservationId);
  const data = s.createSchema.parse(fields);
  if (id && !data.environmentId) throw new AppError(422, "INVALID_REFERENCE", "Reservation requires its linked environment.");
  return { ...data, reservationId: id };
}
/** Queue a validated deterministic simulated execution, never invoke external systems. */
export async function create(actor: Actor, raw: unknown, requestId: string) {
  const data = submission(raw);
  return r.transaction((tx) => insert(tx, actor, data, requestId));
}
/** Re-run a terminal execution with a fresh result snapshot and optimistic source version. */
export async function rerun(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.versionSchema.parse(raw);
  return r.transaction(async (tx) => {
    const row = await find(tx, actor, id);
    authorize(actor, "Execute", row.application);
    if (row.version !== input.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Execution changed. Reload first.",
      );
    if (!["Passed", "Failed", "Blocked"].includes(row.status))
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Only finished executions can be re-run.",
      );
    await r.advanceExecutionVersion(tx, id, input.version);
    const fields = Object.fromEntries(
      Object.keys(s.createSchema.shape)
        
        .map((k) => [k, row[k as keyof typeof row]]),
    );
    return insert(
      tx,
      actor,
      submission({
        ...fields,
        reservationId: row.reservationId,
        scenario: input.scenario ?? row.scenario,
      }),
      requestId,
      id,
    );
  });
}
/** Return execution history, including up to 25 actual builds and per-test history. */
export async function detail(actor: Actor, id: string) {
  return r.unitOfWork(async (tx) => {
    const row = await find(tx, actor, id);
    const builds = await r.buildHistory(tx, actor, row.suiteId);
    const history = await r.resultHistory(
      tx,
      actor,
      row.results.map((x) => x.testId),
    );
    return {
      ...r.dto(row, actor),
      buildHistory: builds.map((b) => ({
        id: b.id,
        buildNumber: b.buildNumber,
        status: b.status,
        passed: b.results.filter((x) => x.status === "PASSED").length,
        failed: b.results.filter((x) => ["FAILED", "ERROR"].includes(x.status))
          .length,
        other: b.results.filter(
          (x) => !["PASSED", "FAILED", "ERROR"].includes(x.status),
        ).length,
      })),
      resultHistory: history,
    };
  });
}
/** Read filtered inventory before pagination, with current durable job state. */
export async function list(actor: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.unitOfWork(async (tx) => {
    const filter = r.where(actor, q);
    return {
      items: (await r.pageExecutions(tx, filter, q)).map((row) =>
        r.dto(row, actor),
      ),
      total: await r.countExecutions(tx, filter),
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}
/** Enforce analysis progression, same-application defect linkage and expected version. */
export async function analysis(
  actor: Actor,
  id: string,
  resultId: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(resultId);
  const data = s.analysisSchema.parse(raw);
  return r.transaction(async (tx) => {
    const row = await find(tx, actor, id);
    authorize(actor, "Edit", row.application);
    const result = row.results.find((x) => x.id === resultId);
    if (!result) throw new AppError(404, "NOT_FOUND", "Result not found.");
    if (result.version !== data.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Result changed. Reload first.",
      );
    if (
      !["FAILED", "ERROR"].includes(result.status) ||
      !(
        {
          "Not Started": ["In Progress"],
          "In Progress": ["Root-caused"],
          "Root-caused": [],
        }[result.analysis] ?? []
      ).includes(data.analysis) ||
      (data.analysis === "Root-caused" && !data.analysisNotes)
    )
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Analysis must progress from Not Started through In Progress to Root-caused with notes.",
      );
    if (
      data.defectId &&
      !(await r.findApplicationDefect(tx, data.defectId, row.applicationId))
    )
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Defect must belong to the execution application.",
      );
    const updated = await r.saveAnalysis(tx, resultId, data.version, data);
    await audit(tx, "ResultAnalysisEdited", requestId, actor.userId, resultId);
    return updated;
  });
}
/** Attach validated inert artifacts; only matching required per-result artifacts count. */
export async function evidence(actor: Actor, raw: unknown, requestId: string) {
  const data = s.evidenceSchema.parse(raw);
  return r.transaction(async (tx) => {
    const row = await find(tx, actor, data.executionId);
    authorize(actor, "Edit", row.application);
    if (row.version !== data.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Execution changed. Reload first.",
      );
    const result = row.results.find((x) => x.id === data.resultId);
    if (
      (data.resultId && !result) ||
      (data.requirement &&
        (!result || !result.requiredArtifacts.includes(data.requirement)))
    )
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Required evidence must match this execution result.",
      );
    const { version, releaseId, gateId, governanceId, ...fields } = data;
    await r.releaseLink(tx,row.applicationId,releaseId,gateId);
    const item = await r.attachEvidence(tx, {
      releaseId, gateId,
      ...fields,
      actorId: actor.userId,
    });
    await r.advanceExecutionVersion(tx, row.id, version);
    await audit(tx, "EvidenceAttached", requestId, actor.userId, item.id);
    return item;
  });
}
/** List evidence only after checking the parent execution scope. */
export async function evidenceList(actor: Actor, raw: unknown) {
  const q = raw;
  const input = await import("zod");
  const data = input.z.object({ executionId: s.uuid }).strict().parse(q);
  const row = await detail(actor, data.executionId);
  return { items: row.evidence };
}
/** Persist only the current user's favorite, with no shared execution mutation. */
export async function favorite(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const { z } = await import("zod");
  const input = z.object({ favorite: z.boolean() }).strict().parse(raw);
  return r.transaction(async (tx) => {
    await find(tx, actor, id);
    if (input.favorite) await r.addFavorite(tx, id, actor.userId);
    else await r.removeFavorite(tx, id, actor.userId);
    await audit(tx, "ExecutionFavoriteChanged", requestId, actor.userId, id);
    return input;
  });
}
/** Derive dashboard metrics from authorized persisted inputs; missing slices remain unavailable. */
export async function summary(actor: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.unitOfWork(async (tx) => {
    const rows = await r.summaryExecutions(tx, r.where(actor, q));
    const tests = await r.activeTests(tx, actor, q);
    const completed = rows.filter((x) =>
      ["Passed", "Failed", "Blocked"].includes(x.status),
    );
    const durations = completed.filter((x) => x.duration != null);
    const required = rows.reduce((n, x) => n + r.completion(x).required, 0),
      attached = rows.reduce((n, x) => n + r.completion(x).attached, 0);
    const results = rows.flatMap((x) => x.results);
    const ratio = (n: number, d: number) => (d ? (100 * n) / d : null);
    // Use seven complete UTC days ending at the selected end day (or today).
    const anchor = new Date(q.endDate ?? Date.now());
    anchor.setUTCHours(0, 0, 0, 0);
    const end = anchor.getTime() + 86400000;
    const start = end - 7 * 86400000;
    const trendRows = await r.trendExecutions(
      tx,
      r.where(actor, { ...q, startDate: undefined, endDate: undefined }),
      start,
      end,
    );
    const activeIds = new Set(tests.map((t) => t.id));
    const current = r.metrics(
      trendRows.filter((x) => x.createdAt.getTime() >= start),
      activeIds,
    );
    const prior = r.metrics(
      trendRows.filter((x) => x.createdAt.getTime() < start),
      activeIds,
    );
    const daily = Array.from({ length: 7 }, (_, i) => {
      const timestamp = start + i * 86400000;
      const group = trendRows.filter(
        (x) =>
          x.createdAt.getTime() >= timestamp &&
          x.createdAt.getTime() < timestamp + 86400000,
      );
      return {
        day: new Date(timestamp).toISOString().slice(0, 10),
        ...r.metrics(group, activeIds),
        failed: group.filter((x) => x.status === "Failed").length,
        flaky: group.flatMap((x) => x.results).filter((x) => x.flaky).length,
      };
    });
    const trends = Object.fromEntries(
      Object.keys(current).map((key) => {
        const k = key as keyof typeof current;
        return [
          key,
          {
            current: current[k],
            prior: prior[k],
            delta:
              current[k] == null || prior[k] == null
                ? null
                : current[k]! - prior[k]!,
            series: daily.map((d) => d[k]),
          },
        ];
      }),
    );
    return {
      total: rows.length,
      counts: Object.fromEntries(
        ["Passed", "Failed", "Blocked", "Queued", "In Progress"].map((key) => [
          key,
          rows.filter((x) => x.status === key).length,
        ]),
      ),
      passRate: ratio(
        completed.filter((x) => x.status === "Passed").length,
        completed.length,
      ),
      failureRate: ratio(
        completed.filter((x) => x.status === "Failed").length,
        completed.length,
      ),
      averageDuration: durations.length
        ? durations.reduce((n, x) => n + x.duration!, 0) / durations.length
        : null,
      rerunCount: rows.filter((x) => x.rerunOfId).length,
      defectsFound: new Set(results.map((x) => x.defectId).filter(Boolean))
        .size,
      testCoverage: ratio(
        new Set(
          results
            .filter((x) => x.status !== "NOT_EXECUTED")
            .map((x) => x.testId)
            .filter((id) => tests.some((t) => t.id === id)),
        ).size,
        tests.length,
      ),
      evidenceCompletion: {
        required,
        attached,
        percentage: ratio(attached, required),
      },
      repository: {
        total: tests.length,
        manual: tests.filter((x) => x.automationStatus === "Manual").length,
        automated: tests.filter((x) => x.automationStatus === "Automated")
          .length,
        types: Object.fromEntries(
          [
            "Functional",
            "API",
            "UI",
            "Integration",
            "Performance",
            "Security",
            "Other",
          ].map((type) => [
            type,
            tests.filter((x) => x.testingType === type).length,
          ]),
        ),
      },
      daily,
      trends,
      trendWindow: {
        start: new Date(start),
        end: new Date(end),
        priorStart: new Date(start - 7 * 86400000),
      },
      recent: rows
        .slice(-10)
        .reverse()
        .map((x) => r.dto(x, actor)),
      queue: rows
        .filter((x) => ["Queued", "In Progress"].includes(x.status))
        .map((x) => r.dto(x, actor)),
      calendar: rows.map((x) => ({
        id: x.id,
        date: x.createdAt,
        name: x.suite.name,
        status: x.status,
      })),
      health: rows.map((x) => ({
        application: x.application.name,
        segmentId: x.segmentId,
        status: x.status,
      })),
      topRisks: rows
        .filter((x) => x.status === "Failed" || x.status === "Blocked")
        .map((x) => ({
          risk: x.failureReason ?? x.status,
          impact: x.status,
          area: x.application.name,
          updatedAt: x.updatedAt,
        })),
      deployments: await production.summary(tx, actor, {applicationId:q.applicationId,segmentId:q.segmentId,startDate:q.startDate,endDate:q.endDate}),
      environmentHealth: {
        status: "Available", reason: "All scoped current resource observations; monitoring simulated",
        items: (await environments.healthInputs(tx, actor, q)).map(x => ({
          id: x.id, name: x.name, type: x.type, health: x.healthStatus, updatedAt: x.updatedAt,
          activeIssues: Array.isArray(x.incidentHistory) ? x.incidentHistory.filter(v => v && typeof v === "object" && !Array.isArray(v) && v.status === "Open").length : 0,
        })),
      },
      log: await r.executionLog(
        tx,
        rows.map((x) => x.id),
      ),
      context:
        "Persisted simulated executions; pass/failure rate uses terminal executions; coverage uses distinct executed active tests; duration in milliseconds.",
    };
  }, "RepeatableRead");
}
/** Revalidate current user grants and scope in the runner transaction, not queued session claims. */
async function workerAuthorized(
  tx: r.Transaction,
  job: Job,
  app: { id: string; segmentId: string },
) {
  const user = await r.queuedActor(tx, job.actorId);
  if (!user || user.status !== "Active")
    throw new AppError(403, "FORBIDDEN", "Queued actor is inactive");
  const grant = (permissions: { resource: string; permission: string }[]) =>
    ["View", "Execute"].every((permission) =>
      permissions.some(
        (p) => p.resource === "execution" && p.permission === permission,
      ),
    );
  if (
    user.role.name === "Platform Administrator" &&
    grant(user.role.permissions)
  )
    return;
  if (
    !user.scopes.some(
      (s) =>
        !["Read Only User", "Auditor", "Vendor Partner"].includes(
          s.role.name,
        ) &&
        s.segmentId === app.segmentId &&
        (!s.applicationId || s.applicationId === app.id) &&
        (!s.application || s.application.segmentId === s.segmentId) &&
        grant(s.role.permissions),
    )
  )
    throw new AppError(
      403,
      "FORBIDDEN",
      "Queued actor no longer has execution permission",
    );
}
/** Execute explicit deterministic scenarios and atomically save result/output/audit and job completion. */
export async function run(job: Job) {
  try {
    await r.unitOfWork(async (tx) => {
      await fence(tx, job);
      const row = await r.runnerExecution(tx, job.executionId);
      if(row.scheduleId) await runnerAuthorized(tx,row.scheduleId);
      await workerAuthorized(tx, job, row.application);
      await executionReady(tx, job.actorId, row.environmentId, row.applicationId, row.reservationId);
      await testdata.runner(tx,job.actorId,row.applicationId,row.environmentId,row.suiteId,row.datasets.map(x => x.datasetId));
      s.scenario.parse(row.scenario);
      await r.startExecution(tx, row);
      await audit(tx, "ExecutionStarted", job.id, job.actorId, row.id);
    }, "ReadCommitted");
    if (
      job.attempts === 1 &&
      (await r.executionScenario(job.executionId)).scenario === "retryOnce"
    )
      throw new Error("Transient simulated runner failure");
    await r.unitOfWork(async (tx) => {
      await fence(tx, job);
      const row = await r.runnerExecution(tx, job.executionId);
      if(row.scheduleId) await runnerAuthorized(tx,row.scheduleId);
      await workerAuthorized(tx, job, row.application);
      await executionReady(tx, job.actorId, row.environmentId, row.applicationId, row.reservationId);
      if (row.scenario === "runnerFailure")
        throw new Error("Simulated runner failure");
      await testdata.runner(tx,job.actorId,row.applicationId,row.environmentId,row.suiteId,row.datasets.map(x => x.datasetId),row.id);
      const failed = ["failed", "flaky"].includes(row.scenario),
        blocked = row.scenario === "blocked";
      for (const [i, result] of row.results.entries()) {
        const status = blocked
          ? "NOT_EXECUTED"
          : failed && i === 0
            ? "FAILED"
            : "PASSED";
        await r.saveRunnerResult(tx, result.id, {
          status,
          duration: blocked ? null : 1000 + i * 100,
          flaky: row.scenario === "flaky" && i === 0,
          errorDescription:
            status === "FAILED" ? "Simulated assertion mismatch" : null,
          report: `https://simulation.example/executions/${row.id}/${result.id}.json`,
          version: { increment: 1 },
        });
      }
      const duration = blocked
        ? 0
        : row.results.reduce((n, _, i) => n + 1000 + i * 100, 0);
      const body = `Simulation ${row.scenario}: ${row.results.length} tests`;
      await r.saveRunnerEvidence(tx, {
        executionId: row.id,
        actorId: job.actorId,
        kind: "Logs",
        reference: `https://simulation.example/executions/${row.id}/runner.log`,
        title: body,
        mediaType: "text/plain",
        checksum: createHash("sha256").update(body).digest("hex"),
        sizeBytes: Buffer.byteLength(body),
      });
      await r.finishExecution(tx, row.id, {
        status: blocked ? "Blocked" : failed ? "Failed" : "Passed",
        duration,
        endTime: new Date(),
        failureReason: blocked
          ? "Simulated environment block"
          : failed
            ? "Simulated assertion mismatch"
            : null,
        aiFailureAnalysis: failed
          ? "Simulated, uncalibrated: assertion differs from expected fixture"
          : null,
        recommendedRemediation: failed
          ? "Review the expected synthetic fixture before re-running"
          : null,
        version: { increment: 1 },
      });
      await completed(tx,row.id,blocked ? "Blocked" : failed ? "Failed" : "Passed");
      await r.completeJob(tx, job.id);
      await audit(tx, "ExecutionCompleted", job.id, job.actorId, row.id);
    }, "ReadCommitted");
  } catch (error) {
    if (error instanceof AppError && error.code === "LEASE_LOST") return;
    await fail(
      job,
      error instanceof AppError ? error.message : "Simulated runner failure",
      error instanceof AppError,
    );
  }
}
