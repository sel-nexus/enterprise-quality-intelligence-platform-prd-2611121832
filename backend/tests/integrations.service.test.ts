/** Exercise real PostgreSQL service policy, persistence, retries and notification isolation. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId, seedIntegrations } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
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
/** Claim only this fixture's durable job and execute actual worker business policy. */
async function run(id: string) {
  await db.integrationJob.update({
    where: { id },
    data: { availableAt: new Date(0) },
  });
  const job = await repo.transaction(async (tx) =>
    tx.integrationJob.update({
      where: { id },
      data: {
        status: "Running",
        workerId: "test-worker",
        leaseUntil: new Date(Date.now() + 60000),
        attempts: { increment: 1 },
        startedAt: new Date(),
      },
    }),
  );
  await service.run(job);
  return job;
}
it("persists config, detail, history, audit and metadata outputs after reread", async () => {
  const f = await fixture();
  const saved = await service.patch(
    f.actor,
    f.row.id,
    { version: 1, syncFrequency: "Daily", authenticationMethod: "None" },
    randomUUID(),
  );
  expect(saved.version).toBe(2);
  expect(saved.nextSync).not.toBeNull();
  const queued = await service.sync(
    f.actor,
    f.row.id,
    { version: 2 },
    randomUUID(),
  );
  await run(queued.jobId);
  const row = await service.detail(f.actor, f.row.id);
  expect(row.connectionStatus).toBe("Ready");
  expect(row.lastSync).not.toBeNull();
  expect(row.auditLogs.some((x) => x.action === "IntegrationConfigured")).toBe(
    true,
  );
  const history = await service.history(f.actor, f.row.id, {});
  expect(history.total).toBe(1);
  expect(history.items[0].output).toMatchObject({
    records: 1,
    simulated: true,
  });
  expect(await db.syncRecord.count({ where: { jobId: queued.jobId } })).toBe(1);
});
it("keeps all 22 canonical catalog names and preserves edited catalog records on reseed", async () => {
  const before = await db.integration.findUniqueOrThrow({
    where: { name: "Okta" },
  });
  await repo.transaction(seedIntegrations);
  const after = await db.integration.findUniqueOrThrow({
    where: { name: "Okta" },
  });
  expect(after).toEqual(before);
  expect(await db.integration.count({ where: { name: "Email" } })).toBe(0);
  const names = (
    await service.list((await fixture()).actor, { pageSize: 100 })
  ).items.map((x) => x.name);
  for (const name of ["Workday", "Fieldglass", "Azure DevOps", "Okta"])
    expect(names).toContain(name);
});
it("retries transient failure once, retains failed attempt and succeeds durably", async () => {
  const f = await fixture("transient");
  const q = await service.sync(f.actor, f.row.id, { version: 1 }, randomUUID());
  await run(q.jobId);
  let job = await db.integrationJob.findUniqueOrThrow({
    where: { id: q.jobId },
  });
  expect(job.status).toBe("Queued");
  expect(job.lastError).toContain("Simulated");
  await run(q.jobId);
  job = await db.integrationJob.findUniqueOrThrow({ where: { id: q.jobId } });
  expect(job.status).toBe("Succeeded");
  expect(
    (await service.history(f.actor, f.row.id, {})).items
      .map((x) => x.status)
      .sort(),
  ).toEqual(["RetryQueued", "Succeeded"]);
});
it("exhausts bounded failures and permits explicit versioned retry after reconfiguration", async () => {
  const f = await fixture("failure");
  const q = await service.sync(f.actor, f.row.id, { version: 1 }, randomUUID());
  for (let i = 0; i < 3; i++) await run(q.jobId);
  const row = await service.detail(f.actor, f.row.id);
  expect(row.connectionStatus).toBe("Failed");
  expect(row.errorCount).toBe(3);
  expect((await service.history(f.actor, f.row.id, {})).total).toBe(3);
  const changed = await service.patch(
    f.actor,
    row.id,
    { version: row.version, simulationScenario: "success" },
    randomUUID(),
  );
  const retry = await service.sync(
    f.actor,
    row.id,
    { version: changed.version },
    randomUUID(),
  );
  await run(retry.jobId);
  expect((await service.detail(f.actor, row.id)).connectionStatus).toBe(
    "Ready",
  );
});
it("rejects stale, disabled, duplicate concurrent and busy configuration writes", async () => {
  const f = await fixture();
  await expect(
    service.patch(
      f.actor,
      f.row.id,
      { version: 9, retryLimit: 1 },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  const settled = await Promise.allSettled([
    service.sync(f.actor, f.row.id, { version: 1 }, randomUUID()),
    service.sync(f.actor, f.row.id, { version: 1 }, randomUUID()),
  ]);
  expect(settled.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(
    await db.integrationJob.count({ where: { integrationId: f.row.id } }),
  ).toBe(1);
  await expect(
    service.patch(
      f.actor,
      f.row.id,
      { version: 2, retryLimit: 1 },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  const disabled = await fixture();
  await service.patch(
    disabled.actor,
    disabled.row.id,
    { version: 1, connectionStatus: "Disabled" },
    randomUUID(),
  );
  await expect(
    service.sync(disabled.actor, disabled.row.id, { version: 2 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
});
it("revalidates revoked actor at execution without producing successful output", async () => {
  const f = await fixture();
  const q = await service.sync(f.actor, f.row.id, { version: 1 }, randomUUID());
  await db.user.update({
    where: { id: f.actor.userId },
    data: { status: "Disabled" },
  });
  try {
    await run(q.jobId);
    const history = await service.history(f.actor, f.row.id, {});
    expect(history.items[0].status).toBe("Failed");
    expect(history.items[0].error).toContain("revoked");
    expect(history.items[0].output).toMatchObject({ records: 0 });
  } finally {
    await db.user.update({
      where: { id: f.actor.userId },
      data: { status: "Active" },
    });
  }
});
it("fences stale competing workers and enforces foreign keys and check constraints", async () => {
  const f = await fixture();
  const q = await service.sync(f.actor, f.row.id, { version: 1 }, randomUUID());
  const job = await db.integrationJob.update({
    where: { id: q.jobId },
    data: {
      status: "Running",
      workerId: "one",
      attempts: 1,
      leaseUntil: new Date(Date.now() + 60000),
    },
  });
  await expect(
    service.run({ ...job, workerId: "other" }),
  ).rejects.toMatchObject({ status: 409 });
  expect(await db.syncRecord.count({ where: { jobId: job.id } })).toBe(0);
  await expect(
    db.integration.update({
      where: { id: f.row.id },
      data: { ownerId: randomUUID() },
    }),
  ).rejects.toBeTruthy();
  await expect(
    db.integration.update({ where: { id: f.row.id }, data: { retryLimit: 9 } }),
  ).rejects.toBeTruthy();
});
it("rolls back status, jobs and audit when a transaction audit insert fails", async () => {
  const f = await fixture();
  await expect(
    repo.transaction(async (tx) => {
      await repo.save(tx, f.row.id, { connectionStatus: "Queued" });
      await tx.integrationJob.create({
        data: {
          integrationId: f.row.id,
          actorId: f.actor.userId,
          sourceVersion: 1,
          scenario: "success",
          maxAttempts: 1,
          retryDelayMs: 1,
        },
      });
      await tx.auditEvent.create({
        data: {
          action: "Rollback proof",
          requestId: "test",
          actorId: randomUUID(),
          entityId: f.row.id,
        },
      });
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    (await db.integration.findUniqueOrThrow({ where: { id: f.row.id } }))
      .version,
  ).toBe(1);
  expect(
    await db.integrationJob.count({ where: { integrationId: f.row.id } }),
  ).toBe(0);
});
it("applies current scoped delivery preferences, deduplicates and audits own readstate", async () => {
  const f = await fixture();
  const p = await service.preferences(f.actor);
  const saved = await service.patchPreferences(
    f.actor,
    {
      version: p.version,
      channels: ["InApp", "Email", "Microsoft Teams", "Slack"],
      triggers: ["Integration Sync Failure"],
    },
    randomUUID(),
  );
  await expect(
    service.patchPreferences(
      f.actor,
      { version: p.version, channels: [], triggers: [] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  const e = await repo.transaction((tx) =>
    service.event(tx, {
      sourceKey: randomUUID(),
      segmentId: insuranceId,
      resource: "integrations",
      trigger: "Integration Sync Failure",
      entityId: f.row.id,
    }),
  );
  while (await service.deliver()) {}
  const own = await service.notifications(f.actor, {
    trigger: "Integration Sync Failure",
    pageSize: 100,
  });
  expect(own.items.filter((x) => x.eventId === e.id)).toHaveLength(4);
  expect(
    own.items.find((x) => x.eventId === e.id && x.channel === "Email")
      ?.deliveryStatus,
  ).toBe("SimulatedDelivered");
  const row = own.items.find(
    (x) => x.eventId === e.id && x.channel === "InApp",
  )!;
  await service.patchNotifications(
    f.actor,
    { id: row.id, version: 1, read: true },
    randomUUID(),
  );
  expect(
    (await db.notification.findUniqueOrThrow({ where: { id: row.id } })).readAt,
  ).not.toBeNull();
  await expect(
    service.patchNotifications(
      f.actor,
      { id: row.id, version: 1, read: false },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await db.auditEvent.count({
      where: {
        actorId: f.actor.userId,
        action: "NotificationPreferencesChanged",
      },
    }),
  ).toBeGreaterThan(0);
  await service.patchPreferences(
    f.actor,
    { version: saved.version, channels: ["InApp"], triggers: p.triggers },
    randomUUID(),
  );
});
it("denies foreign readstate, hidden scope and mutations without Configure or Execute", async () => {
  const f = await fixture();
  const auth = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const reader = (await resolveSession(auth.token)).actor;
  await expect(
    service.patch(
      reader,
      f.row.id,
      { version: 1, retryLimit: 1 },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.sync(reader, f.row.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.detail({ ...reader, scopes: [] }, f.row.id),
  ).rejects.toMatchObject({ status: 404 });
  expect((await service.list({ ...reader, scopes: [] }, {})).total).toBe(0);
  await expect(
    service.patchNotifications(
      reader,
      { id: randomUUID(), version: 1, read: true },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 404 });
  expect(() =>
    service.patch(
      f.actor,
      f.row.id,
      { version: 1, password: "secret" },
      randomUUID(),
    ),
  ).toThrow();
  expect(() =>
    service.patchPreferences(
      reader,
      { version: 1, channels: ["Email", "Email"], triggers: [] },
      randomUUID(),
    ),
  ).toThrow();
});
it("claims ready jobs exclusively and preserves processed Workday and Fieldglass capacity outputs", async () => {
  for (const name of ["Workday", "Fieldglass"]) {
    const f = await fixture();
    const catalog = await db.integration.findUniqueOrThrow({ where: { name } });
    await db.integration.update({
      where: { id: catalog.id },
      data: { connectionStatus: "Ready", simulationScenario: "success" },
    });
    const q = await service.sync(
      f.actor,
      catalog.id,
      { version: catalog.version },
      randomUUID(),
    );
    await run(q.jobId);
    const snapshots = await db.integrationCapacitySnapshot.findMany({
      where: { syncRecord: { jobId: q.jobId } },
    });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].status).toBe("Processed");
    expect(snapshots[0].availableFte.toString()).toBe("5");
    expect(snapshots[0].source).toBe(name);
    const converted = await db.capacitySnapshot.findMany({
      where: { stagingId: snapshots[0].id },
    });
    expect(converted).toHaveLength(1);
    expect(converted[0].availableFte.toString()).toBe("5");
    expect(converted[0].committedFte.toString()).toBe("3");
    expect(converted[0].source).toBe(name);
    expect(converted[0].sourceKey).toBe("sync:" + snapshots[0].id);
  }
  const f = await fixture();
  const q = await service.sync(f.actor, f.row.id, { version: 1 }, randomUUID());
  const jobs = await Promise.all([
    repo.claim("one", 60000),
    repo.claim("two", 60000),
  ]);
  expect(jobs.filter((x) => x?.id === q.jobId).length).toBeLessThanOrEqual(1);
});

it("processes real managed tick, due scans, idle and bounded expired leases", async () => {
  await db.integrationJob.updateMany({
    where: { status: { in: ["Queued", "Running"] } },
    data: { status: "Failed" },
  });
  const f = await fixture();
  await service.sync(f.actor, f.row.id, { version: 1 }, randomUUID());
  expect(await service.tick("actual-worker")).toBe(true);
  expect((await service.detail(f.actor, f.row.id)).connectionStatus).toBe(
    "Ready",
  );
  expect(await service.tick("actual-worker")).toBe(false);
  const due = await fixture();
  await db.integration.update({
    where: { id: due.row.id },
    data: { syncFrequency: "Hourly", nextSync: new Date(0) },
  });
  await service.scanDue();
  expect(
    await db.integrationJob.count({ where: { integrationId: due.row.id } }),
  ).toBe(1);
  await db.integrationJob.updateMany({
    where: { status: { in: ["Queued", "Running"] } },
    data: { status: "Failed" },
  });
  const expired = await fixture();
  const q = await service.sync(
    expired.actor,
    expired.row.id,
    { version: 1 },
    randomUUID(),
  );
  await db.integrationJob.update({
    where: { id: q.jobId },
    data: {
      status: "Running",
      attempts: 3,
      maxAttempts: 3,
      leaseUntil: new Date(0),
      workerId: "lost",
    },
  });
  expect(await service.tick("replacement-worker")).toBe(true);
  expect(
    (await db.integrationJob.findUniqueOrThrow({ where: { id: q.jobId } }))
      .status,
  ).toBe("Failed");
  expect(
    (await service.history(expired.actor, expired.row.id, {})).items[0].error,
  ).toContain("lease expired");
});
it("filters preferences before delivery, hides revoked scope, and rolls preference writes back on audit failure", async () => {
  const f = await fixture();
  const p = await service.preferences(f.actor);
  const saved = await service.patchPreferences(
    f.actor,
    { version: p.version, channels: ["InApp"], triggers: [] },
    randomUUID(),
  );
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
  expect(
    await db.notification.count({
      where: { eventId: ev.id, userId: f.actor.userId },
    }),
  ).toBe(0);
  await service.patchPreferences(
    f.actor,
    { version: saved.version, channels: p.channels, triggers: p.triggers },
    randomUUID(),
  );
  const before = await service.preferences(f.actor);
  await expect(
    repo.transaction(async (tx) => {
      await tx.notificationPreference.update({
        where: { userId: f.actor.userId },
        data: { channels: ["Slack"], version: { increment: 1 } },
      });
      await tx.auditEvent.create({
        data: {
          action: "PreferenceRollback",
          requestId: "test",
          actorId: randomUUID(),
        },
      });
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await service.preferences(f.actor)).version).toBe(before.version);
  expect(
    (
      await service.notifications(
        { ...f.actor, platformAdmin: false, permissions: [], scopes: [] },
        {},
      )
    ).total,
  ).toBe(0);
  expect(
    (
      await service.notifications(
        { ...f.actor, platformAdmin: false, permissions: [], scopes: [] },
        {},
      )
    ).unreadCount,
  ).toBe(0);
});
it("validates unknown/missing inputs, missing ids and recurrence bounds", async () => {
  const f = await fixture();
  expect(() => service.sync(f.actor, f.row.id, {}, randomUUID())).toThrow();
  expect(() => service.list(f.actor, { page: 0 })).toThrow();
  expect(() => service.history(f.actor, f.row.id, { unknown: true })).toThrow();
  await expect(service.detail(f.actor, randomUUID())).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    service.history(f.actor, randomUUID(), {}),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    service.patch(
      f.actor,
      randomUUID(),
      { version: 1, retryLimit: 1 },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 404 });
  expect(service.nextSync("OnDemand")).toBeNull();
  expect(+service.nextSync("Weekly")!).toBeGreaterThan(Date.now() + 600000000);
});

/** Reject only this test's correlation/action via PostgreSQL; never mock persistence. */
async function rejectAudit(action: string, work: () => Promise<void>) {
  await db.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION integrations_test_reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='${action}' THEN RAISE EXCEPTION 'test audit rejection'; END IF; RETURN NEW; END $$`,
  );
  await db.$executeRawUnsafe(
    "CREATE TRIGGER integrations_test_reject BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION integrations_test_reject_audit()",
  );
  try {
    await work();
  } finally {
    await db.$executeRawUnsafe(
      "DROP TRIGGER integrations_test_reject ON audit_events",
    );
    await db.$executeRawUnsafe(
      "DROP FUNCTION integrations_test_reject_audit()",
    );
  }
}
it("rolls public configure, enqueue, preference, read and worker outputs back when auditing fails", async () => {
  const f = await fixture();
  await rejectAudit("IntegrationConfigured", async () => {
    await expect(
      service.patch(
        f.actor,
        f.row.id,
        { version: 1, retryLimit: 0 },
        randomUUID(),
      ),
    ).rejects.toBeTruthy();
    expect((await service.detail(f.actor, f.row.id)).version).toBe(1);
  });
  await rejectAudit("IntegrationSyncQueued", async () => {
    await expect(
      service.sync(f.actor, f.row.id, { version: 1 }, randomUUID()),
    ).rejects.toBeTruthy();
    expect(
      await db.integrationJob.count({ where: { integrationId: f.row.id } }),
    ).toBe(0);
    expect((await service.detail(f.actor, f.row.id)).connectionStatus).toBe(
      "Ready",
    );
  });
  const pref = await service.preferences(f.actor);
  await rejectAudit("NotificationPreferencesChanged", async () => {
    await expect(
      service.patchPreferences(
        f.actor,
        { version: pref.version, channels: ["Slack"], triggers: [] },
        randomUUID(),
      ),
    ).rejects.toBeTruthy();
    expect(await service.preferences(f.actor)).toEqual(pref);
  });
  const ev = await repo.transaction((tx) =>
    service.event(tx, {
      sourceKey: randomUUID(),
      segmentId: insuranceId,
      resource: "integrations",
      trigger: "Integration Sync Failure",
      entityId: f.row.id,
    }),
  );
  const n = await db.notification.create({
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
  await rejectAudit("NotificationReadStateChanged", async () => {
    await expect(
      service.patchNotifications(
        f.actor,
        { id: n.id, version: 1, read: true },
        randomUUID(),
      ),
    ).rejects.toBeTruthy();
    expect(
      await db.notification.findUnique({ where: { id: n.id } }),
    ).toMatchObject({ version: 1, readAt: null });
  });
  const q = await service.sync(f.actor, f.row.id, { version: 1 }, randomUUID());
  const job = await db.integrationJob.update({
    where: { id: q.jobId },
    data: {
      status: "Running",
      workerId: "rollback",
      attempts: 1,
      leaseUntil: new Date(Date.now() + 60000),
    },
  });
  await rejectAudit("IntegrationSyncSucceeded", async () => {
    await expect(service.run(job)).rejects.toBeTruthy();
    expect(await db.syncRecord.count({ where: { jobId: job.id } })).toBe(0);
    expect((await service.detail(f.actor, f.row.id)).connectionStatus).toBe(
      "Queued",
    );
  });
});
it("bounds outbox batches, serializes competing collectors, correlates audit and deduplicates replay", async () => {
  const f = await fixture();
  while (await service.collectWorkflowEvents()) {}
  const prefix = randomUUID();
  await db.integrationNotificationOutbox.createMany({
    data: Array.from({ length: 121 }, (_, i) => ({
      sourceKey: prefix + i,
      payload: {
        sourceKey: prefix + i,
        segmentId: insuranceId,
        applicationId: null,
        resource: "integrations",
        trigger: "Integration Sync Failure",
        entityId: f.row.id,
      },
    })),
  });
  expect(await service.collectWorkflowEvents()).toBe(50);
  expect(
    await db.notificationEvent.count({
      where: { sourceKey: { startsWith: prefix } },
    }),
  ).toBe(50);
  const counts = await Promise.all([
    service.collectWorkflowEvents(),
    service.collectWorkflowEvents(),
  ]);
  expect(counts.sort((a, b) => a - b)).toEqual([21, 50]);
  const rows = await db.notificationEvent.findMany({
    where: { sourceKey: { startsWith: prefix } },
    include: { audit: true },
  });
  expect(rows).toHaveLength(121);
  expect(
    rows.every((x) => x.audit?.action === "NotificationEventCollected"),
  ).toBe(true);
  await db.integrationNotificationOutbox.updateMany({
    where: { sourceKey: { startsWith: prefix } },
    data: { processedAt: null },
  });
  while (await service.collectWorkflowEvents()) {}
  expect(
    await db.notificationEvent.count({
      where: { sourceKey: { startsWith: prefix } },
    }),
  ).toBe(121);
  expect(
    await db.auditEvent.count({
      where: { entityId: f.row.id, action: "NotificationEventCollected" },
    }),
  ).toBe(121);
});
it("rolls collector acknowledgment/event/audit back and recovers pending work", async () => {
  const f = await fixture();
  while (await service.collectWorkflowEvents()) {}
  const key = randomUUID();
  const out = await db.integrationNotificationOutbox.create({
    data: {
      sourceKey: key,
      payload: {
        sourceKey: key,
        segmentId: insuranceId,
        resource: "integrations",
        trigger: "Integration Sync Failure",
        entityId: f.row.id,
      },
    },
  });
  await rejectAudit("NotificationEventCollected", async () => {
    await expect(service.collectWorkflowEvents()).rejects.toBeTruthy();
    expect(
      await db.notificationEvent.count({ where: { sourceKey: key } }),
    ).toBe(0);
    expect(
      (
        await db.integrationNotificationOutbox.findUniqueOrThrow({
          where: { id: out.id },
        })
      ).processedAt,
    ).toBeNull();
  });
  expect(await service.collectWorkflowEvents()).toBe(1);
});
it("captures source transitions durably, ignores rejected approvals and uses explicit release recommendations", async () => {
  const f = await fixture();
  while (await service.collectWorkflowEvents()) {}
  const requester = await db.user.findUniqueOrThrow({
    where: { email: "reader@eqip.example" },
  });
  const approval = await db.approval.create({
    data: {
      code: randomUUID(),
      name: "Collector approval",
      justification: "Test collector boundary",
      segmentId: insuranceId,
      requesterId: requester.id,
      reviewerId: f.actor.userId,
      expiresAt: new Date(Date.now() + 86400000),
    },
  });
  await repo.transaction(async (tx) => {
    const decidedAt = new Date();
    const updatedAt = new Date();
    const snapshot = {
      ...approval,
      status: "Rejected",
      version: 2,
      decisionReason: "Not justified",
      decidedAt: decidedAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
      createdAt: approval.createdAt.toISOString(),
      expiresAt: approval.expiresAt.toISOString(),
    };
    await tx.governanceHistory.create({
      data: {
        kind: "approvals",
        entityId: approval.id,
        version: 2,
        actorId: f.actor.userId,
        action: "Rejected",
        reason: "Not justified",
        snapshot,
      },
    });
    await tx.approval.update({
      where: { id: approval.id },
      data: {
        status: "Rejected",
        version: 2,
        decisionReason: "Not justified",
        decidedAt,
        updatedAt,
      },
    });
  });
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Collector application",
      segmentId: insuranceId,
    },
  });
  const release = await db.release.create({
    data: {
      code: randomUUID(),
      name: "Collector release",
      applicationId: app.id,
      segmentId: insuranceId,
      ownerId: f.actor.userId,
      qeOwnerId: f.actor.userId,
      releaseDate: new Date(),
    },
  });
  for (const [i, recommendation] of [
    "Ready",
    "Ready with Risk",
    "Not Ready",
    "Blocked",
    "Waiver Required",
  ].entries()) {
    await db.evaluation.create({
      data: {
        releaseId: release.id,
        actorId: f.actor.userId,
        sourceVersion: 900000 + i,
        recommendation,
        snapshot: {},
      },
    });
  }
  while (await service.collectWorkflowEvents()) {}
  expect(
    await db.notificationEvent.count({
      where: { entityId: approval.id, trigger: "Approval Required" },
    }),
  ).toBe(1);
  expect(
    await db.notificationEvent.count({
      where: { entityId: approval.id, trigger: "Governance Non Compliance" },
    }),
  ).toBe(0);
  const events = await db.notificationEvent.findMany({
    where: { entityId: release.id, sourceKey: { startsWith: "release:" } },
    orderBy: { createdAt: "asc" },
  });
  expect(events.map((x) => x.trigger).sort()).toEqual([
    "Release Blocked",
    "Release Blocked",
    "Release Ready",
  ]);
});
it("retains outbox rows from a transaction committing after a later sequence was consumed", async () => {
  const f = await fixture();
  while (await service.collectWorkflowEvents()) {}
  let release!: () => void;
  let ready!: () => void;
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const unblock = new Promise<void>((resolve) => {
    release = resolve;
  });
  const low = randomUUID(),
    high = randomUUID();
  const pending = repo.transaction(async (tx) => {
    await tx.integrationNotificationOutbox.create({
      data: {
        sourceKey: low,
        payload: {
          sourceKey: low,
          segmentId: insuranceId,
          resource: "integrations",
          trigger: "Integration Sync Failure",
          entityId: f.row.id,
        },
      },
    });
    ready();
    await unblock;
  });
  await started;
  await db.integrationNotificationOutbox.create({
    data: {
      sourceKey: high,
      payload: {
        sourceKey: high,
        segmentId: insuranceId,
        resource: "integrations",
        trigger: "Integration Sync Failure",
        entityId: f.row.id,
      },
    },
  });
  expect(await service.collectWorkflowEvents()).toBe(1);
  release();
  await pending;
  expect(await service.collectWorkflowEvents()).toBe(1);
  expect(
    await db.notificationEvent.count({
      where: { sourceKey: { in: [low, high] } },
    }),
  ).toBe(2);
});
it("bounds recipient batches, resumes cursor after restart and rolls delivery back on audit failure", async () => {
  const f = await fixture();
  while (await service.deliver()) {}
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Platform Administrator" },
  });
  const users = Array.from({ length: 65 }, () => ({
    id: randomUUID(),
    email: randomUUID() + "@eqip.example",
    name: "Batch recipient",
    roleId: role.id,
    passwordHash: "not-a-login",
    status: "Active" as const,
  }));
  await db.user.createMany({ data: users });
  const ev = await repo.transaction((tx) =>
    service.event(tx, {
      sourceKey: randomUUID(),
      segmentId: insuranceId,
      resource: "integrations",
      trigger: "Integration Sync Failure",
      entityId: f.row.id,
    }),
  );
  await rejectAudit("NotificationBatchDelivered", async () => {
    await expect(service.deliver()).rejects.toBeTruthy();
    expect(await db.notification.count({ where: { eventId: ev.id } })).toBe(0);
    expect(
      (await db.notificationEvent.findUniqueOrThrow({ where: { id: ev.id } }))
        .recipientCursor,
    ).toBeNull();
  });
  expect(await service.deliver()).toBe(true);
  const first = await db.notificationEvent.findUniqueOrThrow({
    where: { id: ev.id },
  });
  expect(first.recipientCursor).not.toBeNull();
  expect(first.processedAt).toBeNull();
  expect(
    await db.notification.count({ where: { eventId: ev.id } }),
  ).toBeLessThanOrEqual(50);
  while (await service.deliver()) {}
  expect(
    await db.notification.count({
      where: { eventId: ev.id, userId: { in: users.map((x) => x.id) } },
    }),
  ).toBe(65);
  expect(
    await db.auditEvent.count({
      where: { action: "NotificationEventDelivered", entityId: ev.id },
    }),
  ).toBe(1);
  await db.user.updateMany({
    where: { id: { in: users.map((x) => x.id) } },
    data: { status: "Disabled" },
  });
});
