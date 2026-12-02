/** Verify decimal calculations, effective persistence and fail-closed scopes in PostgreSQL. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import { config } from "../src/config";
import * as service from "../src/features/intelligence/service";
import { transaction } from "../src/features/intelligence/repository";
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

import request from "supertest";
import { createApp } from "../src/app";
/** Exercise real auth, origin and CSRF guards in process. */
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
it.each([
  "executive",
  "segment",
  "application",
  "quality",
  "adoption",
  "automation",
])(
  "returns complete scoped %s metrics and missing denominator states",
  async (view) => {
    const f = await fixture();
    const response = await call(f, "get", "/intelligence/" + view).query({
      applicationId: f.app.id,
      startDate: "2026-01-01T00:00:00Z",
      endDate: "2026-01-03T00:00:00Z",
    });
    expect(response.status).toBe(200);
    expect(response.body.applications.map((x: { id: string }) => x.id)).toEqual(
      [f.app.id],
    );
    expect(response.body.metrics.length).toBeGreaterThan(80);
    expect(
      response.body.metrics.find(
        (x: { key: string }) => x.key === "test_execution_pass_rate",
      ).status,
    ).toBe("Unavailable");
  },
);
it("creates observations then reads persisted metrics and definition context", async () => {
  const f = await fixture();
  const res = await call(f, "post", "/metrics/observations").send(f.input);
  expect(res.status).toBe(201);
  expect(
    await db.metricObservation.findUnique({ where: { id: res.body.id } }),
  ).not.toBeNull();
  expect(
    (await call(f, "post", "/metrics/observations").send(f.input)).status,
  ).toBe(409);
  const defs = await call(f, "get", "/metrics/definitions");
  expect(defs.status).toBe(200);
  expect(
    defs.body.items.find((x: { id: string }) => x.id === f.def.id).histories,
  ).toHaveLength(1);
});
it("patches definitions with audit and returns 409 on stale version", async () => {
  const f = await fixture();
  const body = {
    version: 1,
    effectiveFrom: "2026-02-01T00:00:00Z",
    sourcePrecedence: ["measured"],
    freshnessHours: 24,
    threshold: "5",
    weights: {},
    reason: "Audited configured baseline",
  };
  expect(
    (await call(f, "patch", "/metrics/definitions/" + f.def.id).send(body))
      .status,
  ).toBe(200);
  expect(
    (await call(f, "patch", "/metrics/definitions/" + f.def.id).send(body))
      .status,
  ).toBe(409);
  expect(
    await db.auditEvent.count({
      where: { entityId: f.def.id, action: "MetricConfigured" },
    }),
  ).toBe(1);
});
it("rejects absent auth and CSRF and validates all request boundaries", async () => {
  const f = await fixture();
  expect(
    (await request(createApp()).get("/api/v1/intelligence/quality")).status,
  ).toBe(401);
  expect(
    (
      await request(createApp())
        .post("/api/v1/metrics/observations")
        .set("Cookie", `eqip_session=${f.auth.token}`)
        .set("Origin", config.origins[0])
        .send(f.input)
    ).status,
  ).toBe(403);
  expect((await call(f, "get", "/intelligence/invalid")).status).toBe(422);
  expect(
    (
      await call(f, "post", "/metrics/observations").send({
        ...f.input,
        inputUnit: "count",
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await call(f, "get", "/intelligence/quality").query({
        applicationId: randomUUID(),
      })
    ).status,
  ).toBe(404);
});

it("persists read intent before a successful HTTP response", async () => {
  const f = await fixture();
  const response = await call(f, "get", "/applications/" + f.app.id);
  expect(response.status).toBe(200);
  const usage = await db.usageEvent.findUniqueOrThrow({
    where: { requestId: response.headers["x-request-id"] },
  });
  expect(usage.applicationId).toBe(f.app.id);
  expect(usage.userId).toBe(f.actor.userId);
  expect(usage.action).toBe("GET");
});

it("captures one bounded list intent without fabricated per-item views", async () => {
  const f = await fixture();
  const response = await call(f, "get", "/applications").query({ pageSize: 2 });
  expect(response.status).toBe(200);
  const intent = await db.usageReadIntent.findUniqueOrThrow({
    where: { requestId: response.headers["x-request-id"] },
  });
  expect(intent.returnedItemCount).toBeLessThanOrEqual(2);
  expect(intent.semantics).toContain("item view not measured");
  expect(
    await db.usageEvent.count({ where: { requestId: intent.requestId } }),
  ).toBe(0);
});
it("does not return success when durable read capture fails", async () => {
  const f = await fixture();
  await db.$executeRawUnsafe(
    `ALTER TABLE usage_events ADD CONSTRAINT intelligence_test_capture_failure CHECK(application_id <> '${f.app.id}'::uuid) NOT VALID`,
  );
  try {
    const response = await call(f, "get", "/applications/" + f.app.id);
    expect(response.status).toBe(500);
    expect(
      await db.usageEvent.count({
        where: { requestId: response.headers["x-request-id"] },
      }),
    ).toBe(0);
  } finally {
    await db.$executeRawUnsafe(
      "ALTER TABLE usage_events DROP CONSTRAINT intelligence_test_capture_failure",
    );
  }
});
it("returns previous effective partitions over the actual API", async () => {
  const f = await fixture();
  await call(f, "post", "/metrics/observations").send(f.input);
  await call(f, "patch", "/metrics/definitions/" + f.def.id).send({
    version: 1,
    effectiveFrom: "2026-01-03T00:00:00Z",
    sourcePrecedence: ["measured"],
    threshold: null,
    freshnessHours: 48,
    weights: {},
    reason: "API previous effective boundary",
  });
  const response = await call(f, "get", "/intelligence/adoption").query({
    applicationId: f.app.id,
    startDate: "2026-01-05T00:00:00Z",
    endDate: "2026-01-09T00:00:00Z",
  });
  expect(response.status).toBe(200);
  const metric = response.body.metrics.find(
    (x: { id: string }) => x.id === f.def.id,
  );
  expect(metric.trend.partitions).toHaveLength(2);
  expect(metric.trend.previous).toBeNull();
});

it("returns weighted multiapp governance and heterogeneous scope variants over HTTP", async () => {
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
      name: "API second app",
      segmentId: f.app.segmentId,
      productArea: area,
    },
  });
  const governance = await import("../src/features/governance/service");
  for (const [applicationId, weight, requiredEvidence] of [
    [f.app.id, 1, []],
    [other.id, 9, ["Missing"]],
  ] as const)
    await governance.create(
      f.actor,
      "procedures",
      {
        code: randomUUID(),
        name: "API weighted policy",
        description: "Weighted HTTP obligation",
        ownerId: f.actor.userId,
        segmentId: f.app.segmentId,
        applicationId,
        weight,
        requiredEvidence,
        requiredApproval: false,
        complianceRule: "Evidence",
      },
      randomUUID(),
    );
  const live = await call(f, "get", "/intelligence/quality").query({
    productArea: area,
  });
  expect(live.status).toBe(200);
  expect(
    live.body.metrics.find(
      (x: { key: string }) => x.key === "eqe_compliance_score",
    ).value,
  ).toBe("10.000000");
  const configured = await call(
    f,
    "patch",
    "/metrics/definitions/" + f.def.id,
  ).send({
    applicationId: f.app.id,
    segmentId: f.app.segmentId,
    version: 1,
    effectiveFrom: "2026-01-01T00:00:00Z",
    sourcePrecedence: ["measured"],
    threshold: null,
    freshnessHours: 48,
    weights: {},
    reason: "API scoped numerical variant",
  });
  expect(configured.status).toBe(200);
  expect(
    (
      await call(f, "post", "/metrics/observations").send({
        ...f.input,
        definitionId: configured.body.id,
        version: 2,
        numerator: "3",
      })
    ).status,
  ).toBe(201);
  expect(
    (
      await call(f, "post", "/metrics/observations").send({
        ...f.input,
        applicationId: other.id,
        numerator: "7",
      })
    ).status,
  ).toBe(201);
  const response = await call(f, "get", "/intelligence/adoption").query({
    productArea: area,
    startDate: "2026-01-01T00:00:00Z",
    endDate: "2026-01-03T00:00:00Z",
  });
  expect(response.status).toBe(200);
  const metric = response.body.metrics.find(
    (x: { key: string }) => x.key === f.def.key,
  );
  expect(metric.value).toBeNull();
  expect(metric.pooling).toBe("NotPooled");
  expect(
    metric.scopePartitions
      .map((x: { metric: { value: string } }) => x.metric.value)
      .sort(),
  ).toEqual(["3.000000", "7.000000"]);
});

