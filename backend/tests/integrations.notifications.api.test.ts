/** Verify snapshot paging, scoped counts and nonblocking reads on real PostgreSQL. */
import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import { createApp } from "../src/app";
import * as service from "../src/features/integrations/service";

/** Persist a real session and direct notification fixtures, without worker chains. */
async function fixture(
  ownCount = 40,
  recipientCount = 0,
  rowsPerRecipient = 0,
) {
  const source = await db.user.findUniqueOrThrow({
    where: { email: "reader@eqip.example" },
    include: { scopes: true },
  });
  const email = randomUUID() + "@eqip.example";
  await db.user.create({
    data: {
      email,
      name: "Independent notification reader",
      status: "Active",
      roleId: source.roleId,
      passwordHash: source.passwordHash,
      scopes: {
        create: source.scopes.map((x) => ({
          segmentId: x.segmentId,
          applicationId: x.applicationId,
          roleId: x.roleId,
        })),
      },
    },
  });
  const auth = await login(
    { email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const event = await db.notificationEvent.create({
    data: {
      sourceKey: randomUUID(),
      segmentId: insuranceId,
      resource: "integrations",
      trigger: "Integration Sync Failure",
      entityId: randomUUID(),
      processedAt: new Date(),
    },
  });
  const recipients = Array.from({ length: recipientCount }, () => ({
    id: randomUUID(),
    email: randomUUID() + "@eqip.example",
    name: "Other recipient",
    roleId: source.roleId,
    passwordHash: source.passwordHash,
  }));
  if (recipients.length) await db.user.createMany({ data: recipients });
  const events = Array.from(
    { length: Math.max(ownCount, rowsPerRecipient) },
    () => ({
      id: randomUUID(),
      sourceKey: randomUUID(),
      segmentId: insuranceId,
      resource: "integrations",
      trigger: event.trigger,
      entityId: event.entityId,
      processedAt: new Date(),
    }),
  );
  await db.notificationEvent.createMany({ data: events });
  const own = events.slice(0, ownCount).map((e) => ({
    id: randomUUID(),
    userId: actor.userId,
    eventId: e.id,
    segmentId: insuranceId,
    resource: "integrations",
    trigger: event.trigger,
    channel: "InApp",
    deliveryStatus: "Available",
    createdAt: new Date("2025-01-01T00:00:00Z"),
  }));
  await db.notification.createMany({ data: own });
  for (const u of recipients)
    await db.notification.createMany({
      data: events.slice(0, rowsPerRecipient).map((e) => ({
        ...own[0],
        id: randomUUID(),
        userId: u.id,
        eventId: e.id,
      })),
    });
  const app = createApp();
  const get = (query = "") =>
    request(app)
      .get("/api/v1/notifications" + query)
      .set("Cookie", `eqip_session=${auth.token}`);
  return { actor, auth, event, own, get };
}

it("pages a many-recipient table with exact owned totals, stable ties and empty-page counts", async () => {
  const f = await fixture(200, 100, 200); // 20,200 rows; 100 unrelated recipients.
  const first = await f.get("?pageSize=1");
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({
    total: 200,
    unreadCount: 200,
    pageSize: 1,
  });
  expect(first.body.items).toHaveLength(1);
  const ids = f.own.map((x) => x.id).sort();
  expect(first.body.items[0]).toMatchObject({
    id: ids[0],
    userId: f.actor.userId,
    version: 1,
    readAt: null,
  });
  expect(first.body.items[0].createdAt).toBe("2025-01-01T00:00:00.000Z");
  const next = await f.get("?pageSize=1&page=2");
  expect(next.body.items[0].id).toBe(ids[1]);
  for (const sort of ["createdAt", "trigger", "channel"]) {
    const page = await f.get(`?pageSize=1&sort=${sort}&direction=asc`);
    expect(page.status).toBe(200);
    expect(page.body.items[0].id).toBe(ids[0]);
  }
  const empty = await f.get("?pageSize=100&page=4");
  expect(empty.status).toBe(200);
  expect(empty.body).toMatchObject({ items: [], total: 200, unreadCount: 200 });
  const filtered = await f.get("?channel=Slack");
  expect(filtered.body).toMatchObject({
    items: [],
    total: 0,
    unreadCount: 200,
  });
  expect(await db.notification.count()).toBe(20200);
});

it("applies resource, segment and application-only visibility before both counts", async () => {
  const f = await fixture(2);
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Notification scope",
      segmentId: insuranceId,
    },
  });
  await db.notification.update({
    where: { id: f.own[0].id },
    data: { applicationId: app.id },
  });
  await db.notification.createMany({
    data: [
      { ...f.own[0], id: randomUUID(), resource: "no-grant", channel: "Slack" },
      { ...f.own[1], id: randomUUID(), resource: "no-grant", channel: "Email" },
    ],
  });
  const scope = f.actor.scopes.find((x) => x.segmentId === insuranceId)!;
  const actor = {
    ...f.actor,
    permissions: [],
    platformAdmin: false,
    scopes: [{ ...scope, applicationId: app.id }],
  };
  const result = await service.notifications(actor, {});
  expect(result).toMatchObject({ total: 1, unreadCount: 1 });
  expect(result.items[0].id).toBe(f.own[0].id);
  expect(
    await service.notifications({ ...actor, scopes: [] }, {}),
  ).toMatchObject({ items: [], total: 0, unreadCount: 0 });
  expect(
    await service.notifications(actor, { segmentId: randomUUID() }),
  ).toMatchObject({ items: [], total: 0, unreadCount: 1 });
  expect(
    await service.notifications(actor, {
      applicationId: app.id,
      unread: "false",
    }),
  ).toMatchObject({ items: [], total: 0, unreadCount: 1 });
});

