/** Enforce production chronology, reference integrity and traceable feedback. */
import { Deployment, PostDeploymentEvent, Lesson } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as r from "./repository";
import * as s from "./schema";
/** Require both visibility and action in the application. */
export function authorize(
  a: Actor,
  action: string,
  app: { id: string; segmentId: string },
  resource = "production",
) {
  if (
    !can(a, resource, "View", app.segmentId, app.id) ||
    !can(a, resource, action, app.segmentId, app.id)
  )
    throw new AppError(403, "FORBIDDEN", "Production scope permission denied.");
}
/** Resolve scoped records before mutation or projection. */
async function find(tx: r.Transaction, a: Actor, k: s.Kind, id: string) {
  s.uuid.parse(id);
  const row = await r.find(tx, a, k, id);
  if (!row)
    throw new AppError(404, "NOT_FOUND", "Production record not found.");
  return row;
}
/** Check measured instants against deployment and present boundaries. */
export function chronology(
  start: Date,
  values: (string | null)[],
  now = new Date(),
) {
  let last = start;
  for (const value of values) {
    if (!value) continue;
    const time = new Date(value);
    if (time < last || time > now)
      throw new AppError(
        422,
        "TIME_RANGE",
        "Observations must follow deployment, detection and occurrence, and cannot be future dated.",
      );
    last = time;
  }
}
/** Validate rollback, monitoring and test links. */
async function validateDeployment(
  tx: r.Transaction,
  a: Actor,
  d: ReturnType<typeof s.deployment.parse>,
  action = "Create",
) {
  const app = await r.application(tx, d.applicationId);
  if (!app)
    throw new AppError(422, "INVALID_REFERENCE", "Application missing.");
  authorize(a, action, app);
  const release = await r.release(tx, d.releaseId);
  if (
    !release ||
    release.applicationId !== app.id ||
    release.segmentId !== app.segmentId
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Release must belong to application.",
    );
  chronology(new Date(d.deployedAt), [d.deployedAt, d.rollbackAt]);
  if (
    d.rollback !== !!d.rollbackAt ||
    d.rollback !== (d.status === "RolledBack") ||
    (d.rollback && !d.changeFailure) ||
    (d.status === "Failed" && !d.changeFailure)
  )
    throw new AppError(
      422,
      "ROLLBACK",
      "Rollback requires timestamp, rolled-back status and change failure.",
    );
  for (const x of d.syntheticMonitoringResults) {
    chronology(new Date(d.deployedAt), [x.observedAt]);
    if (x.testId) {
      const test = await r.test(tx, x.testId);
      if (!test || test.applicationId !== app.id)
        throw new AppError(
          422,
          "INVALID_REFERENCE",
          "Synthetic test must belong to application.",
        );
      authorize(a, "View", app, "repository");
    }
  }
  for (const x of d.observabilityAlerts)
    chronology(new Date(d.deployedAt), [x.observedAt]);
  return app;
}
/** Validate event chronology, incident and actual test activity references. */
async function validateEvent(
  tx: r.Transaction,
  a: Actor,
  d: ReturnType<typeof s.event.parse>,
  parent: Deployment,
) {
  chronology(parent.deployedAt, [d.occurredAt, d.detectedAt, d.resolvedAt]);
  if ((d.status === "Resolved") !== !!d.resolvedAt)
    throw new AppError(
      422,
      "TIME_RANGE",
      "Resolved status requires resolution time; open status forbids it.",
    );
  if (d.kind !== "Validation" && d.validationStatus !== "Pending")
    throw new AppError(
      422,
      "VALIDATION",
      "Only validation events have validation outcomes.",
    );
  const app = (await r.application(tx, parent.applicationId))!;
  if (d.testId) {
    authorize(a, "View", app, "repository");
    const test = await r.test(tx, d.testId);
    if (!test || test.applicationId !== parent.applicationId)
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Test must belong to deployment application.",
      );
  }
  if (d.executionId) {
    authorize(a, "View", app, "execution");
    const run = await r.execution(tx, d.executionId);
    if (
      !run ||
      run.applicationId !== parent.applicationId ||
      run.releaseId !== parent.releaseId ||
      (d.testId && !run.results.some((x) => x.testId === d.testId))
    )
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Execution must match release and linked test.",
      );
  }
  if (d.incidentId) {
    const incident = (await find(
      tx,
      a,
      "events",
      d.incidentId,
    )) as PostDeploymentEvent;
    if (incident.kind !== "Incident" || incident.deploymentId !== parent.id)
      throw new AppError(
        422,
        "INVALID_REFERENCE",
        "Incident must belong to deployment.",
      );
  }
}
/** Create production records and audit atomically; DB triggers capture notifications. */
export async function create(
  a: Actor,
  k: s.Kind,
  raw: unknown,
  requestId: string,
) {
  return r.transaction(async (tx) => {
    if (k === "deployments") {
      const d = s.deployment.parse(raw);
      await validateDeployment(tx, a, d);
      const row = await r.insertDeployment(tx, {
        ...d,
        deployedAt: new Date(d.deployedAt),
        rollbackAt: d.rollbackAt ? new Date(d.rollbackAt) : null,
      });
      await audit(tx, "DeploymentCreated", requestId, a.userId, row.id);
      return row;
    }
    const d = k === "events" ? s.event.parse(raw) : s.lesson.parse(raw);
    await r.lock(tx, "deployments", d.deploymentId);
    const parent = (await find(
      tx,
      a,
      "deployments",
      d.deploymentId,
    )) as Deployment;
    const app = (await r.application(tx, parent.applicationId))!;
    authorize(a, "Create", app);
    let row;
    if (k === "events") {
      const v = s.event.parse(d);
      await validateEvent(tx, a, v, parent);
      row = await r.insertEvent(tx, {
        ...v,
        applicationId: parent.applicationId,
        releaseId: parent.releaseId,
        occurredAt: new Date(v.occurredAt),
        detectedAt: new Date(v.detectedAt),
        resolvedAt: v.resolvedAt ? new Date(v.resolvedAt) : null,
      });
    } else {
      const v = s.lesson.parse(d);
      chronology(parent.deployedAt, [v.learnedAt]);
      if (v.eventId) {
        const event = (await find(
          tx,
          a,
          "events",
          v.eventId,
        )) as PostDeploymentEvent;
        if (
          event.deploymentId !== parent.id ||
          event.occurredAt > new Date(v.learnedAt)
        )
          throw new AppError(
            422,
            "INVALID_REFERENCE",
            "Lesson must follow its same-deployment event.",
          );
      }
      row = await r.insertLesson(tx, {
        ...v,
        applicationId: parent.applicationId,
        releaseId: parent.releaseId,
        learnedAt: new Date(v.learnedAt),
      });
    }
    await audit(
      tx,
      k === "events" ? "ProductionEventCreated" : "LessonCreated",
      requestId,
      a.userId,
      row.id,
    );
    return row;
  });
}
/** Read current production context in the caller's snapshot. */
export async function summary(
  tx: r.Transaction,
  a: Actor,
  q: Partial<ReturnType<typeof s.filters.parse>>,
) {
  const items = await r.inputs(tx, a, q);
  return {
    status: (await r.aggregates(tx,a,q)).deployments ? "Available" : "Unavailable",
    simulated: true,
    items: await project(tx,a,items),
    metrics: await r.aggregates(tx,a,q),
  };
}
/** List scoped records and calculate metrics before page slicing. */
export async function list(a: Actor, k: s.Kind, raw: unknown) {
  const q = s.filters.parse(raw);
  const statuses =
    k === "deployments"
      ? ["Succeeded", "Failed", "RolledBack"]
      : k === "events"
        ? ["Open", "Investigating", "Resolved"]
        : [];
  if (q.status && !statuses.includes(q.status))
    throw new AppError(422, "INVALID_STATUS", "Invalid status filter.");
  return r.transaction(async (tx) => {
    const result = await r.page(tx,a,k,q);
    return { ...result, items: await project(tx,a,result.items), page:q.page, pageSize:q.pageSize, metrics:await r.aggregates(tx,a,q,k) };
  });
}
/** Read full detail under scope, including child history for deployments. */
export function detail(a: Actor, k: s.Kind, id: string) {
  return r.transaction(async (tx) => {
    const row = await find(tx, a, k, id);
    if (k !== "deployments") return project(tx,a,row);
    return project(tx,a,(await r.inputs(tx, a, { deploymentId: id }))[0]);
  });
}
/** Fence edits, preserve immutable provenance, validate merged chronology and audit. */
export async function patch(
  a: Actor,
  k: s.Kind,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const input = (
    k === "deployments"
      ? s.deploymentPatch
      : k === "events"
        ? s.eventPatch
        : s.lessonPatch
  ).parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx, k, id);
    const old = await find(tx, a, k, id);
    const app = (await r.application(tx, old.applicationId))!;
    authorize(a, "Edit", app);
    if (old.version !== input.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Record changed. Reload before editing.",
      );
    const changes = Object.fromEntries(
      Object.entries(input).filter(([key]) => key !== "version"),
    );
    let row;
    if (k === "deployments") {
      const v = old as Deployment;
      const d = s.deployment.parse({
        ...Object.fromEntries(
          Object.keys(s.deployment.shape).map((key) => [
            key,
            v[key as keyof Deployment],
          ]),
        ),
        deployedAt: v.deployedAt.toISOString(),
        rollbackAt: v.rollbackAt?.toISOString() ?? null,
        ...changes,
      });
      if (!({Succeeded:["Succeeded","Failed","RolledBack"],Failed:["Failed","RolledBack"],RolledBack:["RolledBack"]} as Record<string,string[]>)[v.status].includes(d.status)) throw new AppError(409,"INVALID_TRANSITION","Terminal deployment status cannot reopen.");
      await validateDeployment(tx, a, d, "Edit");
      row = await r.saveDeployment(tx, id, input.version, {
        ...d,
        deployedAt: new Date(d.deployedAt),
        rollbackAt: d.rollbackAt ? new Date(d.rollbackAt) : null,
      });
    } else if (k === "events") {
      const v = old as PostDeploymentEvent;
      const d = s.event.parse({
        ...Object.fromEntries(
          Object.keys(s.event.shape).map((key) => [
            key,
            v[key as keyof PostDeploymentEvent],
          ]),
        ),
        occurredAt: v.occurredAt.toISOString(),
        detectedAt: v.detectedAt.toISOString(),
        resolvedAt: v.resolvedAt?.toISOString() ?? null,
        ...changes,
      });
      const parent = (await find(
        tx,
        a,
        "deployments",
        v.deploymentId,
      )) as Deployment;
      if (v.status === "Resolved" && d.status !== "Resolved")
        throw new AppError(
          409,
          "INVALID_TRANSITION",
          "Resolved events cannot reopen.",
        );
      if (d.incidentId === id)
        throw new AppError(
          422,
          "INVALID_REFERENCE",
          "Cannot link an event to itself.",
        );
      if(await tx.lesson.count({where:{eventId:id,learnedAt:{lt:new Date(d.occurredAt)}}})) throw new AppError(422,"TIME_RANGE","Event cannot move after a linked lesson.");
      await validateEvent(tx, a, d, parent);
      row = await r.saveEvent(tx, id, input.version, {
        ...d,
        occurredAt: new Date(d.occurredAt),
        detectedAt: new Date(d.detectedAt),
        resolvedAt: d.resolvedAt ? new Date(d.resolvedAt) : null,
      });
    } else {
      const v = old as Lesson;
      if (v.feedbackTestId)
        throw new AppError(
          409,
          "HISTORY_RETAINED",
          "Feedback provenance cannot be edited after test creation.",
        );
      const d = s.lesson.parse({
        ...Object.fromEntries(
          Object.keys(s.lesson.shape).map((key) => [
            key,
            v[key as keyof Lesson],
          ]),
        ),
        learnedAt: v.learnedAt.toISOString(),
        ...changes,
      });
      const parent = (await find(
        tx,
        a,
        "deployments",
        v.deploymentId,
      )) as Deployment;
      chronology(parent.deployedAt, [d.learnedAt]);
      if (d.eventId) {
        const event = (await find(
          tx,
          a,
          "events",
          d.eventId,
        )) as PostDeploymentEvent;
        if (event.occurredAt > new Date(d.learnedAt))
          throw new AppError(
            422,
            "TIME_RANGE",
            "Lesson must follow linked event.",
          );
      }
      row = await r.saveLesson(tx, id, input.version, {
        ...d,
        learnedAt: new Date(d.learnedAt),
      });
    }
    await audit(tx, "ProductionRecordEdited", requestId, a.userId, id);
    return row;
  });
}
/** Create one real Draft test per lesson, retaining immutable provenance and replay identity. */
export async function createTest(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const d = s.feedback.parse(raw);
  return r.transaction(async (tx) => {
    await r.lock(tx, "lessons", id);
    const lesson = (await find(tx, a, "lessons", id)) as Lesson;
    const app = (await r.application(tx, lesson.applicationId))!;
    authorize(a, "Edit", app);
    authorize(a, "Create", app, "repository");
    if (lesson.feedbackTestId) {
      if (lesson.feedbackKey !== d.idempotencyKey)
        throw new AppError(
          409,
          "DUPLICATE_FEEDBACK",
          "Lesson already has feedback test.",
        );
      const test = (await r.test(tx, lesson.feedbackTestId))!;
      if (test.code !== d.code || test.name !== d.name)
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "Replay payload differs.",
        );
      return { lesson, test, replayed: true };
    }
    if (lesson.version !== d.version)
      throw new AppError(
        409,
        "VERSION_CONFLICT",
        "Lesson changed. Reload first.",
      );
    const test = await r.feedbackTest(
      tx,
      {
        code: d.code,
        name: d.name,
        type: "ManualTestCase",
        testingType: "Regression",
        applicationId: app.id,
        ownerId: a.userId,
        createdById: a.userId,
        priority: "High",
        status: "Draft",
        automationStatus: "Manual",
        framework: "",
        coverageArea: lesson.correctiveAction,
        portfolio: app.productArea || "Production",
        project: app.name,
        tags: [
          "production-feedback",
          `lesson:${lesson.id}`,
          `deployment:${lesson.deploymentId}`,
        ],
        evidenceRequirements: [lesson.summary],
        linkedReleaseId: lesson.releaseId,
      },
      a.userId,
      JSON.stringify({
        lessonId: id,
        eventId: lesson.eventId,
        deploymentId: lesson.deploymentId,
        rootCause: lesson.rootCause,
        correctiveAction: lesson.correctiveAction,
      }),
    );
    const saved = await r.saveLesson(tx, id, d.version, {
      feedbackTestId: test.id,
      feedbackKey: d.idempotencyKey,
    });
    await audit(
      tx,
      "ProductionFeedbackTestCreated",
      requestId,
      a.userId,
      test.id,
    );
    return { lesson: saved, test, replayed: false };
  });
}

