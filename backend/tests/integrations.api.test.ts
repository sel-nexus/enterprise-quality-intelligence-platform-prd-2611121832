/** Verify every HTTP endpoint against real PostgreSQL, session security and durable rereads. */
import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import { createApp } from "../src/app";
import * as service from "../src/features/integrations/service";
import * as repo from "../src/features/integrations/repository";
/** Create independent integration fixtures without changing seeded policy or catalog. */
export async function fixture(scenario = "success", name?: string) {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const row = await db.integration.create({
    data: {
      name: name ?? randomUUID(),
      systemType: "Capacity",
      segmentId: insuranceId,
      ownerId: actor.userId,
      dataObjects: ["Capacity Snapshots"],
      simulationScenario: scenario,
      retryDelayMs: 1,
    },
  });
  return { auth, actor, row };
}

/** Send actual HTTP requests with cookie, origin and CSRF proof. */
function call(
  f: Awaited<ReturnType<typeof fixture>>,
  method: "get" | "patch" | "post",
  path: string,
) {
  return request(createApp())
    [method]("/api/v1" + path)
    .set("Cookie", `eqip_session=${f.auth.token}`)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", f.auth.dto.csrfToken);
}
it("covers catalog detail PATCH sync history and persisted successful output", async () => {
  const f = await fixture();
  expect(
    (await call(f, "get", "/integrations?q=" + f.row.name)).body.total,
  ).toBe(1);
  expect(
    (await call(f, "get", "/integrations/" + f.row.id)).body.simulated,
  ).toBe(true);
  expect(
    (
      await call(f, "patch", "/integrations/" + f.row.id).send({
        version: 1,
        retryLimit: 1,
      })
    ).status,
  ).toBe(200);
  const q = await call(f, "post", `/integrations/${f.row.id}/sync`).send({
    version: 2,
  });
  expect(q.status).toBe(202);
  const job = await db.integrationJob.update({
    where: { id: q.body.jobId },
    data: {
      status: "Running",
      workerId: "api-worker",
      attempts: 1,
      leaseUntil: new Date(Date.now() + 60000),
    },
  });
  await service.run(job);
  const h = await call(f, "get", `/integrations/${f.row.id}/history`);
  expect(h.body.total).toBe(1);
  expect(h.body.items[0].status).toBe("Succeeded");
  expect(h.body.items[0].output.simulated).toBe(true);
  expect(
    (await db.integration.findUniqueOrThrow({ where: { id: f.row.id } }))
      .lastSync,
  ).not.toBeNull();
});
it("covers own notifications/preferences GET PATCH with readstate and preference audit reread", async () => {
  const f = await fixture();
  const prefs = await call(f, "get", "/notification-preferences");
  expect(prefs.status).toBe(200);
  const saved = await call(f, "patch", "/notification-preferences").send({
    version: prefs.body.version,
    channels: ["InApp", "Slack"],
    triggers: ["Integration Sync Failure"],
  });
  expect(saved.status).toBe(200);
  const ev = await repo.transaction((tx) =>
    service.event(tx, {
      sourceKey: randomUUID(),
      segmentId: insuranceId,
      resource: "integrations",
      trigger: "Integration Sync Failure",
      entityId: f.row.id,
    }),
  );
  while (await service.deliver()) {}
  const n = await call(f, "get", "/notifications?channel=InApp&pageSize=100");
  expect(n.status).toBe(200);
  const row = n.body.items.find(
    (x: { eventId: string }) => x.eventId === ev.id,
  );
  expect(row).toBeTruthy();
  expect(
    (
      await call(f, "patch", "/notifications").send({
        id: row.id,
        version: 1,
        read: true,
      })
    ).status,
  ).toBe(200);
  expect(
    (await db.notification.findUniqueOrThrow({ where: { id: row.id } }))
      .version,
  ).toBe(2);
  expect(
    (
      await call(f, "get", "/notifications?channel=Slack&pageSize=100")
    ).body.items.some((x: { eventId: string }) => x.eventId === ev.id),
  ).toBe(true);
  await service.patchPreferences(
    f.actor,
    {
      version: saved.body.version,
      channels: prefs.body.channels,
      triggers: prefs.body.triggers,
    },
    randomUUID(),
  );
});
it("rejects invalid unknown missing stale duplicate and CSRF/origin requests", async () => {
  const f = await fixture();
  for (const path of [
    "/integrations",
    "/notifications",
    "/notification-preferences",
  ])
    expect((await request(createApp()).get("/api/v1" + path)).status).toBe(401);
  for (const path of [
    "/integrations?sort=secret",
    "/notifications?userId=" + f.actor.userId,
  ])
    expect((await call(f, "get", path)).status).toBe(422);
  expect((await call(f, "get", "/integrations/" + randomUUID())).status).toBe(
    404,
  );
  expect((await call(f, "get", "/integrations/invalid/history")).status).toBe(
    422,
  );
  expect(
    (
      await call(f, "patch", "/integrations/" + f.row.id).send({
        version: 1,
        credential: "no",
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await call(f, "post", `/integrations/${f.row.id}/sync`).send({
        version: 9,
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call(f, "post", `/integrations/${f.row.id}/sync`).send({
        version: 1,
      })
    ).status,
  ).toBe(202);
  expect(
    (
      await call(f, "post", `/integrations/${f.row.id}/sync`).send({
        version: 2,
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await call(f, "patch", "/notifications").send({
        id: randomUUID(),
        version: 1,
        read: true,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await call(f, "patch", "/notification-preferences").send({
        version: 1,
        channels: ["SMS"],
        triggers: [],
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await request(createApp())
        .patch("/api/v1/notification-preferences")
        .set("Cookie", `eqip_session=${f.auth.token}`)
        .set("Origin", config.origins[0])
        .send({ version: 1, channels: [], triggers: [] })
    ).status,
  ).toBe(403);
});
it("reader can inspect scoped metadata but cannot configure or execute", async () => {
  const f = await fixture();
  f.auth = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect((await call(f, "get", "/integrations/" + f.row.id)).status).toBe(200);
  expect(
    (
      await call(f, "patch", "/integrations/" + f.row.id).send({
        version: 1,
        retryLimit: 1,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call(f, "post", `/integrations/${f.row.id}/sync`).send({
        version: 1,
      })
    ).status,
  ).toBe(403);
  expect(
    (await call(f, "get", `/integrations/${f.row.id}/history`)).body.total,
  ).toBe(0);
});

it.each([
  ["get", "/integrations"],
  ["get", "/integrations/ID"],
  ["patch", "/integrations/ID"],
  ["post", "/integrations/ID/sync"],
  ["get", "/integrations/ID/history"],
  ["get", "/notifications"],
  ["patch", "/notifications"],
  ["get", "/notification-preferences"],
  ["patch", "/notification-preferences"],
] as const)(
  "%s %s requires an authenticated session individually",
  async (method, path) => {
    const f = await fixture();
    expect(
      (
        await request(createApp())
          [method]("/api/v1" + path.replace("ID", f.row.id))
          .send({})
      ).status,
    ).toBe(401);
  },
);
it.each(["/integrations/ID", "/integrations/ID/history"] as const)(
  "GET %s rejects missing entities and malformed/unknown queries",
  async (path) => {
    const f = await fixture();
    expect(
      (await call(f, "get", path.replace("ID", randomUUID()))).status,
    ).toBe(404);
    expect(
      (await call(f, "get", path.replace("ID", f.row.id) + "?unknown=1"))
        .status,
    ).toBe(422);
  },
);
it.each([
  ["patch", "/integrations/ID"],
  ["post", "/integrations/ID/sync"],
  ["patch", "/notifications"],
  ["patch", "/notification-preferences"],
] as const)(
  "%s %s rejects missing body, CSRF and hostile Origin individually",
  async (method, path) => {
    const f = await fixture();
    const url = path.replace("ID", f.row.id);
    expect((await call(f, method, url).send({})).status).toBe(422);
    expect(
      (
        await request(createApp())
          [method]("/api/v1" + url)
          .set("Cookie", `eqip_session=${f.auth.token}`)
          .set("Origin", config.origins[0])
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await call(f, method, url)
          .set("Origin", "https://hostile.example")
          .send({})
      ).status,
    ).toBe(403);
  },
);
it.each(["patch", "post"] as const)(
  "%s integration rejects missing and stale versions without writing",
  async (method) => {
    const f = await fixture();
    const suffix = method === "post" ? "/sync" : "";
    const body =
      method === "post" ? { version: 1 } : { version: 1, retryLimit: 1 };
    expect(
      (
        await call(f, method, "/integrations/" + randomUUID() + suffix).send(
          body,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await call(f, method, "/integrations/" + f.row.id + suffix).send({
          ...body,
          version: 99,
        })
      ).status,
    ).toBe(409);
    expect(
      (await db.integration.findUniqueOrThrow({ where: { id: f.row.id } }))
        .version,
    ).toBe(1);
  },
);
it("notification PATCH hides other-user and revoked-source rows and rejects stale read state", async () => {
  const f = await fixture();
  const ev = await repo.transaction((tx) =>
    service.event(tx, {
      sourceKey: randomUUID(),
      segmentId: insuranceId,
      resource: "integrations",
      trigger: "Integration Sync Failure",
      entityId: f.row.id,
    }),
  );
  const row = await db.notification.create({
    data: {
      eventId: ev.id,
      userId: f.actor.userId,
      segmentId: insuranceId,
      resource: "integrations",
      trigger: ev.trigger,
      channel: "InApp",
      deliveryStatus: "Available",
    },
  });
  expect(
    (
      await call(f, "patch", "/notifications").send({
        id: row.id,
        version: 7,
        read: true,
      })
    ).status,
  ).toBe(409);
  f.auth = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect(
    (
      await call(f, "patch", "/notifications").send({
        id: row.id,
        version: 1,
        read: true,
      })
    ).status,
  ).toBe(404);
  const hidden = await db.notification.create({
    data: {
      eventId: ev.id,
      userId: (await resolveSession(f.auth.token)).actor.userId,
      segmentId: insuranceId,
      resource: "no-grant",
      trigger: ev.trigger,
      channel: "InApp",
      deliveryStatus: "Available",
    },
  });
  expect(
    (
      await call(f, "patch", "/notifications").send({
        id: hidden.id,
        version: 1,
        read: true,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await call(
        f,
        "get",
        "/notifications?trigger=Integration%20Sync%20Failure",
      )
    ).body.items.some((x: { id: string }) => x.id === hidden.id),
  ).toBe(false);
  expect(
    (await db.notification.findUniqueOrThrow({ where: { id: row.id } })).readAt,
  ).toBeNull();
});
it("preferences GET/PATCH reject selectors, unknown/duplicate trigger/channel and stale changes", async () => {
  const f = await fixture();
  expect(
    (await call(f, "get", "/notification-preferences?userId=" + f.actor.userId))
      .status,
  ).toBe(422);
  const pref = (await call(f, "get", "/notification-preferences")).body;
  for (const body of [
    { ...pref, channels: ["SMS"], triggers: [] },
    { version: pref.version, channels: ["InApp", "InApp"], triggers: [] },
    { version: pref.version, channels: [], triggers: ["fabricated"] },
    {
      version: pref.version,
      channels: [],
      triggers: ["Release Ready", "Release Ready"],
    },
    { version: pref.version, channels: [], triggers: [], userId: randomUUID() },
  ]) {
    expect(
      (await call(f, "patch", "/notification-preferences").send(body)).status,
    ).toBe(422);
  }
  expect(
    (
      await call(f, "patch", "/notification-preferences").send({
        version: pref.version,
        channels: [],
        triggers: [],
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call(f, "patch", "/notification-preferences").send({
        version: pref.version,
        channels: ["Email"],
        triggers: [],
      })
    ).status,
  ).toBe(409);
  expect(
    (await call(f, "get", "/notification-preferences")).body.channels,
  ).toEqual([]);
});
it("catalog and notification GET validate paging/sorting and keep search literal", async () => {
  const f = await fixture();
  for (const url of [
    "/integrations?pageSize=101",
    "/integrations?direction=sideways",
    "/notifications?sort=status",
    "/notifications?unread=yes",
    "/notifications?page=0",
  ])
    expect((await call(f, "get", url)).status).toBe(422);
  expect(
    (await call(f, "get", "/integrations?q=%27%20OR%201%3D1--")).body.total,
  ).toBe(0);
  expect(
    (
      await call(
        f,
        "get",
        "/notifications?sort=trigger&direction=asc&pageSize=1",
      )
    ).status,
  ).toBe(200);
});