it("does not wait for notification row locks or compatible user shared locks during durable auth", async () => {
  const f = await fixture();
  let release!: () => void, ready!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const held = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM notifications WHERE id=${f.own[0].id}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM users WHERE id=${f.actor.userId}::uuid FOR SHARE`;
      await tx.notification.update({
        where: { id: f.own[0].id },
        data: { readAt: new Date() },
      });
      ready();
      await gate;
    },
    { timeout: 10000 },
  );
  try {
    await started;
    const reads = await Promise.all(
      Array.from({ length: 8 }, () => f.get("?pageSize=1")),
    );
    for (const read of reads) {
      expect(read.status).toBe(200);
      expect(read.body).toMatchObject({ total: 40, unreadCount: 40 });
    }
  } finally {
    release();
    await held;
  }
  const committed = await f.get("?pageSize=1");
  expect(committed.body.unreadCount).toBe(39);
});

it("returns coherent snapshot rows and counts during concurrent committed inserts and read-state writes", async () => {
  const f = await fixture();
  const writer = async () => {
    for (let i = 0; i < 12; i++) {
      await db.notification.updateMany({
        where: { userId: f.actor.userId },
        data: { readAt: i % 2 ? null : new Date() },
      });
      const e = await db.notificationEvent.create({
        data: {
          sourceKey: randomUUID(),
          segmentId: insuranceId,
          resource: "integrations",
          trigger: f.event.trigger,
          entityId: f.event.entityId,
          processedAt: new Date(),
        },
      });
      await db.notification.create({
        data: {
          userId: f.actor.userId,
          eventId: e.id,
          segmentId: insuranceId,
          resource: "integrations",
          trigger: e.trigger,
          channel: "InApp",
          deliveryStatus: "Available",
        },
      });
    }
  };
  const reader = async () => {
    for (let i = 0; i < 12; i++) {
      const read = await f.get("?pageSize=100&channel=InApp&unread=true");
      expect(read.status).toBe(200);
      expect(read.body.total).toBe(read.body.unreadCount);
      expect(read.body.items).toHaveLength(read.body.total);
      expect(
        read.body.items.every(
          (x: { readAt: unknown; userId: string }) =>
            x.readAt === null && x.userId === f.actor.userId,
        ),
      ).toBe(true);
    }
  };
  await Promise.all([writer(), reader(), reader(), reader()]);
  const final = await f.get("?pageSize=100");
  expect(final.status).toBe(200);
  expect(final.body.total).toBe(52);
  expect(final.body.unreadCount).toBe(52);
});

it("rejects revoked and inactive sessions and refreshes scope from durable assignments", async () => {
  const f = await fixture();
  expect((await f.get("?pageSize=1")).status).toBe(200);
  await db.userScope.deleteMany({ where: { userId: f.actor.userId } });
  expect((await f.get()).body).toMatchObject({
    items: [],
    total: 0,
    unreadCount: 0,
  });
  await db.user.update({
    where: { id: f.actor.userId },
    data: { status: "Disabled" },
  });
  expect((await f.get()).status).toBe(401);
  await db.user.update({
    where: { id: f.actor.userId },
    data: { status: "Active" },
  });
  await db.session.update({
    where: { id: f.actor.sessionId },
    data: { revokedAt: new Date() },
  });
  expect((await f.get()).status).toBe(401);
});
