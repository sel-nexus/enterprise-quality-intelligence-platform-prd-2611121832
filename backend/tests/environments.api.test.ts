/** Exercise every resource HTTP endpoint against actual PostgreSQL and cookie sessions. */
import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { createApp } from "../src/app";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
/** Authenticate and provide a fresh complete resource contract. */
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
      name: "API environment app",
      segmentId: insuranceId,
    },
  });
  const input = {
    code: randomUUID(),
    name: "API environment",
    type: "QA",
    segmentId: insuranceId,
    ownerId: actor.userId,
    applicationIds: [app.id],
    availabilityStatus: "Available",
    healthStatus: "Healthy",
    activeUsers: 0,
    capacity: 5,
    lastRefreshDate: new Date(Date.now() - 1000).toISOString(),
    dataRefreshStatus: "Current",
  };
  return { auth, actor, app, input };
}
/** Send a browser-authenticated in-process request with origin and CSRF. */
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
/** Use stable exact booking boundaries to test overlaps. */
function booking(f: Awaited<ReturnType<typeof fixture>>, id: string) {
  return {
    environmentId: id,
    applicationId: f.app.id,
    ownerId: f.actor.userId,
    users: 2,
    startTime: new Date(Date.now() + 3600000).toISOString(),
    endTime: new Date(Date.now() + 7200000).toISOString(),
    purpose: "API synthetic booking",
    version: 1,
  };
}
it("creates, lists, reads, edits, validates, reserves, lists and cancels with persistence reread", async () => {
  const f = await fixture();
  const created = await call(f, "post", "/environments").send(f.input);
  expect(created.status).toBe(201);
  const id = created.body.id;
  await db.dataSet.create({data:{code:randomUUID(),name:"API environment reference",applicationId:f.app.id,segmentId:insuranceId,environmentId:id,ownerId:f.actor.userId,dataType:"Reference",sourceSystem:"Synthetic",sensitivity:"Internal",synthetic:true,expirationDate:new Date(Date.now()+86400000),refreshDate:new Date(),provisioningStatus:"Available",outcomeDigest:"synthetic-fixture",recordCount:10}});
  expect(
    (await call(f, "get", `/environments?applicationId=${f.app.id}`)).body
      .total,
  ).toBe(1);
  expect((await call(f, "get", `/environments/${id}`)).body.name).toBe(
    f.input.name,
  );
  const edited = await call(f, "patch", `/environments/${id}`).send({
    version: 1,
    name: "Edited QA",
  });
  expect(edited.status).toBe(200);
  const ready = await call(f, "post", `/environments/${id}/validate`).send({
    version: 2,
  });
  expect(ready.body.status).toBe("Ready");
  expect(
    (
      await db.environmentReadiness.findUniqueOrThrow({
        where: { id: ready.body.id },
      })
    ).environmentVersion,
  ).toBe(2);
  const reserve = await call(f, "post", "/reservations").send({
    ...booking(f, id),
    version: 2,
  });
  expect(reserve.status).toBe(201);
  expect(
    (await call(f, "get", `/reservations?environmentId=${id}`)).body.items[0]
      .id,
  ).toBe(reserve.body.id);
  const cancelled = await call(
    f,
    "post",
    `/reservations/${reserve.body.id}/cancel`,
  ).send({ version: 1 });
  expect(cancelled.status).toBe(200);
  expect(
    (await db.reservation.findUniqueOrThrow({ where: { id: reserve.body.id } }))
      .status,
  ).toBe("Cancelled");
});
it.each([
  { name: "unknown field", patch: { fake: true } },
  { name: "bad type", patch: { capacity: "5" } },
  { name: "bad status", patch: { healthStatus: "Good" } },
  { name: "missing name", patch: { name: undefined } },
  {
    name: "duplicate mappings",
    patch: { applicationIds: [insuranceId, insuranceId] },
  },
  {
    name: "future refresh",
    patch: { lastRefreshDate: "2999-01-01T00:00:00Z" },
  },
  {
    name: "unsafe monitoring",
    patch: { monitoringLink: "javascript:alert(1)" },
  },
  { name: "non-null future release", patch: { currentReleaseId: insuranceId } },
  {
    name: "wrong incident status",
    patch: {
      incidentHistory: [
        {
          code: "I",
          summary: "I",
          status: "Closed",
          occurredAt: "2026-01-01T00:00:00Z",
          resolvedAt: null,
        },
      ],
    },
  },
  { name: "naive time", patch: { lastRefreshDate: "2026-01-01T00:00:00" } },
])("rejects $name on creation", async ({ patch }) => {
  const f = await fixture();
  const result = await call(f, "post", "/environments").send({
    ...f.input,
    ...patch,
  });
  expect(result.status).toBe(422);
  expect(
    await db.environment.findUnique({ where: { code: f.input.code } }),
  ).toBeNull();
});
it("rejects malformed and missing detail, patch, readiness and cancellation IDs", async () => {
  const f = await fixture();
  for (const id of ["bad", randomUUID()]) {
    expect((await call(f, "get", `/environments/${id}`)).status).toBe(
      id === "bad" ? 422 : 404,
    );
    expect(
      (
        await call(f, "patch", `/environments/${id}`).send({
          version: 1,
          name: "Changed",
        })
      ).status,
    ).toBe(id === "bad" ? 422 : 404);
    expect(
      (
        await call(f, "post", `/environments/${id}/validate`).send({
          version: 1,
        })
      ).status,
    ).toBe(id === "bad" ? 422 : 404);
    expect(
      (await call(f, "post", `/reservations/${id}/cancel`).send({ version: 1 }))
        .status,
    ).toBe(id === "bad" ? 422 : 404);
  }
  expect((await call(f, "get", "/environments?page=0")).status).toBe(422);
  expect((await call(f, "get", "/reservations?environmentId=bad")).status).toBe(
    422,
  );
});
it("rejects duplicate codes, stale edits and invalid owner/mapping refs", async () => {
  const f = await fixture(),
    created = await call(f, "post", "/environments").send(f.input);
  expect((await call(f, "post", "/environments").send(f.input)).status).toBe(
    409,
  );
  expect(
    (
      await call(f, "patch", `/environments/${created.body.id}`).send({
        version: 99,
        name: "Stale",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call(f, "post", "/environments").send({
        ...f.input,
        code: randomUUID(),
        ownerId: randomUUID(),
      })
    ).status,
  ).toBe(422);
  const other = await db.segment.create({ data: { name: randomUUID() } });
  const app = await db.application.create({
    data: { name: "Other scope", code: randomUUID(), segmentId: other.id },
  });
  expect(
    (
      await call(f, "post", "/environments").send({
        ...f.input,
        code: randomUUID(),
        applicationIds: [app.id],
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await call(f, "post", "/environments").send({
        ...f.input,
        code: randomUUID(),
        applicationIds: [randomUUID()],
      })
    ).status,
  ).toBe(422);
});
it("requires real session, CSRF and origin on all unsafe resource endpoints", async () => {
  const f = await fixture();
  for (const path of [
    "/environments",
    "/reservations",
    `/environments/${randomUUID()}/validate`,
    `/reservations/${randomUUID()}/cancel`,
  ]) {
    expect(
      (
        await request(createApp())
          .post("/api/v1" + path)
          .send({})
      ).status,
    ).toBe(401);
    expect(
      (
        await request(createApp())
          .post("/api/v1" + path)
          .set("Cookie", `eqip_session=${f.auth.token}`)
          .set("Origin", config.origins[0])
          .send({})
      ).status,
    ).toBe(403);
  }
  expect((await request(createApp()).get("/api/v1/environments")).status).toBe(
    401,
  );
});
it("hides cross-scope details and denies read-only mutation, reservation and validation", async () => {
  const f = await fixture();
  const created = await call(f, "post", "/environments").send(f.input);
  const readOnly = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const reader = { ...f, auth: readOnly };
  expect(
    (
      await call(reader, "patch", `/environments/${created.body.id}`).send({
        version: 1,
        name: "Denied",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call(reader, "post", "/reservations").send(
        booking(f, created.body.id),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await call(
        reader,
        "post",
        `/environments/${created.body.id}/validate`,
      ).send({ version: 1 })
    ).status,
  ).toBe(403);
  const user = await db.user.findUniqueOrThrow({
    where: { email: "reader@eqip.example" },
  });
  await db.userScope.updateMany({
    where: { userId: user.id },
    data: { applicationId: f.app.id },
  });
  const other = await fixture();
  const hidden = await call(other, "post", "/environments").send(other.input);
  expect(
    (await call(reader, "get", `/environments/${hidden.body.id}`)).status,
  ).toBe(404);
  expect(
    (await call(reader, "get", `/environments?applicationId=${other.app.id}`))
      .body.total,
  ).toBe(0);
  await db.userScope.updateMany({
    where: { userId: user.id },
    data: { applicationId: null },
  });
});
it("rejects unauthorized reservation owner, wrong mapping, exhausted capacity and bad times", async () => {
  const f = await fixture(),
    created = await call(f, "post", "/environments").send(f.input),
    body = booking(f, created.body.id);
  const reader = await db.user.findUniqueOrThrow({
    where: { email: "reader@eqip.example" },
  });
  for (const patch of [
    { ownerId: reader.id },
    { applicationId: randomUUID() },
    { endTime: body.startTime },
    { startTime: "2000-01-01T00:00:00Z" },
    { startTime: "no" },
    { users: 0 },
  ])
    expect(
      (await call(f, "post", "/reservations").send({ ...body, ...patch }))
        .status,
    ).toBe(422);
  expect(
    (await call(f, "post", "/reservations").send({ ...body, users: 6 })).status,
  ).toBe(409);
  expect(
    (
      await call(f, "post", "/reservations").send({
        ...body,
        environmentId: randomUUID(),
      })
    ).status,
  ).toBe(404);
  expect(
    (await call(f, "post", "/reservations").send({ ...body, version: 2 }))
      .status,
  ).toBe(409);
  expect(
    await db.reservation.count({ where: { environmentId: created.body.id } }),
  ).toBe(0);
});
it("rejects concurrent overlaps and permits retry after cancellation", async () => {
  const f = await fixture(),
    created = await call(f, "post", "/environments").send(f.input),
    body = booking(f, created.body.id);
  const results = await Promise.all([
    call(f, "post", "/reservations").send(body),
    call(f, "post", "/reservations").send(body),
  ]);
  expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
  const item = results.find((x) => x.status === 201)!.body;
  expect(
    (
      await call(f, "patch", `/environments/${created.body.id}`).send({
        version: 1,
        availabilityStatus: "Maintenance",
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call(f, "post", `/reservations/${item.id}/cancel`).send({
        version: 1,
      })
    ).status,
  ).toBe(200);
  expect((await call(f, "post", "/reservations").send(body)).status).toBe(201);
});

it.each(["q=x", "healthStatus=Healthy", "availabilityStatus=Available", "type=QA", "segmentId=bad", "sort=name", "direction=asc", "status=Active", "startDate=bad", "startDate=2027-01-02T00:00:00Z&endDate=2027-01-01T00:00:00Z", "pageSize=101"])("strict reservation query rejects %s", async query => {
  const f = await fixture();
  expect((await call(f, "get", `/reservations?${query}`)).status).toBe(422);
});
it("reservation status, dates, application, owner and paging filter actual persisted history", async () => {
  const f = await fixture();
  const env = (await call(f, "post", "/environments").send(f.input)).body;
  const body = booking(f, env.id);
  const first = (await call(f, "post", "/reservations").send(body)).body;
  const second = (await call(f, "post", "/reservations").send({ ...body, startTime: body.endTime, endTime: new Date(+new Date(body.endTime)+3600000).toISOString() })).body;
  const query = `environmentId=${env.id}&applicationId=${f.app.id}&ownerId=${f.actor.userId}&status=Reserved&pageSize=1`;
  const page = await call(f, "get", `/reservations?${query}&page=2`);
  expect(page.status).toBe(200);
  expect(page.body).toMatchObject({ total: 2, page: 2, pageSize: 1, items: [{ id: first.id }] });
  const window = await call(f, "get", `/reservations?${query}&startDate=${encodeURIComponent(body.endTime)}`);
  expect(window.body).toMatchObject({ total: 1, items: [{ id: second.id }] });
  await call(f, "post", `/reservations/${first.id}/cancel`).send({ version: 1 });
  expect((await call(f, "get", `/reservations?environmentId=${env.id}&status=Cancelled`)).body.items[0].id).toBe(first.id);
  expect((await call(f, "get", `/reservations?${query}&ownerId=${randomUUID()}`)).status).toBe(422);
});
