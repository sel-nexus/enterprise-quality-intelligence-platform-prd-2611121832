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
import request from "supertest";
import { createApp } from "../src/app";
/** Send requests through actual authentication and CSRF middleware. */
function call(
  f: Awaited<ReturnType<typeof fixture>>,
  method: "get" | "post" | "patch",
  path: string,
) {
  return request(createApp())
    [method]("/api/v1" + path)
    .set("Cookie", `eqip_session=${f.auth.token}`)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", f.auth.dto.csrfToken);
}
it("covers deployment/event/lesson list create detail patch and actual feedback test endpoint", async () => {
  const f = await fixture();
  const deployment = await call(f, "post", "/deployments").send({
    ...f.input,
    code: randomUUID(),
    availability: 99.9,
    errorRate: 0.1,
  });
  expect(deployment.status).toBe(201);
  expect(
    (await call(f, "get", `/deployments/${deployment.body.id}`)).body
      .availability,
  ).toBe(99.9);
  expect(
    (
      await call(f, "patch", `/deployments/${deployment.body.id}`).send({
        version: 1,
        validationStatus: "Passed",
      })
    ).status,
  ).toBe(200);
  const event = await call(f, "post", "/production-events").send({
    ...f.event,
    deploymentId: deployment.body.id,
    kind: "Validation",
    validationStatus: "Failed",
  });
  expect(event.status).toBe(201);
  expect(
    (await call(f, "get", `/production-events/${event.body.id}`)).body
      .validationStatus,
  ).toBe("Failed");
  expect(
    (
      await call(f, "patch", `/production-events/${event.body.id}`).send({
        version: 1,
        summary: "Investigate validation",
      })
    ).status,
  ).toBe(200);
  const lesson = await call(f, "post", "/lessons").send({
    code: randomUUID(),
    deploymentId: deployment.body.id,
    eventId: event.body.id,
    summary: "Validation gap",
    rootCause: "Gap",
    correctiveAction: "Regression",
    learnedAt: "2026-01-01T00:03:00Z",
  });
  expect(lesson.status).toBe(201);
  expect(
    (
      await call(f, "patch", `/lessons/${lesson.body.id}`).send({
        version: 1,
        summary: "Revised validation gap",
      })
    ).status,
  ).toBe(200);
  expect(
    (await call(f, "get", `/lessons/${lesson.body.id}`)).body.version,
  ).toBe(2);
  for (const path of ["deployments", "production-events", "lessons"]) {
    const list = await call(f, "get", `/${path}?applicationId=${f.app.id}`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBeGreaterThan(0);
  }
  const feedback = {
    version: 2,
    idempotencyKey: randomUUID(),
    code: randomUUID(),
    name: "Actual feedback",
  };
  const result = await call(
    f,
    "post",
    `/lessons/${lesson.body.id}/create-test`,
  ).send(feedback);
  expect(result.status).toBe(200);
  expect(
    (await call(f, "get", `/tests/${result.body.test.id}`)).body.tags,
  ).toContain(`lesson:${lesson.body.id}`);
  expect(
    (
      await call(f, "post", `/lessons/${lesson.body.id}/create-test`).send(
        feedback,
      )
    ).body.replayed,
  ).toBe(true);
  expect(
    (await db.lesson.findUniqueOrThrow({ where: { id: lesson.body.id } }))
      .feedbackTestId,
  ).toBe(result.body.test.id);
});
it.each(["deployments", "production-events", "lessons"])(
  "rejects unauthenticated invalid missing duplicate and stale %s endpoints",
  async (path) => {
    const f = await fixture();
    expect((await request(createApp()).get(`/api/v1/${path}`)).status).toBe(
      401,
    );
    expect((await call(f, "get", `/${path}?pageSize=101`)).status).toBe(422);
    expect((await call(f, "get", `/${path}/${randomUUID()}`)).status).toBe(404);
    expect((await call(f, "post", `/${path}`).send({})).status).toBe(422);
    const body =
      path === "deployments"
        ? { ...f.input, code: randomUUID() }
        : path === "production-events"
          ? f.event
          : {
              code: randomUUID(),
              deploymentId: f.deployment.id,
              summary: "Lesson",
              rootCause: "Cause",
              correctiveAction: "Fix",
              learnedAt: "2026-01-01T00:03:00Z",
            };
    const created = await call(f, "post", `/${path}`).send(body);
    expect(created.status).toBe(201);
    expect((await call(f, "post", `/${path}`).send(body)).status).toBe(409);
    expect(
      (
        await call(f, "patch", `/${path}/${created.body.id}`).send({
          version: 99,
          ...(path === "deployments"
            ? { customerImpact: "Changed" }
            : { summary: "Changed" }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(f, "patch", `/${path}/${created.body.id}`).send({
          version: 1,
          unknown: "x",
        })
      ).status,
    ).toBe(422);
  },
);
it("denies CSRF and repository feedback authority and rejects missing feedback source", async () => {
  const f = await fixture();
  expect(
    (
      await request(createApp())
        .post("/api/v1/deployments")
        .set("Cookie", `eqip_session=${f.auth.token}`)
        .set("Origin", config.origins[0])
        .send(f.input)
    ).status,
  ).toBe(403);
  expect(
    (
      await call(f, "post", `/lessons/${randomUUID()}/create-test`).send({
        version: 1,
        idempotencyKey: randomUUID(),
        code: "x",
        name: "x",
      })
    ).status,
  ).toBe(404);
  const lesson = (await service.create(
    f.actor,
    "lessons",
    {
      code: randomUUID(),
      deploymentId: f.deployment.id,
      summary: "x",
      rootCause: "x",
      correctiveAction: "x",
      learnedAt: "2026-01-01T00:03:00Z",
    },
    randomUUID(),
  )) as Lesson;
  const denied = {
    ...f.actor,
    permissions: f.actor.permissions.filter((p) => p.resource !== "repository"),
    scopes: f.actor.scopes.map((x) => ({
      ...x,
      permissions: x.permissions.filter((p) => p.resource !== "repository"),
    })),
  };
  await expect(
    service.createTest(
      denied,
      lesson.id,
      { version: 1, idempotencyKey: randomUUID(), code: "x", name: "x" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
});

/** Verify HTTP scope denial on each production endpoint using an actual read-only identity. */
it("reader cannot mutate any endpoint and missing related scope is hidden", async () => {
  const f = await fixture();
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const rf = { ...f, auth: reader };
  for (const path of ["deployments", "production-events", "lessons"]) {
    expect(
      (
        await call(rf, "post", `/${path}`).send(
          path === "deployments"
            ? { ...f.input, code: randomUUID() }
            : path === "production-events"
              ? f.event
              : {
                  code: randomUUID(),
                  deploymentId: f.deployment.id,
                  summary: "x",
                  rootCause: "x",
                  correctiveAction: "x",
                  learnedAt: "2026-01-01T00:03:00Z",
                },
        )
      ).status,
    ).toBe(403);
  }
  expect(
    (
      await call(rf, "patch", `/deployments/${f.deployment.id}`).send({
        version: 1,
        customerImpact: "x",
      })
    ).status,
  ).toBe(403);
});

it("HTTP redacts independent linked scope and provenance with real positive execution/test linkage",async()=>{
 const f=await fixture();
 const test=await db.testCase.create({data:{code:randomUUID(),name:"Linked actual test",applicationId:f.app.id,ownerId:f.actor.userId,createdById:f.actor.userId,type:"ManualTestCase",testingType:"Regression",priority:"High",status:"Draft",automationStatus:"Manual",framework:"",coverageArea:"Production",portfolio:"Production",project:"Production"}});
 const suite=await db.testSuite.create({data:{code:randomUUID(),name:"Actual suite",type:"ManualTestCase",executionFrequency:"Manual",environmentRequirements:[],testDataRequirements:[],linkedReleaseIds:[],applicationId:f.app.id,ownerId:f.actor.userId}});
 const execution=await db.execution.create({data:{suiteId:suite.id,applicationId:f.app.id,segmentId:insuranceId,actorId:f.actor.userId,releaseId:f.release.id,triggerType:"Manual",browser:"Chrome",testingType:"Regression",businessUnit:"Synthetic",vp:"Synthetic",squad:"Synthetic",buildNumber:"1",commitId:"synthetic",description:"Real persisted fixture",scenario:"Pass"}});
 await db.executionResult.create({data:{executionId:execution.id,applicationId:f.app.id,testId:test.id,testVersion:1,testKey:test.code,testSummary:test.name,automationStatus:"Manual",requiredArtifacts:[]}});
 const event=await call(f,"post","/production-events").send({...f.event,testId:test.id,executionId:execution.id});expect(event.status).toBe(201);
 expect(event.body.testId).toBe(test.id);expect(event.body.executionId).toBe(execution.id);
 const role=await db.role.create({data:{name:randomUUID(),permissions:{create:[{resource:"production",permission:"View"}]}}});
 const user=await db.user.create({data:{email:randomUUID()+"@example.test",name:"Scoped production viewer",status:"Active",passwordHash:(await db.user.findUniqueOrThrow({where:{id:f.actor.userId}})).passwordHash,roleId:role.id,scopes:{create:{roleId:role.id,segmentId:insuranceId,applicationId:f.app.id}}}});
 const auth=await login({email:user.email,password:config.DEV_PASSWORD},undefined,randomUUID());const rf={...f,auth};
 const detail=await call(rf,"get",`/production-events/${event.body.id}`);expect(detail.status).toBe(200);expect(detail.body.testId).toBeNull();expect(detail.body.executionId).toBeNull();expect(JSON.stringify(detail.body)).not.toContain(test.id);expect(JSON.stringify(detail.body)).not.toContain(execution.id);
 const nested=await call(rf,"get",`/deployments/${f.deployment.id}`);expect(nested.status).toBe(200);expect(nested.body.events[0].testId).toBeNull();expect(nested.body.application).toBeNull();expect(nested.body.release).toBeNull();
 const hidden=await call(rf,"get",`/deployments/${randomUUID()}`);expect(hidden.status).toBe(404);
 await expect(db.postDeploymentEvent.update({where:{id:event.body.id},data:{testId:randomUUID()}})).rejects.toThrow();expect((await db.postDeploymentEvent.findUniqueOrThrow({where:{id:event.body.id}})).testId).toBe(test.id);
});
it("HTTP audit failure rolls back source and outbox and preserves state on requery",async()=>{
 const f=await fixture();
 await db.$executeRawUnsafe(`CREATE FUNCTION reject_production_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='ProductionEventCreated' THEN RAISE EXCEPTION 'test audit failure'; END IF; RETURN NEW; END $$`);
 await db.$executeRawUnsafe('CREATE TRIGGER reject_production_test_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_production_test_audit()');
 try {
 const result=await call(f,"post","/production-events").send(f.event);expect(result.status).toBe(500);
 expect(await db.postDeploymentEvent.count({where:{code:f.event.code}})).toBe(0);expect(await db.auditEvent.count({where:{requestId:result.headers["x-request-id"]}})).toBe(0);
 const rows=await db.$queryRaw<{count:bigint}[]>`SELECT count(*) FROM integration_notification_outbox WHERE payload->>'entityId' IN (SELECT id::text FROM post_deployment_events WHERE deployment_id=${f.deployment.id}::uuid)`;expect(Number(rows[0].count)).toBe(0);
 } finally {await db.$executeRawUnsafe('DROP TRIGGER reject_production_test_audit ON audit_events');await db.$executeRawUnsafe('DROP FUNCTION reject_production_test_audit()');}
});

it.each(["deployments","production-events","lessons"])("HTTP %s enforces missing/invalid PATCH and Origin/CSRF on unsafe routes",async(path)=>{
 const f=await fixture();const body=path==="deployments"?{version:1,customerImpact:"Change"}:{version:1,summary:"Change"};
 expect((await call(f,"patch",`/${path}/${randomUUID()}`).send(body)).status).toBe(404);
 expect((await call(f,"patch",`/${path}/not-a-uuid`).send(body)).status).toBe(422);
 expect((await request(createApp()).patch(`/api/v1/${path}/${randomUUID()}`).send(body)).status).toBe(401);
 expect((await call(f,"post",`/${path}`).set("Origin","https://untrusted.example").send({})).status).toBe(403);
 expect((await call(f,"patch",`/${path}/${randomUUID()}`).set("X-CSRF-Token","invalid").send(body)).status).toBe(403);
});
it("HTTP feedback rejects unauthorized, invalid and stale payloads without changes",async()=>{
 const f=await fixture();const lesson=await call(f,"post","/lessons").send({code:randomUUID(),deploymentId:f.deployment.id,summary:"Feedback policy",rootCause:"Gap",correctiveAction:"Fix",learnedAt:"2026-01-01T00:03:00Z"});expect(lesson.status).toBe(201);
 const path=`/lessons/${lesson.body.id}/create-test`;const body={version:99,idempotencyKey:randomUUID(),code:randomUUID(),name:"Regression"};
 expect((await request(createApp()).post("/api/v1"+path).send(body)).status).toBe(401);
 expect((await call(f,"post",path).send({})).status).toBe(422);
 expect((await call(f,"post",path).send(body)).status).toBe(409);
 const reader=await login({email:"reader@eqip.example",password:config.DEV_PASSWORD},undefined,randomUUID());expect((await call({...f,auth:reader},"post",path).send({...body,version:1})).status).toBe(403);
 expect((await db.lesson.findUniqueOrThrow({where:{id:lesson.body.id}})).feedbackTestId).toBeNull();expect(await db.testCase.count({where:{code:body.code}})).toBe(0);
});