/** Redact each independently granted linked entity before any response, including nested history.
 * Notes: Replay keys and repository snapshots never cross this DTO boundary.
 */
export async function project<T>(tx: r.Transaction, a: Actor, value: T): Promise<T> {
 if(Array.isArray(value)) return await Promise.all(value.map(x=>project(tx,a,x))) as T;
 if(!value || typeof value!=="object" || value instanceof Date) return value;
 const row = {...value as Record<string,unknown>};
 if(typeof row.applicationId === "string") {
 const app = await r.application(tx,row.applicationId);
 const visible = (resource:string) => !!app && can(a,resource,"View",app.segmentId,app.id);
 for(const [field,resource] of [["testId","repository"],["feedbackTestId","repository"],["executionId","execution"],["incidentId","production"],["eventId","production"]]) if(field in row && !visible(resource)) row[field]=null;
 if("feedbackKey" in row) row.feedbackKey=null;
 if(Array.isArray(row.syntheticMonitoringResults) && !visible("repository")) row.syntheticMonitoringResults=row.syntheticMonitoringResults.map(x=>({...x,testId:null}));
 if("application" in row && !visible("applications")) row.application=null;
 if("release" in row && !visible("releases")) row.release=null;
 }
 for(const key of ["items","events","lessons","lesson"]) if(key in row) row[key]=await project(tx,a,row[key]);
 if(row.test && typeof row.test==="object") {const test=row.test as Record<string,unknown>;row.test=Object.fromEntries(["id","code","name","status","linkedReleaseId"].map(k=>[k,test[k]]));}
 return row as T;
}

/** Apply the same safe projection to mutation responses. */
export function response(a:Actor,value:unknown) {return r.transaction(tx=>project(tx,a,value));}
