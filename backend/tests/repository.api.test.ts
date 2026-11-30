/** Exercise repository HTTP contracts using real cookie sessions and PostgreSQL. */
import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
/** Authenticate a real user and attach mutation proofs. */
async function fixture(email = "admin@eqip.example") {
  const app = createApp();
  const login = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email, password: config.DEV_PASSWORD });
  expect(login.status).toBe(200);
  const application = await db.application.create({
    data: {
      code: randomUUID(),
      name: "HTTP repository",
      segmentId: insuranceId,
    },
  });
  const call = (method: "get" | "post" | "patch", path: string) =>
    request(app)
      [method]("/api/v1" + path)
      .set("Cookie", login.headers["set-cookie"][0])
      .set("Origin", config.origins[0])
      .set("X-CSRF-Token", login.body.csrfToken);
  const input = {
    code: randomUUID(),
    name: "HTTP test",
    type: "ApiTest",
    testingType: "API",
    applicationId: application.id,
    ownerId: login.body.user.id,
    priority: "Medium",
    status: "Active",
    automationStatus: "Automated",
    framework: "Vitest",
    coverageArea: "Contract",
    portfolio: "CTO",
    project: "Claims",
    tags: [],
    evidenceRequirements: [],
    linkedRequirementId: null,
    linkedStoryId: null,
    linkedReleaseId: null,
  };
  return { call, input, app };
}
it("persists CRUD/action/history responses and independent approval", async () => {
  const { call, input } = await fixture();
  const created = await call("post", "/tests").send(input);
  expect(created.status).toBe(201);
  const id = created.body.id;
  expect((await call("get", `/tests/${id}`)).body.code).toBe(input.code);
  expect(
    (
      await call("patch", `/tests/${id}`).send({
        version: 1,
        name: "Edited HTTP",
      })
    ).status,
  ).toBe(200);
  expect(
    (await call("patch", `/tests/${id}`).send({ version: 1, name: "Stale" }))
      .status,
  ).toBe(409);
  expect(
    (
      await call("post", `/tests/${id}/approve`).send({
        version: 2,
        reason: "Self",
      })
    ).status,
  ).toBe(403);
  const reviewer = await db.user.findUniqueOrThrow({ where: { email: "reviewer@eqip.example" } });
  const review = await fixture("reviewer@eqip.example");
  expect(
    (
      await review
        .call("post", `/tests/${id}/approve`)
        .send({ version: 2, reason: "Independent review" })
    ).status,
  ).toBe(200);
  expect(
    (await db.testCase.findUniqueOrThrow({ where: { id } })).approvedById,
  ).toBe(reviewer.id);
  expect(
    (
      await call("post", `/tests/${id}/clone`).send({
        version: 3,
        reason: "Reuse",
        code: randomUUID(),
        name: "Copy",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call("post", `/tests/${id}/retire`).send({
        version: 3,
        reason: "Obsolete",
      })
    ).status,
  ).toBe(200);
  expect((await call("get", `/tests/${id}/versions`)).body.items).toHaveLength(
    4,
  );
  expect(
    (
      await call(
        "get",
        `/tests?applicationId=${input.applicationId}&status=Retired`,
      )
    ).body.total,
  ).toBe(1);
});
it("rejects unauthenticated, invalid, duplicate, absent and atomic-import failures", async () => {
  const { call, input, app } = await fixture();
  expect((await request(app).get("/api/v1/tests")).status).toBe(401);
  for (const invalid of [
    {},
    { ...input, type: "Bad" },
    { ...input, priority: 4 },
    { ...input, version: 1 },
    { ...input, linkedReleaseId: randomUUID() },
  ])
    expect((await call("post", "/tests").send(invalid)).status).toBe(422);
  expect((await call("get", `/tests/${randomUUID()}`)).status).toBe(404);
  expect((await call("get", "/tests?pageSize=101")).status).toBe(422);
  expect(
    (await call("post", "/tests/import").send({ items: [input, input] }))
      .status,
  ).toBe(409);
  expect(await db.testCase.count({ where: { code: input.code } })).toBe(0);
  expect(
    (await call("post", "/tests/import").send({ items: [input] })).status,
  ).toBe(201);
  expect((await call("post", "/tests").send(input)).status).toBe(409);
  const reader = await fixture("reader@eqip.example");
  expect((await reader.call("post", "/tests").send(reader.input)).status).toBe(
    403,
  );
});
it("persists suite membership and enforces version and input contracts", async () => {
  const { call, input } = await fixture();
  const test = await call("post", "/tests").send(input);
  const body = {
    code: randomUUID(),
    name: "HTTP suite",
    type: "SmokeSuite",
    applicationId: input.applicationId,
    ownerId: input.ownerId,
    testIds: [test.body.id],
    executionFrequency: "PerBuild",
    environmentRequirements: [],
    testDataRequirements: [],
    linkedReleaseIds: [],
  };
  const suite = await call("post", "/suites").send(body);
  expect(suite.status).toBe(201);
  expect(suite.body.automationCoverage).toBe(100);
  expect(suite.body.lastExecutionResult).toBeNull();
  expect((await call("get", `/suites/${suite.body.id}`)).body.testIds).toEqual([
    test.body.id,
  ]);
  expect(
    (await call("get", `/suites?applicationId=${input.applicationId}`)).body
      .total,
  ).toBe(1);
  expect(
    (
      await call("patch", `/suites/${suite.body.id}`).send({
        version: 1,
        name: "Changed suite",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call("patch", `/suites/${suite.body.id}`).send({
        version: 1,
        name: "Stale",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call("post", "/suites").send({
        ...body,
        code: randomUUID(),
        testIds: [randomUUID()],
      })
    ).status,
  ).toBe(422);
  expect(
    await db.suiteMembership.count({ where: { suiteId: suite.body.id } }),
  ).toBe(1);
});

it("denies mutation without CSRF and hides tests in an unassigned segment", async () => {
  const { call, input, app } = await fixture();
  const other = await db.segment.create({ data: { name: randomUUID() } });
  const hiddenApp = await db.application.create({
    data: { name: "Hidden", code: randomUUID(), segmentId: other.id },
  });
  const created = await call("post", "/tests").send({
    ...input,
    applicationId: hiddenApp.id,
    ownerId: input.ownerId,
  });
  expect(created.status).toBe(422);
  expect((await request(app).post("/api/v1/tests").send(input)).status).toBe(
    401,
  );
  const login = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email: "admin@eqip.example", password: config.DEV_PASSWORD });
  expect(
    (
      await request(app)
        .post("/api/v1/tests")
        .set("Cookie", login.headers["set-cookie"][0])
        .set("Origin", config.origins[0])
        .send(input)
    ).status,
  ).toBe(403);
  const reader = await fixture("reader@eqip.example");
  expect(
    (await reader.call("get", `/tests?segmentId=${other.id}`)).body.total,
  ).toBe(0);
});

it("returns missing and invalid action statuses without committing side effects",async()=>{
 const {call,input}=await fixture();const created=await call("post","/tests").send(input);const id=created.body.id;
 const before=await db.auditEvent.count();
 for(const op of ["approve","clone","retire"]) {
 const extra=op==="clone"?{code:randomUUID(),name:"Clone"}:{};
 expect((await call("post",`/tests/${randomUUID()}/${op}`).send({version:1,reason:"Missing",...extra})).status).toBe(404);
 expect((await call("post",`/tests/${id}/${op}`).send({version:2,reason:"Stale",...extra})).status).toBe(409);
 expect((await call("post",`/tests/${id}/${op}`).send({version:1,reason:"",...extra})).status).toBe(422);
 }
 expect((await call("patch",`/tests/${randomUUID()}`).send({version:1,name:"Missing"})).status).toBe(404);
 expect((await call("get",`/tests/${randomUUID()}/versions`)).status).toBe(404);
 expect((await call("get",`/suites/${randomUUID()}`)).status).toBe(404);
 expect((await call("patch",`/suites/${randomUUID()}`).send({version:1,name:"Missing"})).status).toBe(404);
 expect(await db.auditEvent.count()).toBe(before);expect(await db.testVersion.count({where:{testId:id}})).toBe(1);
});
it("rejects cross-application memberships and duplicate suites while retaining original membership",async()=>{
 const {call,input}=await fixture();const test=await call("post","/tests").send(input);
 const other=await fixture();const foreign=await other.call("post","/tests").send(other.input);
 const body={code:randomUUID(),name:"Scoped suite",type:"RegressionSuite",applicationId:input.applicationId,ownerId:input.ownerId,testIds:[test.body.id],executionFrequency:"Daily",environmentRequirements:["QA"],testDataRequirements:[],linkedReleaseIds:[]};
 const suite=await call("post","/suites").send(body);expect(suite.status).toBe(201);
 const before=await db.auditEvent.count();
 expect((await call("post","/suites").send(body)).status).toBe(409);
 expect((await call("patch",`/suites/${suite.body.id}`).send({version:1,testIds:[foreign.body.id]})).status).toBe(422);
 expect((await call("patch",`/suites/${suite.body.id}`).send({version:1,testIds:[test.body.id,test.body.id]})).status).toBe(422);
 expect((await call("patch",`/suites/${suite.body.id}`).send({version:1,applicationId:other.input.applicationId})).status).toBe(409);
 expect((await call("get",`/suites/${suite.body.id}`)).body.testIds).toEqual([test.body.id]);expect(await db.auditEvent.count()).toBe(before);
});
it("rolls back valid-first invalid-reference imports including all snapshots and audit",async()=>{
 const {call,input}=await fixture();const histories=await db.testVersion.count();const audits=await db.auditEvent.count();
 expect((await call("post","/tests/import").send({items:[input,{...input,code:randomUUID(),ownerId:randomUUID()}]})).status).toBe(422);
 expect(await db.testCase.count({where:{code:input.code}})).toBe(0);expect(await db.testVersion.count()).toBe(histories);expect(await db.auditEvent.count()).toBe(audits);
});
it("hides genuinely persisted cross-scope detail, history, suites and metrics from reader and reviewer",async()=>{
 const {call,input}=await fixture(); const segment=await db.segment.create({data:{name:randomUUID()}});
 const application=await db.application.create({data:{code:randomUUID(),name:"Hidden repository",segmentId:segment.id}});
 const owner=await db.user.findUniqueOrThrow({where:{email:"admin@eqip.example"}}); const role=await db.role.findUniqueOrThrow({where:{name:"Platform Administrator"}});
 const assignment=await db.userScope.create({data:{userId:owner.id,roleId:role.id,segmentId:segment.id}});
 try {
 const test=await call("post","/tests").send({...input,applicationId:application.id});expect(test.status).toBe(201);
 const suite=await call("post","/suites").send({code:randomUUID(),name:"Hidden suite",type:"SmokeSuite",applicationId:application.id,ownerId:owner.id,testIds:[test.body.id],executionFrequency:"OnDemand",environmentRequirements:[],testDataRequirements:[],linkedReleaseIds:[]});expect(suite.status).toBe(201);
 for(const email of ["reader@eqip.example","reviewer@eqip.example"]) {
 const restricted=await fixture(email);
 for(const path of [`/tests/${test.body.id}`,`/tests/${test.body.id}/versions`,`/suites/${suite.body.id}`]) expect((await restricted.call("get",path)).status).toBe(404);
 expect((await restricted.call("get",`/tests?applicationId=${application.id}`)).body.metrics.active).toBe(0);
 expect((await restricted.call("get",`/suites?applicationId=${application.id}`)).body.total).toBe(0);
 expect((await restricted.call("post",`/tests/${test.body.id}/approve`).send({version:1,reason:"Hidden"})).status).toBe(404);
 }
 } finally {await db.userScope.delete({where:{id:assignment.id}});}
});
