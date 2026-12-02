/** Verify decimal calculations, effective persistence and fail-closed scopes in PostgreSQL. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import { config } from "../src/config";
import * as service from "../src/features/intelligence/service";
import * as governance from "../src/features/governance/service";
import * as envService from "../src/features/environments/service";
import {
  transaction,
  mutationTransaction,
  retryableConflict,
} from "../src/features/intelligence/repository";
import { Prisma } from "@prisma/client";
/** Create isolated mutable test records and a real server actor. */
export async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Intelligence measured fixture",
      segmentId: insuranceId,
    },
  });
  const def = await db.metricDefinition.create({
    data: {
      key: "test_" + randomUUID(),
      name: "Measured cost",
      category: "Adoption",
      unit: "USD",
      inputUnit: "USD",
      description: "Validated financial ledger inputs",
      formulaId: "sum",
      sourcePrecedence: ["measured"],
      weights: {},
      freshnessHours: 1,
      effectiveFrom: new Date("2020-01-01"),
    },
  });
  await db.metricConfigHistory.create({
    data: {
      definitionId: def.id,
      version: 1,
      effectiveFrom: def.effectiveFrom,
      snapshot: JSON.parse(JSON.stringify(def)),
      reason: "Test-only measured ledger",
    },
  });
  const input = {
    definitionId: def.id,
    version: 1,
    applicationId: app.id,
    observedAt: "2026-01-02T00:00:00Z",
    source: "measured",
    sourceReference: randomUUID(),
    provenance: "Validated test-only ledger measurement",
    unit: "USD",
    inputUnit: "USD",
    numerator: "0.1",
  };
  return { auth, actor, app, def, input };
}
it.each([
  ["ratio", "1", "3", "33.333333"],
  ["ratio", "1", "0", null],
  ["ratio", "1", null, null],
  ["sum", "0.1", null, "0.100000"],
  ["sum", null, null, null],
])(
  "calculates %s with decimal numerator %s denominator %s",
  (formula, n, d, value) => {
    expect(service.calculate(formula, n, d)).toBe(value);
  },
);
it("rejects executable formula strings", () => {
  expect(() => service.calculate("process.exit()", "1", null)).toThrow(
    "Unsupported",
  );
});
it("persists decimal observations and rereads source provenance and stale freshness", async () => {
  const f = await fixture();
  const row = await service.observe(f.actor, f.input, randomUUID());
  expect(
    (
      await db.metricObservation.findUniqueOrThrow({ where: { id: row.id } })
    ).numerator.toString(),
  ).toBe("0.1");
  const result = await service.dashboard(f.actor, "adoption", {
    applicationId: f.app.id,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  const metric = result.metrics.find((x) => x.id === f.def.id)!;
  expect(metric.value).toBe("0.100000");
  expect(metric.freshness).toBe("Stale");
  expect(metric.provenance).toHaveLength(1);
});
it("rejects duplicate observations without extra audit", async () => {
  const f = await fixture();
  await service.observe(f.actor, f.input, "first");
  const before = await db.auditEvent.count();
  await expect(
    service.observe(f.actor, f.input, "duplicate"),
  ).rejects.toMatchObject({ status: 409 });
  expect(await db.auditEvent.count()).toBe(before);
});
it("rejects missing units, future observations, injected payload and scalar denominator", async () => {
  const f = await fixture();
  for (const input of [
    { ...f.input, unit: "hours" },
    { ...f.input, observedAt: "2099-01-01T00:00:00Z" },
    { ...f.input, denominator: "2" },
    { ...f.input, formulaId: "eval" },
  ])
    await expect(
      service.observe(f.actor, input, randomUUID()),
    ).rejects.toBeDefined();
});
it("keeps effective history and stale writes atomic", async () => {
  const f = await fixture();
  const patch = {
    version: 1,
    effectiveFrom: "2026-01-03T00:00:00Z",
    sourcePrecedence: ["measured"],
    threshold: "10",
    freshnessHours: 48,
    weights: {},
    reason: "Measured policy update",
  };
  const row = await service.configure(f.actor, f.def.id, patch, randomUUID());
  expect(row.version).toBe(2);
  expect(
    await db.metricConfigHistory.count({ where: { definitionId: f.def.id } }),
  ).toBe(2);
  await expect(
    service.configure(f.actor, f.def.id, patch, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    service.observe(
      f.actor,
      { ...f.input, observedAt: "2026-01-04T00:00:00Z" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await service.observe(f.actor, f.input, randomUUID());
});
it("propagates transactional audit failure without persisting a business mutation", async () => {
  const f = await fixture();
  await expect(
    transaction(async (tx) => {
      await tx.metricDefinition.update({
        where: { id: f.def.id },
        data: { threshold: "123" },
      });
      await tx.auditEvent.create({
        data: {
          actorId: randomUUID(),
          action: "Invalid actor",
          requestId: "rollback",
        },
      });
    }),
  ).rejects.toBeDefined();
  expect(
    (await db.metricDefinition.findUniqueOrThrow({ where: { id: f.def.id } }))
      .threshold,
  ).toBeNull();
});
it("denies unauthorized scopes before reading any counts and configuration", async () => {
  const f = await fixture();
  const denied = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [],
  };
  await expect(service.dashboard(denied, "quality", {})).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    service.observe(denied, f.input, "denied"),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    service.configure(denied, f.def.id, {}, "denied"),
  ).rejects.toMatchObject({ status: 403 });
});
it("validates weights, source duplicates and date ordering", async () => {
  const f = await fixture();
  for (const input of [
    { startDate: "2026-01-03T00:00:00Z", endDate: "2026-01-01T00:00:00Z" },
    { endDate: "2099-01-01T00:00:00Z" },
    { applicationId: randomUUID() },
  ])
    await expect(
      service.dashboard(f.actor, "quality", input),
    ).rejects.toBeDefined();
  await expect(
    service.configure(
      f.actor,
      f.def.id,
      {
        version: 1,
        effectiveFrom: "2026-01-03T00:00:00Z",
        weights: { evil: "1" },
        sourcePrecedence: ["measured"],
        threshold: null,
        freshnessHours: 1,
        reason: "Invalid weight policy",
      },
      "invalid",
    ),
  ).rejects.toMatchObject({ status: 422 });
});
it("records actual successful server resource usage with user and application references", async () => {
  const f = await fixture();
  await service.recordUsage(
    f.actor,
    "GET",
    "/api/v1/applications/" + f.app.id,
    undefined,
    "usage" + f.app.id,
  );
  const usage = await db.usageEvent.findUniqueOrThrow({
    where: { requestId: "usage" + f.app.id },
  });
  expect(usage.userId).toBe(f.actor.userId);
  expect(usage.applicationId).toBe(f.app.id);
  await service.recordUsage(
    f.actor,
    "GET",
    "/api/v1/applications/" + randomUUID(),
    undefined,
    "no-resource",
  );
  expect(
    await db.usageEvent.findUnique({ where: { requestId: "no-resource" } }),
  ).toBeNull();
});
it("validates positive normalized composite weights without injecting components", async () => {
  const f = await fixture();
  const original = await db.metricDefinition.findUniqueOrThrow({
    where: { key: "enterprise_quality_score" },
  });
  const def = await db.metricDefinition.create({
    data: {
      key: "weighted_" + randomUUID(),
      name: "Weighted fixture",
      category: "Executive",
      unit: "score",
      inputUnit: "score",
      description: "Weighted fixture",
      formulaId: "weighted",
      sourcePrecedence: ["internal"],
      weights: {
        test_execution_pass_rate: "0.5",
        quality_gate_pass_rate: "0.5",
      },
      freshnessHours: 24,
      effectiveFrom: new Date("2020-01-01"),
    },
  });
  await db.metricConfigHistory.create({
    data: {
      definitionId: def.id,
      version: 1,
      effectiveFrom: def.effectiveFrom,
      snapshot: JSON.parse(JSON.stringify(def)),
      reason: "Weighted test fixture",
    },
  });
  expect(original.formulaId).toBe("weighted");
  const patch = {
    version: 1,
    effectiveFrom: "2026-01-01T00:00:00Z",
    sourcePrecedence: ["internal"],
    threshold: null,
    freshnessHours: 24,
    reason: "Validated composite policy",
  };
  for (const weights of [
    { evil: "1" },
    { test_execution_pass_rate: "0.3" },
    { test_execution_pass_rate: "0" },
    {},
  ])
    await expect(
      service.configure(f.actor, def.id, { ...patch, weights }, randomUUID()),
    ).rejects.toMatchObject({ status: 422 });
  expect(
    (
      await service.configure(
        f.actor,
        def.id,
        {
          ...patch,
          weights: {
            test_execution_pass_rate: "0.5",
            quality_gate_pass_rate: "0.5",
          },
        },
        randomUUID(),
      )
    ).version,
  ).toBe(2);
});
it("validates ratio denominators, units and source priority with persisted measured inputs", async () => {
  const f = await fixture();
  const def = await db.metricDefinition.findUniqueOrThrow({
    where: { key: "automation_coverage" },
  });
  const input = {
    ...f.input,
    definitionId: def.id,
    unit: "percent",
    inputUnit: "count",
    numerator: "1",
    denominator: "2",
  };
  for (const denominator of [undefined, "0", "0.5"])
    await expect(
      service.observe(f.actor, { ...input, denominator }, randomUUID()),
    ).rejects.toMatchObject({ status: 422 });
  await service.observe(f.actor, input, randomUUID());
  const result = await service.dashboard(f.actor, "automation", {
    applicationId: f.app.id,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  expect(result.metrics.find((x) => x.id === def.id)?.value).toBe("50.000000");
  expect(result.metrics.find((x) => x.id === def.id)?.source).toBe("measured");
});
it("limits a segment actor to its assigned application before counts", async () => {
  const f = await fixture();
  const other = await db.application.create({
    data: { code: randomUUID(), name: "Forbidden app", segmentId: insuranceId },
  });
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: insuranceId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: f.app.name,
        role: "Read Only User",
        permissions: [{ resource: "intelligence", permission: "View" }],
      },
    ],
  };
  const result = await service.dashboard(actor, "quality", {
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  expect(result.applications.map((x) => x.id)).toEqual([f.app.id]);
  await expect(
    service.dashboard(actor, "quality", { applicationId: other.id }),
  ).rejects.toMatchObject({ status: 404 });
});

it("partitions effective changes without discarding earlier observations", async () => {
  const f = await fixture();
  await service.observe(f.actor, f.input, randomUUID());
  await service.configure(
    f.actor,
    f.def.id,
    {
      version: 1,
      effectiveFrom: "2026-01-03T00:00:00Z",
      sourcePrecedence: ["measured"],
      threshold: null,
      freshnessHours: 48,
      weights: {},
      reason: "Partition boundary policy",
    },
    randomUUID(),
  );
  await service.observe(
    f.actor,
    {
      ...f.input,
      version: 2,
      observedAt: "2026-01-04T00:00:00Z",
      sourceReference: randomUUID(),
      numerator: "0.2",
    },
    randomUUID(),
  );
  const result = await service.dashboard(f.actor, "adoption", {
    applicationId: f.app.id,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-05T00:00:00Z",
  });
  const metric = result.metrics.find((x) => x.id === f.def.id)!;
  expect(metric.value).toBeNull();
  expect(metric.partitions.map((x) => x.value)).toEqual([
    "0.100000",
    "0.200000",
  ]);
  expect(metric.partitions.map((x) => x.configVersion)).toEqual([1, 2]);
});
it("protects observation and configuration history from direct SQL mutation", async () => {
  const f = await fixture();
  const row = await service.observe(f.actor, f.input, randomUUID());
  await expect(
    db.metricObservation.update({
      where: { id: row.id },
      data: { numerator: "9" },
    }),
  ).rejects.toBeDefined();
  await expect(
    db.metricConfigHistory.deleteMany({ where: { definitionId: f.def.id } }),
  ).rejects.toBeDefined();
  expect(
    (
      await db.metricObservation.findUniqueOrThrow({ where: { id: row.id } })
    ).numerator.toString(),
  ).toBe("0.1");
});
it("isolates application variants and permits explicitly scoped configuration grants", async () => {
  const f = await fixture();
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: f.app.segmentId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: f.app.name,
        role: "QE Manager",
        permissions: [
          { resource: "intelligence", permission: "View" },
          { resource: "intelligence", permission: "Configure" },
        ],
      },
    ],
  };
  const row = await service.configure(
    actor,
    f.def.id,
    {
      applicationId: f.app.id,
      segmentId: f.app.segmentId,
      version: 1,
      effectiveFrom: "2026-01-03T00:00:00Z",
      sourcePrecedence: ["measured"],
      threshold: null,
      freshnessHours: 48,
      weights: {},
      reason: "Scoped application policy",
    },
    randomUUID(),
  );
  expect(row.id).not.toBe(f.def.id);
  expect(row.applicationId).toBe(f.app.id);
  expect(
    (await db.metricDefinition.findUniqueOrThrow({ where: { id: f.def.id } }))
      .version,
  ).toBe(1);
  await expect(
    service.configure(
      actor,
      f.def.id,
      {
        version: 1,
        effectiveFrom: "2026-01-03T00:00:00Z",
        sourcePrecedence: ["measured"],
        threshold: null,
        freshnessHours: 48,
        weights: {},
        reason: "Forbidden global policy",
      },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
});
it("does not leak denied source counts, owner names or measured fallback", async () => {
  const f = await fixture();
  const actor = {
    ...f.actor,
    platformAdmin: false,
    permissions: [],
    scopes: [
      {
        id: randomUUID(),
        segmentId: f.app.segmentId,
        segmentName: "Insurance",
        applicationId: f.app.id,
        applicationName: f.app.name,
        role: "Read Only User",
        permissions: [{ resource: "intelligence", permission: "View" }],
      },
    ],
  };
  const result = await service.dashboard(actor, "quality", {
    applicationId: f.app.id,
  });
  expect(
    result.metrics.find((x) => x.key === "automated_test_count")?.value,
  ).toBeNull();
  expect(
    result.metrics.find((x) => x.key === "automated_test_count")?.reason,
  ).toContain("permission");
  expect(result.applications[0].name).toBeNull();
  expect(result.releases).toEqual([]);
});
it("rejects unsupported measured release attribution rather than silently ignoring it", async () => {
  const f = await fixture();
  const result = await service.dashboard(f.actor, "quality", {
    applicationId: f.app.id,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  expect(
    result.metrics.find((x) => x.key === "procedure_adherence")?.reason,
  ).toContain("historical");
});
it.each([
  ["open_critical_defects", "1", "0", "Review"],
  ["availability", "99", "98", "WithinThreshold"],
  ["unknown", "1", "2", "NotApplicable"],
  ["availability", null, "98", "Unavailable"],
])("evaluates contextual threshold %s", (key, value, threshold, expected) => {
  expect(service.thresholdRisk(key!, value, threshold)).toBe(expected);
});

it("uses rolling MAU independent of start and segment denominator from cohort", async () => {
  const f = await fixture();
  await db.usageEvent.create({
    data: {
      userId: f.actor.userId,
      applicationId: f.app.id,
      resource: "applications",
      action: "GET",
      requestId: randomUUID(),
      occurredAt: new Date("2026-01-02T00:00:00Z"),
    },
  });
  const result = await service.dashboard(f.actor, "adoption", {
    applicationId: f.app.id,
    startDate: "2026-01-10T00:00:00Z",
    endDate: "2026-01-20T00:00:00Z",
  });
  expect(result.metrics.find((x) => x.key === "active_users")?.value).toBe(
    "0.000000",
  );
  expect(
    result.metrics.find((x) => x.key === "monthly_active_users")?.value,
  ).toBe("1.000000");
  expect(result.metrics.find((x) => x.key === "segment_adoption")?.value).toBe(
    "0.000000",
  );
});
it("wires live governance and makes unsupported historical compliance explicit", async () => {
  const f = await fixture();
  await governance.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Live obligation",
      description: "Explicit live test obligation",
      ownerId: f.actor.userId,
      segmentId: f.app.segmentId,
      applicationId: f.app.id,
      requiredEvidence: [],
      requiredApproval: false,
      complianceRule: "Evidence",
    },
    randomUUID(),
  );
  const live = await service.dashboard(f.actor, "quality", {
    applicationId: f.app.id,
  });
  expect(
    live.metrics.find((x) => x.key === "procedure_adherence")?.source,
  ).toBe("internal");
  expect(
    live.metrics.find((x) => x.key === "procedure_adherence")?.value,
  ).not.toBeNull();
  const historical = await service.dashboard(f.actor, "quality", {
    applicationId: f.app.id,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  expect(
    historical.metrics.find((x) => x.key === "procedure_adherence")?.value,
  ).toBeNull();
  expect(
    historical.metrics.find((x) => x.key === "procedure_adherence")?.reason,
  ).toContain("historical");
});

/** Populate actual result literals, including incomplete and flaky cases. */
async function populated(f: Awaited<ReturnType<typeof fixture>>) {
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Numerical suite",
      type: "ApiTest",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  const execution = await db.execution.create({
    data: {
      suiteId: suite.id,
      applicationId: f.app.id,
      segmentId: f.app.segmentId,
      actorId: f.actor.userId,
      triggerType: "Manual",
      browser: "Chromium",
      testingType: "Regression",
      businessUnit: "Test",
      vp: "Test",
      squad: "Test",
      buildNumber: "1",
      commitId: "fixture",
      description: "Actual numerical fixture",
      scenario: "Mixed",
      duration: 90,
      createdAt: new Date("2026-01-02"),
    },
  });
  for (const [index, status] of [
    "PASSED",
    "PASSED",
    "FAILED",
    "ERROR",
    "NOT_EXECUTED",
    "NOT_EXECUTED",
  ].entries()) {
    const test = await db.testCase.create({
      data: {
        code: randomUUID(),
        name: "Result fixture",
        type: "ApiTest",
        testingType: "Regression",
        applicationId: f.app.id,
        ownerId: f.actor.userId,
        createdById: f.actor.userId,
        priority: "Medium",
        status: "Active",
        automationStatus: "Automated",
        framework: "Synthetic",
        coverageArea: "Fixture",
        portfolio: "Fixture",
        project: "Fixture",
        tags: [],
        evidenceRequirements: [],
      },
    });
    await db.executionResult.create({
      data: {
        executionId: execution.id,
        applicationId: f.app.id,
        testId: test.id,
        testVersion: 1,
        testKey: test.code,
        testSummary: test.name,
        automationStatus: "Automated",
        requiredArtifacts: [],
        status,
        flaky: index === 1,
      },
    });
  }
  return execution;
}
it("calculates populated execution pass/completion/stability and exact provenance", async () => {
  const f = await fixture();
  await populated(f);
  const result = await service.dashboard(f.actor, "quality", {
    applicationId: f.app.id,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  const metric = (key: string) => result.metrics.find((x) => x.key === key)!;
  expect(metric("test_execution_pass_rate").value).toBe("50.000000");
  expect(metric("test_completion").value).toBe("66.666667");
  expect(metric("automation_stability").value).toBe("25.000000");
  expect(metric("failed_test_count").value).toBe("2.000000");
  expect(metric("blocked_test_count").value).toBe("0.000000");
  expect(metric("average_execution_duration").value).toBe("90.000000");
  expect(metric("test_execution_pass_rate").provenance[0]).toMatchObject({
    numerator: "2",
    denominator: "4",
    configVersion: 1,
    source: "internal",
  });
});
it("pools governance obligation weights over two apps, not app score averages", async () => {
  const f = await fixture();
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  f.app = await db.application.update({
    where: { id: f.app.id },
    data: { segmentId: segment.id },
  });
  const area = randomUUID();
  await db.application.update({
    where: { id: f.app.id },
    data: { productArea: area },
  });
  const other = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Second weighted app",
      segmentId: f.app.segmentId,
      productArea: area,
    },
  });
  for (const [app, weight, evidence] of [
    [f.app.id, 1, []],
    [other.id, 9, ["Missing"]],
  ] as const)
    await governance.create(
      f.actor,
      "procedures",
      {
        code: randomUUID(),
        name: "Weighted obligation",
        description: "Exact weighted cohort fixture",
        ownerId: f.actor.userId,
        segmentId: f.app.segmentId,
        applicationId: app,
        weight,
        requiredEvidence: evidence,
        requiredApproval: false,
        complianceRule: "Evidence",
      },
      randomUUID(),
    );
  const result = await service.dashboard(f.actor, "quality", {
    productArea: area,
  });
  const metric = result.metrics.find((x) => x.key === "eqe_compliance_score")!;
  expect(metric.value).toBe("10.000000");
  expect(metric.provenance[0].details).toMatchObject({
    numerator: 100,
    denominator: 10,
  });
  expect(metric.trend.previous).toBeNull();
  expect(metric.trend.delta).toBeNull();
});
it("returns heterogeneous application variants as nonpooled scoped values", async () => {
  const f = await fixture();
  const area = randomUUID();
  await db.application.update({
    where: { id: f.app.id },
    data: { productArea: area },
  });
  const other = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Global variant app",
      segmentId: f.app.segmentId,
      productArea: area,
    },
  });
  const variant = await service.configure(
    f.actor,
    f.def.id,
    {
      applicationId: f.app.id,
      segmentId: f.app.segmentId,
      version: 1,
      effectiveFrom: "2026-01-01T00:00:00Z",
      sourcePrecedence: ["measured"],
      threshold: null,
      freshnessHours: 48,
      weights: {},
      reason: "Scoped numerical variant",
    },
    randomUUID(),
  );
  await service.observe(
    f.actor,
    { ...f.input, definitionId: variant.id, version: 2, numerator: "3" },
    randomUUID(),
  );
  await service.observe(
    f.actor,
    { ...f.input, applicationId: other.id, numerator: "7" },
    randomUUID(),
  );
  const result = await service.dashboard(f.actor, "adoption", {
    productArea: area,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  const metric = result.metrics.find((x) => x.key === f.def.key)!;
  expect(metric.value).toBeNull();
  expect(metric.pooling).toBe("NotPooled");
  expect(metric.scopePartitions.map((x) => x.metric?.value).sort()).toEqual([
    "3.000000",
    "7.000000",
  ]);
});
it("includes separately evaluated effective previous-window partitions", async () => {
  const f = await fixture();
  await service.observe(f.actor, f.input, randomUUID());
  await service.configure(
    f.actor,
    f.def.id,
    {
      version: 1,
      effectiveFrom: "2026-01-03T00:00:00Z",
      sourcePrecedence: ["measured"],
      threshold: null,
      freshnessHours: 48,
      weights: {},
      reason: "Previous partition boundary",
    },
    randomUUID(),
  );
  await service.observe(
    f.actor,
    {
      ...f.input,
      version: 2,
      observedAt: "2026-01-04T00:00:00Z",
      numerator: "2",
    },
    randomUUID(),
  );
  const result = await service.dashboard(f.actor, "adoption", {
    applicationId: f.app.id,
    startDate: "2026-01-05T00:00:00Z",
    endDate: "2026-01-09T00:00:00Z",
  });
  const metric = result.metrics.find((x) => x.id === f.def.id)!;
  expect(metric.trend.previous).toBeNull();
  expect(metric.trend.partitions.map((x) => x.value)).toEqual([
    "0.100000",
    "2.000000",
  ]);
});
it("rejects malformed history and retroactive changes without altering retained observations", async () => {
  const f = await fixture();
  await service.observe(
    f.actor,
    { ...f.input, observedAt: "2026-01-04T00:00:00Z" },
    randomUUID(),
  );
  await expect(
    service.configure(
      f.actor,
      f.def.id,
      {
        version: 1,
        effectiveFrom: "2026-01-03T00:00:00Z",
        sourcePrecedence: ["measured"],
        threshold: null,
        freshnessHours: 48,
        weights: {},
        reason: "Invalid retroactive change",
      },
      randomUUID(),
    ),
  ).rejects.toBeDefined();
  expect(
    (await db.metricDefinition.findUniqueOrThrow({ where: { id: f.def.id } }))
      .version,
  ).toBe(1);
  await expect(
    db.metricConfigHistory.create({
      data: {
        definitionId: f.def.id,
        version: 2,
        effectiveFrom: new Date("2026-01-05"),
        snapshot: { ...JSON.parse(JSON.stringify(f.def)), id: randomUUID() },
        reason: "Forged snapshot",
      },
    }),
  ).rejects.toBeDefined();
});
it("reloads session and actual permissions before mutation and fails closed on revoked session", async () => {
  const f = await fixture();
  await db.session.update({
    where: { id: f.actor.sessionId },
    data: { revokedAt: new Date() },
  });
  await expect(
    service.observe(f.actor, f.input, randomUUID()),
  ).rejects.toMatchObject({ status: 401 });
  expect(
    await db.metricObservation.count({ where: { definitionId: f.def.id } }),
  ).toBe(0);
});
/** Build real live environment and test-data source records. */
async function readinessFixture() {
  const f = await fixture();
  const row = await envService.create(
    f.actor,
    {
      code: randomUUID(),
      name: "Intelligence readiness",
      type: "QA",
      segmentId: f.app.segmentId,
      ownerId: f.actor.userId,
      applicationIds: [f.app.id],
      availabilityStatus: "Available",
      healthStatus: "Healthy",
      currentReleaseId: null,
      activeUsers: 0,
      capacity: 10,
      maintenanceWindows: [],
      lastRefreshDate: new Date().toISOString(),
      dataRefreshStatus: "Current",
      dependencyIds: [],
      monitoringLink: "https://simulation.example/readiness",
      monitoringSimulated: true,
      incidentHistory: [],
    },
    randomUUID(),
  );
  await db.dataSet.create({
    data: {
      code: randomUUID(),
      name: "Readiness source",
      applicationId: f.app.id,
      segmentId: f.app.segmentId,
      environmentId: row.id,
      ownerId: f.actor.userId,
      dataType: "Reference",
      sourceSystem: "Synthetic",
      sensitivity: "Internal",
      synthetic: true,
      expirationDate: new Date(Date.now() + 86400000),
      refreshDate: new Date(),
      provisioningStatus: "Available",
      outcomeDigest: "fixture",
      recordCount: 10,
    },
  });
  return { ...f, row };
}
it("uses live resource readiness happy/degraded and current owner state, never historical trends", async () => {
  const f = await readinessFixture();
  const read = async () =>
    (
      await service.dashboard(f.actor, "quality", { applicationId: f.app.id })
    ).metrics.find((x) => x.key === "resource_readiness")!;
  const happy = await read();
  expect(happy.value).toBe("100.000000");
  expect(happy.trend.previous).toBeNull();
  expect(happy.provenance[0]).toMatchObject({
    numerator: "1",
    denominator: "1",
  });
  await db.environment.update({
    where: { id: f.row.id },
    data: { healthStatus: "Degraded" },
  });
  expect((await read()).value).toBe("0.000000");
  await db.environment.update({
    where: { id: f.row.id },
    data: { healthStatus: "Healthy" },
  });
  const owner = await db.user.findFirstOrThrow({
    where: { email: "reviewer@eqip.example" },
  });
  await db.environment.update({
    where: { id: f.row.id },
    data: { ownerId: owner.id },
  });
  await db.user.update({
    where: { id: owner.id },
    data: { status: "Disabled" },
  });
  expect((await read()).value).toBe("0.000000");
});
it.each(["environments", "testdata", "repository"])(
  "requires independent %s source grant for resource readiness",
  async (resource) => {
    const f = await readinessFixture();
    const actor = {
      ...f.actor,
      platformAdmin: false,
      permissions: [],
      scopes: [
        {
          id: randomUUID(),
          segmentId: f.app.segmentId,
          segmentName: "Insurance",
          applicationId: f.app.id,
          applicationName: f.app.name,
          role: "QE Manager",
          permissions: [
            "intelligence",
            "environments",
            "testdata",
            "repository",
          ]
            .filter((x) => x !== resource)
            .map((resource) => ({ resource, permission: "View" })),
        },
      ],
    };
    const metric = (
      await service.dashboard(actor, "quality", { applicationId: f.app.id })
    ).metrics.find((x) => x.key === "resource_readiness")!;
    expect(metric.value).toBeNull();
    expect(metric.reason).toContain("permissions");
  },
);
it("captures attributable actual writes in the same audit transaction and rolls back failed writes", async () => {
  const f = await fixture();
  const requestId = randomUUID();
  await transaction(async (tx) => {
    await tx.application.update({
      where: { id: f.app.id },
      data: { name: "Actual domain write" },
    });
    await tx.auditEvent.create({
      data: {
        actorId: f.actor.userId,
        entityId: f.app.id,
        action: "ApplicationUpdated",
        requestId,
      },
    });
  });
  const row = await db.intelligenceUsageOutbox.findFirstOrThrow({
    where: { requestId },
  });
  expect(row.actorId).toBe(f.actor.userId);
  expect(row.operation).toBe("UPDATE");
  expect(row.sourceTable).toBe("applications");
  const before = await db.intelligenceUsageOutbox.count({
    where: { applicationId: f.app.id },
  });
  await expect(
    transaction(async (tx) => {
      await tx.application.update({
        where: { id: f.app.id },
        data: { name: "Rollback" },
      });
      throw new Error("Rollback");
    }),
  ).rejects.toThrow();
  expect(
    await db.intelligenceUsageOutbox.count({
      where: { applicationId: f.app.id },
    }),
  ).toBe(before);
});

it("rejects stale Configure grants reloaded from persisted role permissions", async () => {
  const f = await fixture();
  const role = await db.user.findUniqueOrThrow({
    where: { id: f.actor.userId },
    select: { roleId: true },
  });
  const permission = await db.rolePermission.findFirstOrThrow({
    where: {
      roleId: role.roleId,
      resource: "intelligence",
      permission: "Configure",
    },
  });
  await db.rolePermission.delete({
    where: {
      roleId_resource_permission: {
        roleId: permission.roleId,
        resource: permission.resource,
        permission: permission.permission,
      },
    },
  });
  try {
    await expect(
      service.observe(f.actor, f.input, randomUUID()),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await db.metricObservation.count({ where: { definitionId: f.def.id } }),
    ).toBe(0);
  } finally {
    await db.rolePermission.create({ data: permission });
  }
});

it.each([
  ["P2034", undefined, true],
  ["P2010", "40001", true],
  ["P2010", "40P01", true],
  ["P2010", "23505", false],
  ["P2010", undefined, false],
  ["P2002", "40001", false],
  ["P2028", "40001", false],
])(
  "classifies only aborted transaction errors %s/%s",
  (code, sqlState, expected) => {
    const error = new Prisma.PrismaClientKnownRequestError("conflict", {
      code,
      clientVersion: Prisma.prismaVersion.client,
      meta: { code: sqlState },
    });
    expect(retryableConflict(error)).toBe(expected);
    expect(retryableConflict(new Error("40001 serialization failure"))).toBe(
      false,
    );
  },
);

it("retries the actual default live dashboard after a concurrent session update with a fresh snapshot", async () => {
  const f = await fixture();
  let attempts = 0;
  const result = await transaction(async (tx) => {
    attempts++;
    await tx.session.findUniqueOrThrow({ where: { id: f.actor.sessionId } });
    if (attempts === 1)
      await db.session.update({
        where: { id: f.actor.sessionId },
        data: { expiresAt: new Date(Date.now() + 3600000) },
      });
    return service.dashboard(
      f.actor,
      "quality",
      { applicationId: f.app.id },
      tx,
    );
  });
  expect(attempts).toBe(2);
  expect(result.applications.map((x) => x.id)).toEqual([f.app.id]);
  expect(result.metrics.length).toBeGreaterThan(80);
});

it.each(["40001", "40P01"])(
  "rolls back business/audit writes and retries the whole serializable transaction on real SQLSTATE %s",
  async (sqlState) => {
    const f = await fixture();
    let attempts = 0;
    const requestId = randomUUID();
    await mutationTransaction(async (tx) => {
      attempts++;
      const isolation = await tx.$queryRawUnsafe<
        { transaction_isolation: string }[]
      >("SHOW transaction_isolation");
      expect(isolation[0].transaction_isolation).toBe("serializable");
      await tx.application.update({
        where: { id: f.app.id },
        data: { name: "Committed retry" },
      });
      await tx.auditEvent.create({
        data: {
          actorId: f.actor.userId,
          entityId: f.app.id,
          action: "RetryAtomic",
          requestId,
        },
      });
      if (attempts === 1)
        await tx.$executeRawUnsafe(
          `DO $$ BEGIN RAISE EXCEPTION 'aborted test transaction' USING ERRCODE = '${sqlState}'; END $$`,
        );
    });
    expect(attempts).toBe(2);
    expect(await db.auditEvent.count({ where: { requestId } })).toBe(1);
    expect(
      await db.intelligenceUsageOutbox.count({ where: { requestId } }),
    ).toBe(1);
  },
);

it.each(["40001", "23514"])(
  "bounds retries and rolls back all writes for persistent SQLSTATE %s",
  async (sqlState) => {
    const f = await fixture();
    let attempts = 0;
    const requestId = randomUUID();
    await expect(
      transaction(async (tx) => {
        attempts++;
        const isolation = await tx.$queryRawUnsafe<
          { transaction_isolation: string }[]
        >("SHOW transaction_isolation");
        expect(isolation[0].transaction_isolation).toBe("repeatable read");
        await tx.auditEvent.create({
          data: {
            actorId: f.actor.userId,
            action: "RetryExhausted",
            requestId,
          },
        });
        await tx.$executeRawUnsafe(
          `DO $$ BEGIN RAISE EXCEPTION 'persistent failure' USING ERRCODE = '${sqlState}'; END $$`,
        );
      }),
    ).rejects.toMatchObject(
      sqlState === "40001"
        ? { status: 409, code: "CONFLICT" }
        : { code: "P2010", meta: { code: "23514" } },
    );
    expect(attempts).toBe(sqlState === "40001" ? 4 : 1);
    expect(await db.auditEvent.count({ where: { requestId } })).toBe(0);
  },
);

it("retries P2034 after rolling back the complete transaction without duplicating audit", async () => {
  const f = await fixture();
  const requestId = randomUUID();
  let attempts = 0;
  await mutationTransaction(async (tx) => {
    attempts++;
    await tx.auditEvent.create({
      data: { actorId: f.actor.userId, action: "P2034Retry", requestId },
    });
    if (attempts === 1)
      throw new Prisma.PrismaClientKnownRequestError("aborted transaction", {
        code: "P2034",
        clientVersion: Prisma.prismaVersion.client,
      });
  });
  expect(attempts).toBe(2);
  expect(await db.auditEvent.count({ where: { requestId } })).toBe(1);
});
