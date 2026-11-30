/** Exercise real PostgreSQL production policy and persisted outcomes. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/production/service";
import { Deployment, PostDeploymentEvent, Lesson } from "@prisma/client";
/** Create independent owned contexts without sharing mutable observations. */
async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Production fixture",
      segmentId: insuranceId,
    },
  });
  const release = await db.release.create({
    data: {
      code: randomUUID(),
      name: "Production release",
      applicationId: app.id,
      segmentId: insuranceId,
      ownerId: actor.userId,
      qeOwnerId: actor.userId,
      releaseDate: new Date("2026-01-01"),
    },
  });
  const input = {
    code: randomUUID(),
    applicationId: app.id,
    releaseId: release.id,
    deployedAt: "2026-01-01T00:00:00Z",
    status: "Succeeded",
  };
  const deployment = (await service.create(
    actor,
    "deployments",
    input,
    randomUUID(),
  )) as Deployment;
  const event = {
    code: randomUUID(),
    deploymentId: deployment.id,
    kind: "Incident",
    summary: "Synthetic failure",
    severity: "High",
    occurredAt: "2026-01-01T00:01:00Z",
    detectedAt: "2026-01-01T00:02:00Z",
  };
  return { auth, actor, app, release, input, deployment, event };
}

it("records incidents, detects and recovers, then creates one real provenance test", async () => {
  const f = await fixture();
  const event = (await service.create(
    f.actor,
    "events",
    f.event,
    randomUUID(),
  )) as PostDeploymentEvent;
  await service.patch(
    f.actor,
    "events",
    event.id,
    { version: 1, status: "Resolved", resolvedAt: "2026-01-01T00:05:00Z" },
    randomUUID(),
  );
  const lesson = (await service.create(
    f.actor,
    "lessons",
    {
      code: randomUUID(),
      deploymentId: f.deployment.id,
      eventId: event.id,
      summary: "Missing negative test",
      rootCause: "Uncovered path",
      correctiveAction: "Add negative regression",
      learnedAt: "2026-01-01T00:06:00Z",
    },
    randomUUID(),
  )) as Lesson;
  const feedback = {
    version: 1,
    idempotencyKey: randomUUID(),
    code: randomUUID(),
    name: "Regression feedback",
  };
  const result = await service.createTest(
    f.actor,
    lesson.id,
    feedback,
    randomUUID(),
  );
  expect(result.test.status).toBe("Draft");
  expect(result.test.linkedReleaseId).toBe(f.release.id);
  expect(
    (
      await db.testVersion.findFirstOrThrow({
        where: { testId: result.test.id },
      })
    ).reason,
  ).toContain(event.id);
  expect(
    (await service.createTest(f.actor, lesson.id, feedback, randomUUID()))
      .replayed,
  ).toBe(true);
  await expect(
    service.createTest(
      f.actor,
      lesson.id,
      { ...feedback, idempotencyKey: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  const list = await service.list(f.actor, "deployments", {
    applicationId: f.app.id,
    pageSize: 1,
  });
  expect(list.metrics.mttdMinutes).toBe(1);
  expect(list.metrics.mttrMinutes).toBe(3);
  expect(await db.testCase.count({ where: { code: feedback.code } })).toBe(1);
});
it.each(["deployments", "events", "lessons"] as const)(
  "denies hidden %s records before aggregation and edits",
  async (kind) => {
    const f = await fixture();
    const hidden = {
      ...f.actor,
      platformAdmin: false,
      scopes: [],
      permissions: [],
    };
    expect((await service.list(hidden, kind, {})).total).toBe(0);
    await expect(
      service.detail(hidden, "deployments", f.deployment.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.create(
        hidden,
        "deployments",
        { ...f.input, code: randomUUID() },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
  },
);
it("enforces invalid metrics, rollback chronology, stale writes and half-open windows", async () => {
  const f = await fixture();
  await expect(
    service.create(
      f.actor,
      "deployments",
      { ...f.input, code: randomUUID(), availability: 101 },
      randomUUID(),
    ),
  ).rejects.toBeTruthy();
  await expect(
    service.patch(
      f.actor,
      "deployments",
      f.deployment.id,
      { version: 1, rollback: true },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  const saved = await service.patch(
    f.actor,
    "deployments",
    f.deployment.id,
    {
      version: 1,
      status: "RolledBack",
      rollback: true,
      changeFailure: true,
      rollbackAt: "2026-01-01T01:00:00Z",
    },
    randomUUID(),
  );
  expect(saved.version).toBe(2);
  await expect(
    service.patch(
      f.actor,
      "deployments",
      f.deployment.id,
      { version: 1, customerImpact: "stale" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    (
      await service.list(f.actor, "deployments", {
        applicationId: f.app.id,
        startDate: "2026-01-01T00:00:00Z",
        endDate: "2026-01-01T01:00:00Z",
      })
    ).total,
  ).toBe(1);
  expect(
    (
      await service.list(f.actor, "deployments", {
        applicationId: f.app.id,
        endDate: "2026-01-01T00:00:00Z",
      })
    ).total,
  ).toBe(0);
});
it("rolls back source records, audit and outbox on rejected references and duplicates", async () => {
  const f = await fixture();
  const before = await db.auditEvent.count();
  await expect(
    service.create(
      f.actor,
      "events",
      { ...f.event, testId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(await db.auditEvent.count()).toBe(before);
  expect(
    await db.postDeploymentEvent.count({
      where: { deploymentId: f.deployment.id },
    }),
  ).toBe(0);
  await service.create(f.actor, "events", f.event, randomUUID());
  await expect(
    service.create(f.actor, "events", f.event, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  const outbox = await db.$queryRaw<
    { count: bigint }[]
  >`SELECT count(*) FROM integration_notification_outbox WHERE payload->>'entityId' IN (SELECT id::text FROM post_deployment_events WHERE deployment_id=${f.deployment.id}::uuid)`;
  expect(Number(outbox[0].count)).toBe(1);
});
it.each([
  { occurredAt: "2025-12-31T23:59:59Z" },
  { detectedAt: "2026-01-01T00:00:00Z" },
  { resolvedAt: "2026-01-01T00:03:00Z" },
  { occurredAt: "2099-01-01T00:00:00Z", detectedAt: "2099-01-01T00:00:00Z" },
])("rejects invalid chronology %j", async (change) => {
  const f = await fixture();
  await expect(
    service.create(f.actor, "events", { ...f.event, ...change }, randomUUID()),
  ).rejects.toMatchObject({ status: 422 });
});
it("enforces same-release execution/test/incident links and lesson event chronology", async () => {
  const f = await fixture();
  await expect(
    service.create(
      f.actor,
      "events",
      { ...f.event, executionId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  const incident = (await service.create(
    f.actor,
    "events",
    f.event,
    randomUUID(),
  )) as PostDeploymentEvent;
  const other = await fixture();
  await expect(
    service.create(
      f.actor,
      "events",
      { ...other.event, incidentId: incident.id },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  const valid = (await service.create(
    f.actor,
    "events",
    {
      ...f.event,
      code: randomUUID(),
      kind: "EscapedDefect",
      incidentId: incident.id,
    },
    randomUUID(),
  )) as PostDeploymentEvent;
  expect(valid.incidentId).toBe(incident.id);
  await expect(
    service.create(
      f.actor,
      "lessons",
      {
        code: randomUUID(),
        deploymentId: f.deployment.id,
        eventId: incident.id,
        summary: "Lesson",
        rootCause: "Cause",
        correctiveAction: "Fix",
        learnedAt: "2026-01-01T00:00:00Z",
      },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
});

it("captures failed validation once, handles zero-time boundaries and missing metrics", async () => {
  const f = await fixture();
  const event = (await service.create(
    f.actor,
    "events",
    {
      ...f.event,
      kind: "Validation",
      occurredAt: f.input.deployedAt,
      detectedAt: f.input.deployedAt,
      validationStatus: "Failed",
    },
    randomUUID(),
  )) as PostDeploymentEvent;
  await service.patch(
    f.actor,
    "events",
    event.id,
    { version: 1, summary: "Rechecked" },
    randomUUID(),
  );
  const inputs = await service.list(f.actor, "deployments", {
    applicationId: f.app.id,
  });
  expect(inputs.metrics.validationSuccessRate).toBe(0);
  expect(inputs.metrics.availability).toBeNull();
  expect(inputs.metrics.mttdMinutes).toBeNull();
  const outbox = await db.$queryRaw<
    { count: bigint }[]
  >`SELECT count(*) FROM integration_notification_outbox WHERE payload->>'entityId'=${event.id}`;
  expect(Number(outbox[0].count)).toBe(1);
  await expect(
    service.patch(
      f.actor,
      "events",
      event.id,
      { version: 2, status: "Resolved", resolvedAt: "2025-12-31T23:59:59Z" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
});

it("concurrent identical feedback converges to one test, version and audit", async()=>{
 const f=await fixture();
 const lesson=await service.create(f.actor,"lessons",{code:randomUUID(),deploymentId:f.deployment.id,summary:"Race",rootCause:"Gap",correctiveAction:"Regression",learnedAt:"2026-01-01T00:06:00Z"},randomUUID()) as Lesson;
 const body={version:1,idempotencyKey:randomUUID(),code:randomUUID(),name:"Race regression"};
 const results=await Promise.all([service.createTest(f.actor,lesson.id,body,randomUUID()),service.createTest(f.actor,lesson.id,body,randomUUID())]);
 expect(results.map(x=>x.replayed).sort()).toEqual([false,true]);
 expect(results[0].test.id).toBe(results[1].test.id);
 expect(await db.testCase.count({where:{code:body.code}})).toBe(1);
 expect(await db.testVersion.count({where:{testId:results[0].test.id}})).toBe(1);
 expect(await db.auditEvent.count({where:{action:"ProductionFeedbackTestCreated",entityId:results[0].test.id}})).toBe(1);
 expect((await db.lesson.findUniqueOrThrow({where:{id:lesson.id}})).version).toBe(2);
});
it("retains source chronology and terminal deployment state on rejected service and SQL edits",async()=>{
 const f=await fixture();const event=await service.create(f.actor,"events",f.event,randomUUID()) as PostDeploymentEvent;
 await service.create(f.actor,"lessons",{code:randomUUID(),deploymentId:f.deployment.id,eventId:event.id,summary:"Chronology",rootCause:"Gap",correctiveAction:"Fix",learnedAt:"2026-01-01T00:03:00Z"},randomUUID());
 await expect(service.patch(f.actor,"events",event.id,{version:1,occurredAt:"2026-01-01T00:04:00Z",detectedAt:"2026-01-01T00:05:00Z"},randomUUID())).rejects.toMatchObject({status:422});
 await expect(db.postDeploymentEvent.update({where:{id:event.id},data:{occurredAt:new Date("2026-01-01T00:04:00Z"),detectedAt:new Date("2026-01-01T00:05:00Z")}})).rejects.toThrow(/23514/);
 expect((await db.postDeploymentEvent.findUniqueOrThrow({where:{id:event.id}})).occurredAt.toISOString()).toBe(f.event.occurredAt.replace("Z",".000Z"));
 await service.patch(f.actor,"deployments",f.deployment.id,{version:1,status:"Failed",changeFailure:true},randomUUID());
 await expect(service.patch(f.actor,"deployments",f.deployment.id,{version:2,status:"Succeeded"},randomUUID())).rejects.toMatchObject({status:409});
 await expect(db.deployment.update({where:{id:f.deployment.id},data:{status:"Succeeded"}})).rejects.toThrow(/23514/);
 expect((await db.deployment.findUniqueOrThrow({where:{id:f.deployment.id}})).status).toBe("Failed");
});
it("seed production reruns preserve edited owned observations and unrelated records",async()=>{
 const {seedProduction}=await import("../prisma/seed");
 const f=await fixture();
 const {syntheticAssetApps,syntheticAppMarker}=await import("../prisma/seed");
 const reserved=syntheticAssetApps[0];
 await db.application.upsert({where:{id:reserved.id},update:{},create:{...reserved,description:syntheticAppMarker,segmentId:insuranceId}});
 await db.release.create({data:{code:reserved.code+"-RELEASE",name:reserved.name+" readiness",applicationId:reserved.id,segmentId:insuranceId,ownerId:f.actor.userId,qeOwnerId:f.actor.userId,releaseDate:new Date("2030-01-01")}});
 await db.$transaction(tx=>seedProduction(tx));
 const owned=await db.deployment.findUniqueOrThrow({where:{code:reserved.code+"-DEPLOYMENT"}});
 await db.deployment.update({where:{id:owned.id},data:{customerImpact:"Operator edit"}});
 const before=await db.deployment.count();
 await db.$transaction(tx=>seedProduction(tx));await db.$transaction(tx=>seedProduction(tx));
 expect(await db.deployment.count()).toBe(before);
 expect((await db.deployment.findUniqueOrThrow({where:{id:owned.id}})).customerImpact).toBe("Operator edit");
});

it("full cohort aggregates exceed bounded pages and retain literal search semantics",async()=>{
 const f=await fixture();
 await db.deployment.createMany({data:Array.from({length:101},(_,i)=>({code:`aggregate-${randomUUID()}-${i}`,applicationId:f.app.id,releaseId:f.release.id,deployedAt:new Date(f.input.deployedAt),status:"Succeeded",availability:80,errorRate:20,changeFailure:true}))});
 const result=await service.list(f.actor,"deployments",{applicationId:f.app.id,pageSize:1});
 expect(result.items).toHaveLength(1);expect(result.total).toBe(102);expect(result.metrics.deployments).toBe(102);expect(result.metrics.availability).toBe(80);expect(result.metrics.errorRate).toBe(20);expect(result.metrics.changeFailureRate).toBeCloseTo(101/102*100);
 const hidden={...f.actor,platformAdmin:false,scopes:[],permissions:[]};const denied=await service.list(hidden,"deployments",{applicationId:f.app.id});expect(denied.metrics.deployments).toBe(0);expect(denied.metrics.availability).toBeNull();
});
