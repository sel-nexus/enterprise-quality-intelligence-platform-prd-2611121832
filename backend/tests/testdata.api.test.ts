/** Verify real PostgreSQL transitions, safety and rollback with database rereads. */
import request from "supertest";
import { createApp } from "../src/app";
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/testdata/service";
import * as repo from "../src/features/testdata/repository";
/** Build independent mapped fixtures without modifying grants or existing records. */
async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: { code: randomUUID(), name: "Data fixture", segmentId: insuranceId },
  });
  const env = await db.environment.create({
    data: {
      code: randomUUID(),
      name: "Data QA",
      type: "QA",
      segmentId: insuranceId,
      ownerId: actor.userId,
      availabilityStatus: "Available",
      healthStatus: "Healthy",
      capacity: 10,
      dataRefreshStatus: "Current",
      lastRefreshDate: new Date(),
      applications: { create: { applicationId: app.id } },
    },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Data suite",
      type: "SmokeSuite",
      applicationId: app.id,
      ownerId: actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  const input = {
    code: randomUUID(),
    name: "Synthetic data",
    applicationId: app.id,
    segmentId: insuranceId,
    environmentId: env.id,
    ownerId: actor.userId,
    dataType: "Reference",
    sourceSystem: "Synthetic source",
    sensitivity: "PHI",
    synthetic: true,
    expirationDate: new Date(Date.now() + 86400000).toISOString(),
    suiteIds: [suite.id],
  };
  return { auth, actor, app, env, suite, input };
}
/** Send real authenticated HTTP requests with origin and mutation proof. */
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
it("exercises every dataset endpoint and rereads durable outcomes", async () => {
  const f = await fixture();
  const created = await call(f, "post", "/datasets").send(f.input);
  expect(created.status).toBe(201);
  const id = created.body.id;
  expect(
    (await call(f, "get", `/datasets?applicationId=${f.app.id}`)).body.total,
  ).toBe(1);
  expect((await call(f, "get", `/datasets/${id}`)).body.sourceSystem).toBe(
    "Restricted source",
  );
  expect(
    (
      await call(f, "patch", `/datasets/${id}`).send({
        version: 1,
        name: "HTTP edited",
      })
    ).status,
  ).toBe(200);
  for (const [i, action] of [
    "provision",
    "mask",
    "refresh",
    "retire",
  ].entries()) {
    const result = await call(f, "post", `/datasets/${id}/${action}`).send({
      version: i + 2,
    });
    expect(result.status).toBe(200);
  }
  expect((await db.dataSet.findUniqueOrThrow({ where: { id } })).version).toBe(
    6,
  );
  expect(await db.dataOperation.count({ where: { datasetId: id } })).toBe(6);
});
it("exercises request create list detail fulfill with DB reread", async () => {
  const f = await fixture();
  const { ownerId, ...input } = f.input;
  const row = await call(f, "post", "/data-requests").send(input);
  expect(row.status).toBe(201);
  expect(
    (await call(f, "get", `/data-requests?applicationId=${f.app.id}`)).body
      .total,
  ).toBe(1);
  expect(
    (await call(f, "get", `/data-requests/${row.body.id}`)).body.status,
  ).toBe("Pending");
  const result = await call(
    f,
    "post",
    `/data-requests/${row.body.id}/action`,
  ).send({ version: 1, action: "fulfill", ownerId });
  expect(result.status).toBe(200);
  expect(
    (await db.dataRequest.findUniqueOrThrow({ where: { id: row.body.id } }))
      .datasetId,
  ).toBe(result.body.datasetId);
});
it("rejects unauthenticated missing invalid duplicate stale and CSRF requests", async () => {
  const f = await fixture();
  expect((await request(createApp()).get("/api/v1/datasets")).status).toBe(401);
  expect(
    (
      await call(f, "post", "/datasets").send({
        ...f.input,
        payload: "Forbidden raw data",
      })
    ).status,
  ).toBe(422);
  expect((await call(f, "get", "/datasets?sort=arbitrary")).status).toBe(422);
  expect((await call(f, "get", `/datasets/${randomUUID()}`)).status).toBe(404);
  const row = await call(f, "post", "/datasets").send(f.input);
  expect((await call(f, "post", "/datasets").send(f.input)).status).toBe(409);
  expect(
    (
      await call(f, "post", `/datasets/${row.body.id}/mask`).send({
        version: 10,
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await request(createApp())
        .post("/api/v1/datasets")
        .set("Cookie", `eqip_session=${f.auth.token}`)
        .set("Origin", config.origins[0])
        .send(f.input)
    ).status,
  ).toBe(403);
  expect((await call(f, "get", `/data-requests/${randomUUID()}`)).status).toBe(
    404,
  );
  expect(
    (
      await call(f, "post", `/data-requests/${randomUUID()}/action`).send({
        version: 1,
        action: "invalid",
      })
    ).status,
  ).toBe(422);
});
it("denies reader mutations but allows scoped safe metadata", async () => {
  const f = await fixture();
  const row = await service.create(f.actor, f.input, randomUUID());
  f.auth = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect((await call(f, "get", `/datasets/${row.id}`)).status).toBe(200);
  expect(
    (
      await call(f, "post", `/datasets/${row.id}/provision`).send({
        version: 1,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call(f, "patch", `/datasets/${row.id}`).send({
        version: 1,
        name: "Denied",
      })
    ).status,
  ).toBe(403);
});

it("returns compatible request suite arrays backed by foreign keys and rejects duplicate mappings",async()=>{
 const f=await fixture();const {ownerId,...input}=f.input;
 const created=await call(f,"post","/data-requests").send({...input,requirementKeys:["Synthetic reference"]});
 expect(created.status).toBe(201);expect(created.body.suiteIds).toEqual([f.suite.id]);
 expect(await db.requestSuite.count({where:{requestId:created.body.id}})).toBe(1);
 expect((await call(f,"post","/data-requests").send({...input,code:randomUUID(),suiteIds:[f.suite.id,f.suite.id]})).status).toBe(422);
});
