/** Verify precise math and persistence against PostgreSQL. */

import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/capacity/service";
import { Prisma } from "@prisma/client";
/** Build independent portfolio, squad and authenticated test records. */
async function fixture() {
  const user = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(user.token)).actor;
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const p = await db.demandPortfolio.create({
    data: { name: "Capacity test", segmentId: segment.id },
  });
  const team = await db.demandTeam.create({
    data: { name: "QE", portfolioId: p.id },
  });
  const start = "2026-01-01T00:00:00.000Z",
    end = "2026-04-01T00:00:00.000Z";
  const input = {
    segmentId: segment.id,
    portfolioId: p.id,
    squadId: team.id,
    skill: "API",
    availableFte: "2.25",
    committedFte: "1.00",
    periodStart: start,
    periodEnd: end,
    provenance: "Test measured capacity",
  };
  return { user, actor, segment, p, team, input };
}

it("weights adjacent periods without double counting and conserves rates", () => {
  const D = Prisma.Decimal;
  const rows = [
    {
      availableFte: new D("2.25"),
      committedFte: new D("1.00"),
      periodStart: new Date("2026-01-01Z"),
      periodEnd: new Date("2026-01-02Z"),
    },
    {
      availableFte: new D("3.75"),
      committedFte: new D("4.00"),
      periodStart: new Date("2026-01-02Z"),
      periodEnd: new Date("2026-01-03Z"),
    },
  ];
  const v = service.weighted(
    rows,
    new Date("2026-01-01Z"),
    new Date("2026-01-03Z"),
  );
  expect(v.available.toString()).toBe("3");
  expect(v.committed.toString()).toBe("2.5");
  const m = service.metrics(v.available, v.committed, new D(5));
  expect(m.shortageFte).toBe("2.00");
  expect(
    new D(m.uncommittedFte)
      .plus(m.committedFte)
      .minus(m.overCapacityFte)
      .toString(),
  ).toBe("3");
});
it("returns null utilization for zero denominator", () => {
  expect(
    service.metrics(
      new Prisma.Decimal(0),
      new Prisma.Decimal(2),
      new Prisma.Decimal(3),
    ),
  ).toMatchObject({
    utilization: null,
    overCapacityFte: "2.00",
    shortageFte: "3.00",
  });
});
it("detects real skill shortages and provides twelve simulated bands", async () => {
  const f = await fixture();
  await service.create(f.actor, f.input, randomUUID());
  await db.demand.create({
    data: {
      code: randomUUID(),
      initiativeName: "Skill shortage",
      requestType: "Test Automation Request",
      requestorId: f.actor.userId,
      segmentId: f.segment.id,
      portfolioId: f.p.id,
      businessPriority: "High",
      riskLevel: "Medium",
      requestedDate: new Date(f.input.periodStart),
      targetGoLiveDate: new Date("2026-02-01Z"),
      estimatedFte: "4.00",
      expectedValue: "Coverage",
      skillRequirements: ["Manual"],
    },
  });
  const q = {
    segmentId: f.segment.id,
    from: f.input.periodStart,
    to: f.input.periodEnd,
  };
  const summary = await service.summary(f.actor, q);
  expect(summary.skillCoverage).toBe("0.00");
  expect(summary.atRisk[0].reasonCodes).toContain("MANUAL_TESTING_BANDWIDTH");
  expect(summary.shortageFte).toBe("1.75");
  const forecast = await service.forecast(f.actor, {
    segmentId: f.segment.id,
    from: f.input.periodStart,
  });
  expect(forecast.points).toHaveLength(12);
  expect(forecast.points.every((x) => x.simulated)).toBe(true);
  expect(forecast.points[0].lowerFte).toBe("1.80");
});
it("evaluates conservation without updating immutable actuals and rejects stale evaluation", async () => {
  const f = await fixture();
  const from = await service.create(f.actor, f.input, randomUUID());
  const team = await db.demandTeam.create({
    data: { portfolioId: f.p.id, name: "Other" },
  });
  const to = await service.create(
    f.actor,
    { ...f.input, squadId: team.id },
    randomUUID(),
  );
  const row = await service.createScenario(
    f.actor,
    {
      name: "Rebalance",
      reason: "What if",
      segmentId: f.segment.id,
      transfers: [
        { fromSnapshotId: from.id, toSnapshotId: to.id, fte: "0.50" },
      ],
    },
    randomUUID(),
  );
  const result = await service.evaluate(
    f.actor,
    row.id,
    { version: 1 },
    randomUUID(),
  );
  expect(result.version).toBe(2);
  expect(
    (
      await db.capacitySnapshot.findUniqueOrThrow({ where: { id: from.id } })
    ).availableFte.toFixed(2),
  ).toBe("2.25");
  await expect(
    service.evaluate(f.actor, row.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
});
it("rolls back invalid proposals with insufficient capacity", async () => {
  const f = await fixture();
  const from = await service.create(f.actor, f.input, randomUUID());
  const team = await db.demandTeam.create({
    data: { portfolioId: f.p.id, name: "Other" },
  });
  const to = await service.create(
    f.actor,
    { ...f.input, squadId: team.id },
    randomUUID(),
  );
  const row = await service.createScenario(
    f.actor,
    {
      name: "Too much",
      reason: "What if",
      segmentId: f.segment.id,
      transfers: [
        { fromSnapshotId: from.id, toSnapshotId: to.id, fte: "2.00" },
      ],
    },
    randomUUID(),
  );
  await expect(
    service.evaluate(f.actor, row.id, { version: 1 }, randomUUID()),
  ).rejects.toMatchObject({ status: 422 });
  expect(
    (await db.capacityScenario.findUniqueOrThrow({ where: { id: row.id } }))
      .version,
  ).toBe(1);
});

it("processes persisted staged sync idempotently and rolls back failed conversion", async () => {
  const f = await fixture();
  const integration = await db.integration.findFirstOrThrow({
    where: { name: "Workday" },
  });
  const job = await db.integrationJob.create({
    data: {
      integrationId: integration.id,
      actorId: f.actor.userId,
      sourceVersion: integration.version,
      scenario: "success",
      maxAttempts: 1,
      retryDelayMs: 1,
    },
  });
  const record = await db.syncRecord.create({
    data: {
      integrationId: integration.id,
      jobId: job.id,
      attempt: 1,
      status: "Succeeded",
      output: { simulated: true },
    },
  });
  const x = await db.integrationCapacitySnapshot.create({
    data: {
      syncRecordId: record.id,
      segmentId: f.segment.id,
      source: "Workday",
      resourceType: "Employee",
      skill: "API",
      availableFte: "5.00",
      committedFte: "3.00",
      periodStart: new Date(f.input.periodStart),
      periodEnd: new Date(f.input.periodEnd),
    },
  });
  await service.processPending();
  await service.processPending();
  expect(await db.capacitySnapshot.count({ where: { stagingId: x.id } })).toBe(
    1,
  );
  expect(
    (
      await db.integrationCapacitySnapshot.findUniqueOrThrow({
        where: { id: x.id },
      })
    ).status,
  ).toBe("Processed");
  const missing = await db.segment.create({ data: { name: randomUUID() } });
  const bad = await db.integrationCapacitySnapshot.create({
    data: {
      syncRecordId: record.id,
      segmentId: missing.id,
      source: "Workday",
      resourceType: "Employee",
      skill: "Other",
      availableFte: "1",
      committedFte: "0",
      periodStart: new Date(f.input.periodStart),
      periodEnd: new Date(f.input.periodEnd),
    },
  });
  await expect(service.processPending()).rejects.toMatchObject({ status: 422 });
  expect(
    await db.capacitySnapshot.count({ where: { stagingId: bad.id } }),
  ).toBe(0);
  await db.integrationCapacitySnapshot.update({
    where: { id: bad.id },
    data: { status: "Failed" },
  });
});
it("rejects revoked sessions and prevents cross-scope access", async () => {
  const f = await fixture();
  await service.create(f.actor, f.input, randomUUID());
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(reader.token)).actor;
  expect((await service.list(actor, { segmentId: f.segment.id })).total).toBe(
    0,
  );
  await expect(
    service.create(actor, f.input, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  await db.session.delete({ where: { id: f.actor.sessionId } });
  await expect(service.summary(f.actor, {})).rejects.toMatchObject({
    status: 401,
  });
});

/** Verify overlapping refreshes select latest provider rates per half-open subperiod. */
it("replaces matching provider overlaps without adding refreshed FTE", () => {
  const D = Prisma.Decimal;
  const base = {
    providerCohort: "Workday:employee",
    skill: "API",
    availableFte: new D(4),
    committedFte: new D(2),
    periodStart: new Date("2026-01-01Z"),
    periodEnd: new Date("2026-01-11Z"),
    providerObservedAt: new Date("2026-01-01Z"),
    providerVersion: 1,
  };
  const next = {
    ...base,
    availableFte: new D(6),
    committedFte: new D(3),
    periodStart: new Date("2026-01-06Z"),
    providerObservedAt: new Date("2026-01-02Z"),
    providerVersion: 2,
  };
  const rate = service.weighted([base, next], base.periodStart, base.periodEnd);
  expect(rate.available.toFixed(2)).toBe("5.00");
  expect(rate.committed.toFixed(2)).toBe("2.50");
  const full = { ...next, periodStart: base.periodStart };
  expect(
    service
      .weighted([base, full], base.periodStart, base.periodEnd)
      .available.toFixed(2),
  ).toBe("6.00");
  expect(
    service
      .weighted(
        [base, { ...full, providerCohort: "Fieldglass:contractor" }],
        base.periodStart,
        base.periodEnd,
      )
      .available.toFixed(2),
  ).toBe("10.00");
  expect(() =>
    service.weighted([base], base.periodEnd, base.periodStart),
  ).toThrow();
});
it("recalculates scenario portfolio and skill gaps from frozen demand while conserving actuals", async () => {
  const f = await fixture();
  const from = await service.create(
    f.actor,
    { ...f.input, availableFte: "4", committedFte: "0" },
    randomUUID(),
  );
  const p = await db.demandPortfolio.create({
    data: { name: "Shortage destination", segmentId: f.segment.id },
  });
  const team = await db.demandTeam.create({
    data: { name: "Destination", portfolioId: p.id },
  });
  const to = await service.create(
    f.actor,
    {
      ...f.input,
      portfolioId: p.id,
      squadId: team.id,
      availableFte: "0",
      committedFte: "0",
    },
    randomUUID(),
  );
  const demand = await db.demand.create({
    data: {
      code: randomUUID(),
      initiativeName: "Frozen deficit",
      requestType: "Test Automation Request",
      requestorId: f.actor.userId,
      segmentId: f.segment.id,
      portfolioId: p.id,
      businessPriority: "High",
      riskLevel: "Low",
      requestedDate: new Date(f.input.periodStart),
      targetGoLiveDate: new Date("2026-02-01Z"),
      estimatedFte: "2",
      expectedValue: "Coverage",
      skillRequirements: ["API"],
    },
  });
  const scenario = await service.createScenario(
    f.actor,
    {
      name: "Frozen reallocation",
      reason: "Close shortage",
      segmentId: f.segment.id,
      transfers: [{ fromSnapshotId: from.id, toSnapshotId: to.id, fte: "2" }],
    },
    randomUUID(),
  );
  await db.demand.update({
    where: { id: demand.id },
    data: { estimatedFte: "20" },
  });
  const row = await service.evaluate(
    f.actor,
    scenario.id,
    { version: 1 },
    randomUUID(),
  );
  const evaluation = row.evaluation as any;
  expect(evaluation.before.totalDemandFte).toBe("2.00");
  expect(evaluation.after.totalDemandFte).toBe("2.00");
  expect(evaluation.before.availableFte).toBe(evaluation.after.availableFte);
  expect(evaluation.before.skills[0].shortageFte).toBe("2.00");
  expect(evaluation.after.skills[0].shortageFte).toBe("0.00");
  expect(
    evaluation.before.portfolios.find((x: any) => x.id === p.id).shortageFte,
  ).toBe("2.00");
  expect(
    evaluation.after.portfolios.find((x: any) => x.id === p.id).shortageFte,
  ).toBe("0.00");
  expect(
    (
      await db.capacitySnapshot.findUniqueOrThrow({ where: { id: from.id } })
    ).availableFte.toFixed(2),
  ).toBe("4.00");
});
it.each(["skill", "period"])(
  "rejects incompatible %s transfer without persisting evaluation",
  async (kind) => {
    const f = await fixture();
    const from = await service.create(f.actor, f.input, randomUUID());
    const team = await db.demandTeam.create({
      data: { name: "Other", portfolioId: f.p.id },
    });
    const to = await service.create(
      f.actor,
      {
        ...f.input,
        squadId: team.id,
        ...(kind === "skill"
          ? { skill: "Other" }
          : { periodEnd: "2026-05-01T00:00:00.000Z" }),
      },
      randomUUID(),
    );
    const row = await service.createScenario(
      f.actor,
      {
        name: "Incompatible",
        reason: "Validation",
        segmentId: f.segment.id,
        transfers: [
          { fromSnapshotId: from.id, toSnapshotId: to.id, fte: "0.25" },
        ],
      },
      randomUUID(),
    );
    await expect(
      service.evaluate(f.actor, row.id, { version: 1 }, randomUUID()),
    ).rejects.toMatchObject({ status: 422, code: "INCOMPATIBLE_TRANSFER" });
    expect(
      (await db.capacityScenario.findUniqueOrThrow({ where: { id: row.id } }))
        .evaluation,
    ).toBeNull();
  },
);
it("rolls back immutable snapshot and outbox together on audit failure", async () => {
  const f = await fixture();
  // A real PostgreSQL trigger forces the post-insert audit operation to fail.
  await db.$executeRawUnsafe(
    `CREATE FUNCTION capacity_test_audit_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id='capacity-fault' THEN RAISE EXCEPTION 'test audit fault'; END IF; RETURN NEW; END $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER capacity_test_audit_fault BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION capacity_test_audit_fault()`,
  );
  try {
    await expect(
      service.create(f.actor, f.input, "capacity-fault"),
    ).rejects.toThrow();
    expect(
      await db.capacitySnapshot.count({ where: { segmentId: f.segment.id } }),
    ).toBe(0);
    expect(
      await db.notificationEvent.count({ where: { segmentId: f.segment.id } }),
    ).toBe(0);
  } finally {
    await db.$executeRawUnsafe(
      `DROP TRIGGER capacity_test_audit_fault ON audit_events`,
    );
    await db.$executeRawUnsafe(`DROP FUNCTION capacity_test_audit_fault()`);
  }
});
it("supersedes distinct durable source syncs and preserves historical rows", async () => {
  const f = await fixture();
  const integration = await db.integration.findFirstOrThrow({
    where: { name: "Workday" },
  });
  await db.integrationJob.updateMany({
    where: { integrationId: integration.id },
    data: { status: "Succeeded" },
  });
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const job = await db.integrationJob.create({
      data: {
        integrationId: integration.id,
        actorId: f.actor.userId,
        sourceVersion: integration.version,
        scenario: "success",
        maxAttempts: 1,
        retryDelayMs: 1,
        createdAt: new Date(1767225600000 + i * 1000),
      },
    });
    const record = await db.syncRecord.create({
      data: {
        integrationId: integration.id,
        jobId: job.id,
        attempt: 1,
        status: "Succeeded",
        output: { simulated: true },
      },
    });
    const staged = await db.integrationCapacitySnapshot.create({
      data: {
        syncRecordId: record.id,
        segmentId: f.segment.id,
        source: "Workday",
        resourceType: "Employee",
        skill: "API",
        availableFte: String(4 + i),
        committedFte: "2",
        periodStart: new Date(f.input.periodStart),
        periodEnd: new Date(f.input.periodEnd),
      },
    });
    ids.push(staged.id);
    await service.processPending();
    await db.integrationJob.update({
      where: { id: job.id },
      data: { status: "Succeeded" },
    });
  }
  expect(
    await db.capacitySnapshot.count({ where: { stagingId: { in: ids } } }),
  ).toBe(2);
  const inventory = await service.list(f.actor, { segmentId: f.segment.id });
  expect(inventory.items).toHaveLength(1);
  expect(inventory.items[0].providerVersion).toBe(2);
  const summary = await service.summary(f.actor, {
    segmentId: f.segment.id,
    from: f.input.periodStart,
    to: f.input.periodEnd,
  });
  expect(summary.availableFte).toBe("5.00");
  expect(summary.committedFte).toBe("2.00");
});

it("matches resource partitions across multiple portfolios and squads, rejects ambiguity and remains idempotent", async () => {
  const f = await fixture();
  const p2 = await db.demandPortfolio.create({
    data: { name: "Second", segmentId: f.segment.id },
  });
  const employee = await db.demandTeam.create({
    data: { name: "Employee", portfolioId: p2.id },
  });
  const contractor = await db.demandTeam.create({
    data: { name: "Contractor", portfolioId: f.p.id },
  });
  const integration = await db.integration.findFirstOrThrow({
    where: { name: "Workday" },
  });
  await db.integrationJob.updateMany({
    where: { integrationId: integration.id },
    data: { status: "Succeeded" },
  });
  const job = await db.integrationJob.create({
    data: {
      integrationId: integration.id,
      actorId: f.actor.userId,
      sourceVersion: integration.version,
      scenario: "success",
      maxAttempts: 1,
      retryDelayMs: 1,
    },
  });
  const record = await db.syncRecord.create({
    data: {
      integrationId: integration.id,
      jobId: job.id,
      attempt: 1,
      status: "Succeeded",
      output: { simulated: true },
    },
  });
  const ids = [];
  for (const resourceType of ["Employee", "Contractor"]) {
    const row = await db.integrationCapacitySnapshot.create({
      data: {
        syncRecordId: record.id,
        segmentId: f.segment.id,
        source: resourceType === "Employee" ? "Workday" : "Fieldglass",
        resourceType,
        skill: "API " + resourceType,
        availableFte: "4",
        committedFte: "1",
        periodStart: new Date(f.input.periodStart),
        periodEnd: new Date(f.input.periodEnd),
      },
    });
    ids.push(row.id);
  }
  await service.processPending();
  await service.processPending();
  const rows = await db.capacitySnapshot.findMany({
    where: { stagingId: { in: ids } },
    orderBy: { source: "desc" },
  });
  expect(rows).toHaveLength(2);
  expect(rows.find((x) => x.source === "Workday")).toMatchObject({
    portfolioId: p2.id,
    squadId: employee.id,
  });
  expect(rows.find((x) => x.source === "Fieldglass")).toMatchObject({
    portfolioId: f.p.id,
    squadId: contractor.id,
  });
  expect(rows[0].providerCohort).not.toBe(rows[1].providerCohort);
  await db.demandTeam.create({
    data: { name: "Employee", portfolioId: f.p.id },
  });
  const bad = await db.integrationCapacitySnapshot.create({
    data: {
      syncRecordId: record.id,
      segmentId: f.segment.id,
      source: "Workday",
      resourceType: "Employee",
      skill: "Other",
      availableFte: "1",
      committedFte: "0",
      periodStart: new Date(f.input.periodStart),
      periodEnd: new Date(f.input.periodEnd),
    },
  });
  await expect(service.processPending()).rejects.toMatchObject({
    code: "CAPACITY_MAPPING_MISSING",
  });
  expect(
    await db.capacitySnapshot.count({ where: { stagingId: bad.id } }),
  ).toBe(0);
  expect(
    (
      await db.integrationCapacitySnapshot.findUniqueOrThrow({
        where: { id: bad.id },
      })
    ).status,
  ).toBe("Staged");
  await db.integrationCapacitySnapshot.update({
    where: { id: bad.id },
    data: { status: "Failed" },
  });
});
