/** Enforce scoped schedule lifecycle, calendar recurrence and data-defined automation metrics. */
import * as testdata from "../testdata/service";
import { planning } from "../environments/service";
import { Actor } from "../../types/contracts";
import { Schedule } from "@prisma/client";
import { AppError } from "../../middleware/errors";
import { can } from "../identity/service";
import { audit } from "../../platform/audit";
import * as e from "../execution/repository";
import * as s from "./schema";
import * as r from "./repository";
/** Require separate View and requested action grants. */
function authorize(
  actor: Actor,
  permission: string,
  app: { id: string; segmentId: string },
) {
  if (
    !can(actor, "scheduling", "View", app.segmentId, app.id) ||
    !can(actor, "scheduling", permission, app.segmentId, app.id)
  )
    throw new AppError(403, "FORBIDDEN", "Schedule permission denied.");
}
/** Rebuild current persisted worker authority, excluding forbidden roles. */
async function currentActor(tx: r.Transaction, id: string): Promise<Actor> {
  const user = await e.queuedActor(tx, id);
  if (!user || user.status !== "Active")
    throw new AppError(403, "FORBIDDEN", "Schedule owner is inactive.");
  return {
    userId: id,
    sessionId: "worker",
    csrfHash: "",
    platformAdmin: user.role.name === "Platform Administrator",
    permissions: user.role.permissions,
    scopes: user.scopes
      .filter(
        (x) =>
          !["Read Only User", "Auditor", "Vendor Partner"].includes(
            x.role.name,
          ) &&
          (!x.application || x.application.segmentId === x.segmentId),
      )
      .map((x) => ({
        id: x.id,
        segmentId: x.segmentId,
        segmentName: "",
        applicationId: x.applicationId,
        applicationName: null,
        role: x.role.name,
        permissions: x.role.permissions,
      })),
  };
}
/** Convert an instant into timezone wall-clock components without locale parsing. */
function parts(date: Date, zone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
}
/** Advance local calendar recurrence; skip nonexistent DST times and choose earliest repeated instant.
 * Notes: Hourly is elapsed time. Daily/weekly keep start wall time, including milliseconds.
 */