it.each([
  ["40001", 1, 200, 2],
  ["40P01", 1, 500, 1],
  ["40001", 99, 409, 4],
  ["23514", 99, 500, 1],
])(
  "captures default dashboard HTTP intent with SQLSTATE %s failing %s times",
  async (sqlState, failures, status, attempts) => {
    const f = await fixture();
    // Prisma reports ORM-trigger 40P01 as an unstructured unknown error: do not retry it.
    // Sequences are nontransactional: count actual aborted PostgreSQL attempts,
    // without mocking Prisma or letting any failed usage insert survive rollback.
    await db.$executeRawUnsafe("CREATE SEQUENCE intelligence_capture_attempts");
    await db.$executeRawUnsafe(`CREATE FUNCTION intelligence_capture_retry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF nextval('intelligence_capture_attempts') <= ${failures} THEN
      RAISE EXCEPTION 'capture failure' USING ERRCODE = '${sqlState}';
    END IF;
    RETURN NEW;
  END $$`);
    await db.$executeRawUnsafe(
      "CREATE TRIGGER intelligence_capture_retry BEFORE INSERT ON usage_read_intents FOR EACH ROW EXECUTE FUNCTION intelligence_capture_retry()",
    );
    try {
      const response = await call(f, "get", "/intelligence/quality");
      expect(response.status).toBe(status);
      const requestId = response.headers["x-request-id"];
      const count = await db.usageReadIntent.count({ where: { requestId } });
      expect(count).toBe(status === 200 ? 1 : 0);
      expect(await db.usageEvent.count({ where: { requestId } })).toBe(0);
      const sequence = await db.$queryRawUnsafe<{ last_value: bigint }[]>(
        "SELECT last_value FROM intelligence_capture_attempts",
      );
      expect(Number(sequence[0].last_value)).toBe(attempts);
      if (status === 200) {
        expect(response.body.view).toBe("quality");
        expect(response.body.metrics.length).toBeGreaterThan(80);
        const intent = await db.usageReadIntent.findUniqueOrThrow({
          where: { requestId },
        });
        expect(intent.userId).toBe(f.actor.userId);
        expect(intent.applicationIds).toContain(f.app.id);
      }
    } finally {
      await db.$executeRawUnsafe(
        "DROP TRIGGER intelligence_capture_retry ON usage_read_intents",
      );
      await db.$executeRawUnsafe("DROP FUNCTION intelligence_capture_retry()");
      await db.$executeRawUnsafe("DROP SEQUENCE intelligence_capture_attempts");
    }
  },
);

it("serves concurrent scoped live dashboards and reloads with exactly one durable capture per request", async () => {
  const f = await fixture();
  for (let round = 0; round < 2; round++) {
    const responses = await Promise.all(
      Array.from({ length: 2 }, () =>
        call(f, "get", "/intelligence/quality").query({
          applicationId: f.app.id,
        }),
      ),
    );
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.body.view).toBe("quality");
      const requestId = response.headers["x-request-id"];
      expect(await db.usageEvent.count({ where: { requestId } })).toBe(1);
    }
  }
});
