/** Own production queries, scope predicates, locks and atomic persistence. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import * as s from "./schema";
import { assertTestPolicy } from "../admin/repository";
export type Transaction = Prisma.TransactionClient;
/** Commit observations and history together and map integrity races. */
export async function transaction<T>(work: (tx: Transaction) => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await db.$transaction(work, { isolationLevel: "RepeatableRead" });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2034" || (e.code === "P2010" && e.meta?.code === "40001")) && attempt < 2) return transaction(work, attempt + 1);
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2025", "P2034"].includes(e.code)
    )
      throw new AppError(
        409,
        "CONFLICT",
        "Duplicate or concurrent change. Reload and retry.",
      );
    throw e;
  }
}
/** Apply exact production grants before query or aggregation. */
export function scope(actor: Actor): Prisma.ApplicationWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "production" && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((x) =>
      can(
        actor,
        "production",
        "View",
        x.segmentId,
        x.applicationId ?? undefined,
      ),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { id: x.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Resolve a real application within the transaction. */
export function application(tx: Transaction, id: string) {
  return tx.application.findUnique({ where: { id } });
}
/** Resolve real same-application release and test references. */
export function release(tx: Transaction, id: string) {
  return tx.release.findUnique({ where: { id } });
}
export function test(tx: Transaction, id: string) {
  return tx.testCase.findUnique({ where: { id } });
}
export function execution(tx: Transaction, id: string) {
  return tx.execution.findUnique({
    where: { id },
    include: { results: { select: { testId: true } } },
  });
}
/** Read only scoped entities. */
export function find(tx: Transaction, a: Actor, k: s.Kind, id: string) {
  if (k === "deployments")
    return tx.deployment.findFirst({ where: { id, application: scope(a) } });
  if (k === "events")
    return tx.postDeploymentEvent.findFirst({
      where: { id, deployment: { application: scope(a) } },
    });
  return tx.lesson.findFirst({
    where: { id, deployment: { application: scope(a) } },
  });
}
/** Serialize edits and feedback creation without exposing dynamic SQL identifiers. */
export async function lock(tx: Transaction, k: s.Kind, id: string) {
  if (k === "deployments")
    await tx.$queryRaw`SELECT id FROM deployments WHERE id=${id}::uuid FOR UPDATE`;
  else if (k === "events")
    await tx.$queryRaw`SELECT id FROM post_deployment_events WHERE id=${id}::uuid FOR UPDATE`;
  else
    await tx.$queryRaw`SELECT id FROM lessons WHERE id=${id}::uuid FOR UPDATE`;
}
/** Insert normalized records after policy checks. */
export function insertDeployment(
  tx: Transaction,
  data: Prisma.DeploymentUncheckedCreateInput,
) {
  return tx.deployment.create({ data });
}
export function insertEvent(
  tx: Transaction,
  data: Prisma.PostDeploymentEventUncheckedCreateInput,
) {
  return tx.postDeploymentEvent.create({ data });
}
export function insertLesson(
  tx: Transaction,
  data: Prisma.LessonUncheckedCreateInput,
) {
  return tx.lesson.create({ data });
}
/** Persist version-fenced edits and feedback provenance. */
export function saveDeployment(
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.DeploymentUncheckedUpdateInput,
) {
  return tx.deployment.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
}
export function saveEvent(
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.PostDeploymentEventUncheckedUpdateInput,
) {
  return tx.postDeploymentEvent.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
}
export function saveLesson(
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.LessonUncheckedUpdateInput,
) {
  return tx.lesson.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
  });
}
/** Create a complete repository test and immutable provenance snapshot. */
export async function feedbackTest(
  tx: Transaction,
  data: Prisma.TestCaseUncheckedCreateInput,
  actorId: string,
  reason: string,
) {
  await assertTestPolicy(tx, data);
  const test = await tx.testCase.create({ data });
  await tx.testVersion.create({
    data: {
      testId: test.id,
      version: 1,
      actorId,
      action: "ProductionFeedback",
      reason,
      snapshot: JSON.parse(JSON.stringify(test)),
    },
  });
  return test;
}
/** Read a complete scoped snapshot; pagination is applied by the service after metrics. */
export async function inputs(
  tx: Transaction,
  a: Actor,
  q: Partial<ReturnType<typeof s.filters.parse>>,
) {
  const where = cohortWhere(a, q);
  return tx.deployment.findMany({
    where, take: 100,
    include: {
      application: { select: { id: true, name: true, segmentId: true } },
      release: { select: { id: true, code: true, name: true } },
      events: { take: 100, orderBy: [{ occurredAt: "desc" }, { id: "asc" }] },
      lessons: { take: 100, orderBy: [{ learnedAt: "desc" }, { id: "asc" }] },
    },
    orderBy: [{ [q.sort ?? "updatedAt"]: q.direction ?? "desc" }, { id: "asc" }],
  });
}
/** Build the identical scoped deployment cohort for pages and aggregates. */
export function cohortWhere(a: Actor, q: Partial<ReturnType<typeof s.filters.parse>>): Prisma.DeploymentWhereInput {
 return {
    application: {
      AND: [scope(a), ...(q.segmentId ? [{ segmentId: q.segmentId }] : [])],
    },
    ...(q.applicationId ? { applicationId: q.applicationId } : {}),
    ...(q.releaseId ? { releaseId: q.releaseId } : {}),
    ...(q.deploymentId ? { id: q.deploymentId } : {}),
    ...(q.productionHealth ? { productionHealth: q.productionHealth } : {}),
    ...(q.startDate || q.endDate
      ? {
          deployedAt: {
            ...(q.startDate ? { gte: new Date(q.startDate) } : {}),
            ...(q.endDate ? { lt: new Date(q.endDate) } : {}),
          },
        }
      : {}),
  };
}
/** Page records in the database, never materialize the cohort. */
export async function page(tx: Transaction, a: Actor, k: s.Kind, q: ReturnType<typeof s.filters.parse>) {
 const cohort = cohortWhere(a, q);
 const common = { skip: (q.page-1)*q.pageSize, take: q.pageSize, orderBy: [{ [q.sort]: q.direction }, { id: "asc" as const }] };
 if(k === "deployments") {
 const where = { ...cohort, ...(q.status ? { status: q.status } : {}), ...(q.q ? { code: { contains: q.q, mode: "insensitive" as const } } : {}) };
 return { items: await tx.deployment.findMany({ ...common, where }), total: await tx.deployment.count({where}) };
 }
 const where = { deployment: cohort, ...(q.q ? { OR: [{code: {contains:q.q, mode:"insensitive" as const}}, {summary:{contains:q.q, mode:"insensitive" as const}}] } : {}) };
 if(k === "events") {
 const w = {...where, ...(q.status ? {status:q.status}:{}), ...(q.kind ? {kind:q.kind}:{})};
 return {items:await tx.postDeploymentEvent.findMany({...common,where:w}),total:await tx.postDeploymentEvent.count({where:w})};
 }
 return {items:await tx.lesson.findMany({...common,where}),total:await tx.lesson.count({where})};
}
/** Aggregate recorded metrics over the full scoped cohort with constant result size. */
export async function aggregates(tx: Transaction, a: Actor, q: Partial<ReturnType<typeof s.filters.parse>>, k?: s.Kind) {
 const where = {...cohortWhere(a,q), ...(k === "deployments" && q.status ? {status:q.status}:{}), ...(k === "deployments" && q.q ? {code:{contains:q.q,mode:"insensitive" as const}}:{})};
 const d = await tx.deployment.aggregate({where,_count:true,_avg:{availability:true,errorRate:true}});
 const rollbacks = await tx.deployment.count({where:{...where,rollback:true}});
 const failures = await tx.deployment.count({where:{...where,changeFailure:true}});
 const ew = {deployment:where};
 const incidents = await tx.postDeploymentEvent.count({where:{...ew,kind:"Incident"}});
 const escapedDefects = await tx.postDeploymentEvent.count({where:{...ew,kind:"EscapedDefect"}});
 const passed = await tx.postDeploymentEvent.count({where:{...ew,kind:"Validation",validationStatus:"Passed"}});
 const completed = await tx.postDeploymentEvent.count({where:{...ew,kind:"Validation",validationStatus:{in:["Passed","Failed"]}}});
 // Duration averages use SQL rather than loading every incident into Node.
 const grants = a.platformAdmin && a.permissions.some(p=>p.resource==="production" && p.permission==="View") ? Prisma.sql`TRUE` : Prisma.sql`(${Prisma.join(a.scopes.filter(x=>can(a,"production","View",x.segmentId,x.applicationId??undefined)).map(x=>Prisma.sql`(app.segment_id=${x.segmentId}::uuid ${x.applicationId ? Prisma.sql`AND app.id=${x.applicationId}::uuid` : Prisma.empty})`).concat([Prisma.sql`FALSE`]), " OR ")})`;
 const conditions = [grants];
 if(q.applicationId) conditions.push(Prisma.sql`d.application_id=${q.applicationId}::uuid`);
 if(q.segmentId) conditions.push(Prisma.sql`app.segment_id=${q.segmentId}::uuid`);
 if(q.releaseId) conditions.push(Prisma.sql`d.release_id=${q.releaseId}::uuid`);
 if(q.deploymentId) conditions.push(Prisma.sql`d.id=${q.deploymentId}::uuid`);
 if(q.productionHealth) conditions.push(Prisma.sql`d.production_health=${q.productionHealth}`);
 if(q.startDate) conditions.push(Prisma.sql`d.deployed_at>=${new Date(q.startDate)}`);
 if(q.endDate) conditions.push(Prisma.sql`d.deployed_at<${new Date(q.endDate)}`);
 if(k==="deployments" && q.status) conditions.push(Prisma.sql`d.status=${q.status}`);
 if(k==="deployments" && q.q) conditions.push(Prisma.sql`strpos(lower(d.code),lower(${q.q}))>0`);
 const [times] = await tx.$queryRaw<{mttd:number|null;mttr:number|null}[]>(Prisma.sql`SELECT avg(extract(epoch FROM (e.detected_at-e.occurred_at))/60)::float8 AS mttd, avg(extract(epoch FROM (e.resolved_at-e.detected_at))/60)::float8 AS mttr FROM post_deployment_events e JOIN deployments d ON d.id=e.deployment_id JOIN applications app ON app.id=d.application_id WHERE e.kind='Incident' AND ${Prisma.join(conditions," AND ")}`);
 return {deployments:d._count,incidents,escapedDefects,rollbacks,changeFailureRate:d._count?failures/d._count*100:null,mttdMinutes:times.mttd,mttrMinutes:times.mttr,availability:d._avg.availability,errorRate:d._avg.errorRate,validationSuccessRate:completed?passed/completed*100:null,context:"Unweighted recorded simulated observations, not live telemetry or duration-weighted SLOs. Percentages and minutes; missing inputs unavailable. Half-open deployment cohorts; metrics independent of child inventory filters."};
}