export function nextOccurrence(
  schedule: Pick<Schedule, "frequency" | "timezone" | "startTime" | "endTime">,
  after: Date,
): Date | null {
  if (schedule.frequency === "Once") return null;
  if (schedule.frequency === "Hourly") {
    const d = new Date(after.getTime() + 3600000);
    return schedule.endTime && d > schedule.endTime ? null : d;
  }
  const step = schedule.frequency === "Weekly" ? 7 : 1;
  let wall = parts(after, schedule.timezone);
  const start = parts(schedule.startTime, schedule.timezone);
  const clock = ((start % 86400000) + 86400000) % 86400000;
  for (let day = 0; day < 370; day++) {
    wall = Math.floor(wall / 86400000) * 86400000 + step * 86400000 + clock;
    const candidates: Date[] = [];
    for (let offset = -14 * 60; offset <= 14 * 60; offset += 15) {
      const d = new Date(
        wall + offset * 60000 + schedule.startTime.getUTCMilliseconds(),
      );
      if (parts(d, schedule.timezone) === wall && d > after) candidates.push(d);
    }
    if (candidates.length) {
      const d = candidates.sort((a, b) => +a - +b)[0];
      return schedule.endTime && d > schedule.endTime ? null : d;
    }
  }
  throw new AppError(422, "TIME_RANGE", "Cannot resolve recurrence.");
}
/** Select first unexpired recurrence while deliberately skipping missed paused occurrences. */
function upcoming(
  row: Pick<Schedule, "frequency" | "timezone" | "startTime" | "endTime">,
  now: Date,
) {
  let d: Date | null = row.startTime;
  let n = 0;
  while (d && d < now) {
    d = nextOccurrence(row, d);
    if (++n > 100000)
      throw new AppError(422, "TIME_RANGE", "Start is too far in the past.");
  }
  return d;
}
/** Validate full time bounds and current suite/owner references before persistence. */
async function validate(
  tx: r.Transaction,
  actor: Actor,
  data: ReturnType<typeof s.fields.parse>,
  permission: string,
) {
  if (data.endTime && data.endTime <= data.startTime)
    throw new AppError(422, "TIME_RANGE", "End must follow start.");
  const suite = await e.findRunnableSuite(tx, data.suiteId);
  if (!suite || suite.applicationId !== data.applicationId)
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Suite must belong to application.",
    );
  authorize(actor, permission, suite.application);
  if(data.environmentId) await planning(tx,actor,data.environmentId,data.applicationId);
  await testdata.planning(tx,actor,data.applicationId,data.environmentId,data.suiteId,data.datasetIds);
  const owner = await currentActor(tx, data.ownerId);
  authorize(owner, "Execute", suite.application);
  if (
    !can(
      owner,
      "execution",
      "Execute",
      suite.application.segmentId,
      suite.applicationId,
    )
  )
    throw new AppError(
      422,
      "INVALID_OWNER",
      "Owner needs execution authority.",
    );
  return suite;
}
/** Create a schedule with a future first occurrence and transactionally retained audit. */
export async function create(actor: Actor, raw: unknown, requestId: string) {
  const data = s.createSchema.parse(raw);
  if (data.startTime < new Date())
    throw new AppError(422, "TIME_RANGE", "Start must not be in the past.");
  return r.transaction(async (tx) => {
    await validate(tx, actor, data, "Create");
    const row = await r.insert(tx, { ...data, nextRun: data.startTime });
    await audit(tx, "ScheduleCreated", requestId, actor.userId, row.id);
    return row;
  });
}
/** Read paginated schedules with scope applied before count. */
export function list(actor: Actor, raw: unknown) {
  return r.list(actor, s.filters.parse(raw));
}
/** Find and lock accessible current version. */
async function find(
  tx: r.Transaction,
  actor: Actor,
  id: string,
  version: number,
) {
  s.uuid.parse(id);
  await r.lock(tx, id);
  const row = await r.find(tx, actor, id);
  if (!row) throw new AppError(404, "NOT_FOUND", "Schedule not found.");
  if (row.version !== version)
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      "Schedule changed. Reload first.",
    );
  return row;
}
/** Persist partial edits after merged full-contract validation. */
export async function patch(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.patchSchema.parse(raw);
  return r.transaction(async (tx) => {
    const row = await find(tx, actor, id, input.version);
    const data = s.fields.parse({
      ...Object.fromEntries(
        Object.keys(s.fields.shape).map((k) => [k, row[k as keyof typeof row]]),
      ),
      ...Object.fromEntries(
        Object.entries(input).filter(([k]) => k !== "version"),
      ),
      startTime: input.startTime?.toISOString() ?? row.startTime.toISOString(),
      endTime:
        input.endTime === null
          ? null
          : (input.endTime?.toISOString() ??
            row.endTime?.toISOString() ??
            null),
    });
    if (
      row.executions.length &&
      (data.applicationId !== row.applicationId ||
        data.suiteId !== row.suiteId ||
        data.ownerId !== row.ownerId)
    )
      throw new AppError(
        409,
        "HISTORY_RETAINED",
        "History scope and owner cannot change.",
      );
    await validate(tx, actor, data, "Edit");
    const updated = await r.save(tx, id, input.version, {
      ...data,
      nextRun: row.status === "Active" ? upcoming(data, new Date()) : null,
    });
    await audit(tx, "ScheduleEdited", requestId, actor.userId, id);
    return updated;
  });
}
/** Delete only schedules without retained execution history. */
export async function remove(
  actor: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.versionSchema.parse(raw);
  return r.transaction(async (tx) => {
    const row = await find(tx, actor, id, input.version);
    authorize(actor, "Delete", row.application);
    if (row.executions.length)
      throw new AppError(
        409,
        "HISTORY_RETAINED",
        "Disable schedules with execution history instead.",
      );
    await r.remove(tx, id, input.version);
    await audit(tx, "ScheduleDeleted", requestId, actor.userId, id);
  });
}
/** Queue one durable occurrence with immutable test snapshots under the schedule row lock. */
async function queue(
  tx: r.Transaction,
  row: r.Row,
  actor: Actor,
  when: Date,
  requestId: string,
) {
  authorize(actor, "Execute", row.application);
  const owner = await currentActor(tx, row.ownerId);
  authorize(owner, "Execute", row.application);
  const suite = await e.findRunnableSuite(tx, row.suiteId);
  if (
    !suite ||
    suite.applicationId !== row.applicationId ||
    !suite.memberships.length ||
    suite.memberships.length > 1000 ||
    suite.memberships.some(
      (m) =>
        m.test.status !== "Active" ||
        m.test.applicationId !== row.applicationId,
    )
  )
    throw new AppError(
      409,
      "NOT_RUNNABLE",
      "Suite needs active same-application tests.",
    );
  if (
    !can(
      owner,
      "execution",
      "View",
      row.application.segmentId,
      row.applicationId,
    ) ||
    !can(
      owner,
      "execution",
      "Execute",
      row.application.segmentId,
      row.applicationId,
    )
  )
    throw new AppError(403, "FORBIDDEN", "Owner execution grant revoked.");
  if(row.environmentId) await planning(tx,owner,row.environmentId,row.applicationId);
  await testdata.planning(tx,owner,row.applicationId,row.environmentId,row.suiteId,row.datasets.map(x => x.datasetId));
  const execution = await e.insertExecution(tx, {
    datasetIds:row.datasets.map(x => x.datasetId),
    environmentId:row.environmentId,
    suiteId: row.suiteId,
    applicationId: row.applicationId,
    segmentId: row.application.segmentId,
    actorId: row.ownerId,
    scheduleId: row.id,
    scheduledFor: when,
    triggerType: row.triggerType,
    browser: "None",
    testingType: "",
    businessUnit: "",
    vp: "",
    squad: "",
    buildNumber: when.toISOString(),
    commitId: "",
    description: `Scheduled simulation in ${row.environment}`,
    scenario: row.scenario,
  });
  await e.snapshotResults(
    tx,
    execution.id,
    suite.memberships.map((m) => m.test),
  );
  const job = await insertJob(tx, execution.id, row);
  await r.save(tx, row.id, row.version, {
    lastRun: when,
    nextRun: nextOccurrence(row, when),
  });
  await audit(tx, "ScheduleRunQueued", requestId, actor.userId, row.id);
  return {
    executionId: execution.id,
    jobId: job.id,
    status: "Queued",
    simulated: true,
  };
}
/** Insert bounded schedule-specific retry policy through the execution repository. */
function insertJob(tx: r.Transaction, executionId: string, row: r.Row) {
  return e.insertScheduledJob(
    tx,
    executionId,
    row.ownerId,
    row.retryLimit + 1,
    row.retryDelayMs,
  );
}
/** Enforce valid lifecycle actions, time bounds and optimistic versions. */
export async function action(
  actor: Actor,
  id: string,
  operation: "pause" | "resume" | "disable" | "run",
  raw: unknown,
  requestId: string,
) {
  const input = s.versionSchema.parse(raw);
  return r.transaction(async (tx) => {
    const row = await find(tx, actor, id, input.version);
    authorize(actor, operation === "run" ? "Execute" : "Edit", row.application);
    if (operation === "run") {
      if (
        row.status !== "Active" ||
        new Date() < row.startTime ||
        (row.endTime && new Date() > row.endTime)
      )
        throw new AppError(
          409,
          "INVALID_TRANSITION",
          "Only active schedules within their time bounds can run.",
        );
      return queue(tx, row, actor, new Date(), requestId);
    }
    const target = { pause: "Paused", resume: "Active", disable: "Disabled" }[
      operation
    ];
    if (
      row.status === "Disabled" ||
      (operation === "pause" && row.status !== "Active") ||
      (operation === "resume" && row.status !== "Paused")
    )
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Invalid schedule transition.",
      );
    const nextRun = operation === "resume" ? upcoming(row, new Date()) : null;
    if (operation === "resume" && !nextRun)
      throw new AppError(
        409,
        "TIME_RANGE",
        "Schedule has no future occurrence.",
      );
    const updated = await r.save(tx, id, row.version, {
      status: target,
      nextRun,
    });
    await audit(tx, `Schedule${operation}`, requestId, actor.userId, id);
    return updated;
  });
}
/** Claim and enqueue at most one due occurrence; authorization failures disable and audit instead. */
export async function scanDue(now = new Date()) {
  return r.transaction(async (tx) => {
    const ids = await r.due(tx, now);
    if (!ids.length) return null;
    const row = await r.claimed(tx, ids[0].id);
    try {
      const actor = await currentActor(tx, row.ownerId);
      if (row.endTime && now > row.endTime) {
        await r.save(tx, row.id, row.version, { nextRun: null });
        return null;
      }
      return await queue(
        tx,
        row,
        actor,
        row.nextRun!,
        `due:${row.id}:${row.nextRun!.toISOString()}`,
      );
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await r.save(tx, row.id, row.version, {
        status: "Disabled",
        nextRun: null,
      });
      await audit(
        tx,
        "ScheduleAuthorizationOrSuiteRejected",
        row.id,
        row.ownerId,
        row.id,
      );
      return null;
    }
  });
}
/** Apply terminal failure handling and persist modeled notification channels idempotently. */
export async function completed(
  tx: r.Transaction,
  executionId: string,
  status: string,
) {
  const row = await e.runnerExecution(tx, executionId);
  if (!row.scheduleId) return;
  await r.lock(tx, row.scheduleId);
  const schedule = await r.claimed(tx, row.scheduleId);
  const event = status === "Passed" ? "Completed" : "Failed";
  if (schedule.notificationRules.includes(event))
    for (const channel of schedule.notificationRules.filter(
      (x) => !["Completed", "Failed"].includes(x),
    ))
      await r.notify(tx, schedule.id, row.id, channel, event);
  if (
    event === "Failed" &&
    schedule.status === "Active" &&
    schedule.failureHandling !== "Continue"
  )
    await r.save(tx, schedule.id, schedule.version, {
      status: schedule.failureHandling === "Pause" ? "Paused" : "Disabled",
      nextRun: null,
    });
  await audit(tx, "ScheduleOutcomeApplied", row.id, row.actorId, schedule.id);
}
/** Calculate metrics with explicit denominators and unavailable financial inputs. */
export async function summary(actor: Actor, raw: unknown) {
  const q = s.summaryFilters.parse(raw);
  const input = await r.automationInputs(actor, q);
  const active = input.tests.filter((t) => t.status === "Active");
  const automated = active.filter((t) => t.automationStatus === "Automated");
  const manual = active.filter((t) => t.automationStatus === "Manual");
  const eligible = active.filter((t) =>
    ["Automated", "Manual"].includes(t.automationStatus),
  );
  const results = input.results.filter(
    (x) =>
      x.automationStatus === "Automated" &&
      (!q.startDate || x.execution.createdAt >= q.startDate) &&
      (!q.endDate || x.execution.createdAt <= q.endDate),
  );
  const measured = results.filter((x) =>
    ["PASSED", "FAILED", "ERROR"].includes(x.status),
  );
  const passed = measured.filter((x) => x.status === "PASSED").length;
  const failed = measured.length - passed;
  const flaky = new Set(measured.filter((x) => x.flaky).map((x) => x.testId))
    .size;
  const ratio = (n: number, d: number) => (d ? (100 * n) / d : null);
  const metric = (n: number, d: number, definition: string) => ({
    value: ratio(n, d),
    numerator: n,
    denominator: d,
    definition,
  });
  const end = q.endDate ?? new Date();
  const durationTrend = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(+end - (6 - i) * 86400000).toISOString().slice(0, 10);
    const values = results.filter(
      (x) =>
        x.execution.createdAt.toISOString().slice(0, 10) === day &&
        x.duration != null &&
        x.status !== "NOT_EXECUTED",
    );
    return {
      day,
      value: values.length
        ? values.reduce((n, x) => n + x.duration!, 0) / values.length
        : null,
      count: values.length,
    };
  });
  const frameworks = [...new Set(automated.map((t) => t.framework))].map(
    (framework) => {
      const items = measured.filter((x) => x.test.framework === framework);
      return {
        framework,
        ...metric(
          items.filter((x) => x.status === "PASSED" && !x.flaky).length,
          items.length,
          "Non-flaky passed automated results / measured automated results",
        ),
      };
    },
  );
  const candidates = manual
    .map((t) => ({
      id: t.id,
      name: t.name,
      priority: t.priority,
      reason: "Active eligible manual test",
    }))
    .sort(
      (a, b) =>
        ["High", "Medium", "Low"].indexOf(a.priority) -
          ["High", "Medium", "Low"].indexOf(b.priority) ||
        a.name.localeCompare(b.name),
    );
  const generated = automated.filter(
    (t) => t.type === "AiGeneratedTest",
  ).length;
  return {
    automationCoverage: metric(
      automated.length,
      eligible.length,
      "Active automated / active eligible (automated + manual) tests",
    ),
    automatedTestCount: automated.length,
    manualTestCount: manual.length,
    automationPassRate: metric(
      passed,
      measured.length,
      "PASSED / measured automated results (PASSED, FAILED, ERROR)",
    ),
    automationFailureRate: metric(
      failed,
      measured.length,
      "FAILED + ERROR / measured automated results",
    ),
    automationStability: metric(
      measured.filter((x) => x.status === "PASSED" && !x.flaky).length,
      measured.length,
      "Non-flaky PASSED / measured automated results",
    ),
    flakyTestCount: flaky,
    frameworkHealth: frameworks,
    automationDebt: {
      value: manual.length,
      definition:
        "Active eligible manual test backlog count; not financial debt",
    },
    automationROI: {
      value: null,
      status: "Unavailable",
      definition:
        "(Measured benefit - measured cost) / measured cost; cost and benefit observations unavailable",
    },
    executionDurationTrend: durationTrend,
    automationGrowth: {
      value: null,
      status: "Unavailable",
      definition:
        "Net automated inventory change requires historical automation-status snapshots; creation dates alone are not conversions",
    },
    aiGeneratedAutomation: metric(
      generated,
      automated.length,
      "AI-generated automated / active automated tests",
    ),
    automationCandidates: candidates,
    recommendedNextAutomations: candidates.slice(0, 5),
    definitions: {
      source:
        "Current PostgreSQL inventory and immutable execution result snapshots",
      window: { start: q.startDate ?? null, end },
      excluded: active.length - eligible.length,
      notExecuted: results.length - measured.length,
    },
    details: measured.map((x) => ({
      testId: x.testId,
      executionId: x.executionId,
      status: x.status,
      flaky: x.flaky,
      duration: x.duration,
      framework: x.test.framework,
    })),
  };
}

/** Revalidate schedule owner grants at actual runner start and completion. */
export async function runnerAuthorized(tx: r.Transaction, scheduleId: string) {
  await r.lock(tx, scheduleId);
  const row = await r.claimed(tx, scheduleId);
  if (row.status !== "Active" || (row.endTime && new Date() > row.endTime))
    throw new AppError(
      403,
      "FORBIDDEN",
      "Schedule paused, disabled or expired.",
    );
  authorize(await currentActor(tx, row.ownerId), "Execute", row.application);
}
