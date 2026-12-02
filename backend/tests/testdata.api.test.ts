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
    (await call(f, "get", `/datasets?applicationId=${f.app.id}`).expect(200))
      .body.total,
  ).toBe(1);
  expect(
    (await call(f, "get", `/datasets/${id}`).expect(200)).body.sourceSystem,
  ).toBe("Restricted source");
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
    (
      await call(f, "get", `/data-requests?applicationId=${f.app.id}`).expect(
        200,
      )
    ).body.total,
  ).toBe(1);
  expect(
    (await call(f, "get", `/data-requests/${row.body.id}`).expect(200)).body
      .status,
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
  expect(row.status).toBe(201);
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

it("returns compatible request suite arrays backed by foreign keys and rejects duplicate mappings", async () => {
  const f = await fixture();
  const { ownerId, ...input } = f.input;
  const created = await call(f, "post", "/data-requests").send({
    ...input,
    requirementKeys: ["Synthetic reference"],
  });
  expect(created.status).toBe(201);
  expect(created.body.suiteIds).toEqual([f.suite.id]);
  expect(
    await db.requestSuite.count({ where: { requestId: created.body.id } }),
  ).toBe(1);
  expect(
    (
      await call(f, "post", "/data-requests").send({
        ...input,
        code: randomUUID(),
        suiteIds: [f.suite.id, f.suite.id],
      })
    ).status,
  ).toBe(422);
});

/** Exercise isolated omissions/types/bounds against both metadata intake contracts. */
it.each(["/datasets", "/data-requests"])(
  "validates every required field and boundary on %s without persistence",
  async (path) => {
    const f = await fixture();
    const base: Record<string, unknown> = {
      ...f.input,
      requirementKeys: ["Members"],
    };
    if (path === "/data-requests") delete base.ownerId;
    const cases: Array<[string, unknown]> = [];
    for (const field of Object.keys(base).filter(
      (x) => !["suiteIds", "requirementKeys"].includes(x),
    )) {
      cases.push([field, undefined]);
      for (const value of [null, 42, [], {}]) cases.push([field, value]);
    }
    for (const field of ["code", "name", "sourceSystem"])
      for (const value of ["", "   ", "x".repeat(161), "secret@label"])
        cases.push([field, value]);
    for (const field of ["suiteIds", "requirementKeys"])
      for (const value of [
        "not-array",
        [42],
        Array.from({ length: 101 }, (_, i) =>
          field === "suiteIds"
            ? `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
            : `key ${i}`,
        ),
      ])
        cases.push([field, value]);
    cases.push(
      ["requirementKeys", ["   "]],
      ["requirementKeys", ["x".repeat(161)]],
      ["requirementKeys", ["Members", " members "]],
      ["suiteIds", [f.suite.id, f.suite.id]],
      ["synthetic", "true"],
      ["dataType", "Unknown"],
      ["sensitivity", "Unknown"],
      ["expirationDate", "tomorrow"],
    );
    const snapshot = async () => ({
      datasets: await db.dataSet.findMany({
        where: { applicationId: f.app.id },
      }),
      requests: await db.dataRequest.findMany({
        where: { applicationId: f.app.id },
      }),
      operations: await db.dataOperation.count(),
      audits: await db.auditEvent.count(),
      suites: await db.dataSetSuite.count(),
      requestSuites: await db.requestSuite.count(),
    });
    const before = await snapshot();
    for (const [field, value] of cases) {
      const body = { ...base };
      if (value === undefined) delete body[field];
      else body[field] = value;
      const result = await call(f, "post", path).send(body);
      expect(result.status, `${path} ${field} ${JSON.stringify(value)}`).toBe(
        422,
      );
      expect(result.body.error.code).toBe("VALIDATION_ERROR");
      expect(Object.keys(result.body.error.fields)).toEqual([field]);
      expect(result.body.error.fields[field].length).toBeGreaterThan(0);
      expect(await snapshot()).toEqual(before);
    }
    const suiteIds = [f.suite.id];
    for (let i = 1; i < 100; i++)
      suiteIds.push(
        (
          await db.testSuite.create({
            data: { ...f.suite, id: randomUUID(), code: randomUUID() },
          })
        ).id,
      );
    for (const length of [1, 160]) {
      const result = await call(f, "post", path).send({
        ...base,
        code: randomUUID(),
        name: " " + "x".repeat(length) + " ",
        sourceSystem: "x".repeat(length),
        suiteIds,
        requirementKeys: Array.from({ length: 100 }, (_, i) => `key ${i}`),
      });
      expect(result.status).toBe(201);
      expect(result.body.name).toBe("x".repeat(length));
      expect(result.body.suiteIds).toHaveLength(100);
      expect(result.body.requirementKeys).toHaveLength(100);
    }
  },
);

it.each(["/datasets", "/data-requests"])(
  "applies every optional filter with decoys, counts before paging and orders %s",
  async (path) => {
    const f = await fixture();
    const other = await fixture();
    const segment = await db.segment.findFirstOrThrow({
      where: { id: { not: insuranceId } },
    });
    const remoteApp = await db.application.create({
      data: {
        code: randomUUID(),
        name: "Remote catalog",
        segmentId: segment.id,
      },
    });
    const remoteEnv = await db.environment.create({
      data: {
        ...other.env,
        id: randomUUID(),
        code: randomUUID(),
        segmentId: segment.id,
        applications: { create: { applicationId: remoteApp.id } },
      },
    });
    const reader = await db.user.findUniqueOrThrow({
      where: { email: "reader@eqip.example" },
    });
    const marker = "Filter " + randomUUID();
    const requestMode = path === "/data-requests";
    const { ownerId, ...requestInput } = f.input;
    const initial = await call(f, "post", path).send(
      requestMode ? requestInput : f.input,
    );
    expect(initial.status).toBe(201);
    const raw = requestMode
      ? await db.dataRequest.findUniqueOrThrow({
          where: { id: initial.body.id },
        })
      : await db.dataSet.findUniqueOrThrow({ where: { id: initial.body.id } });
    const rows: Array<Record<string, any>> = [];
    const variants = [
      { name: marker + " Alpha" },
      { name: marker + " Beta" },
      { name: marker + " Gamma" },
      { name: "Unrelated name" },
      {
        name: marker + " App decoy",
        applicationId: other.app.id,
        environmentId: other.env.id,
      },
      {
        name: marker + " Segment decoy",
        applicationId: remoteApp.id,
        environmentId: remoteEnv.id,
        segmentId: segment.id,
      },
      { name: marker + " Environment decoy", environmentId: other.env.id },
      {
        name: marker + " Owner decoy",
        [requestMode ? "requesterId" : "ownerId"]: reader.id,
      },
      { name: marker + " Sensitivity decoy", sensitivity: "Public" },
      {
        name: marker + " Status decoy",
        [requestMode ? "status" : "provisioningStatus"]: requestMode
          ? "Rejected"
          : "Retired",
      },
    ];
    await db.applicationEnvironment.create({
      data: { applicationId: f.app.id, environmentId: other.env.id },
    });
    for (const [i, change] of variants.entries()) {
      const data = {
        ...raw,
        id: randomUUID(),
        code: randomUUID(),
        ...(requestMode ? { suiteIds: [] } : {}),
        ...change,
        createdAt: new Date(Date.now() + i * 1000),
        expirationDate: new Date(Date.now() + 86400000 + i * 1000),
      };
      rows.push(
        requestMode
          ? await db.dataRequest.create({ data })
          : await db.dataSet.create({ data }),
      );
    }
    const filters: Record<string, string> = {
      q: marker.toUpperCase(),
      segmentId: insuranceId,
      applicationId: f.app.id,
      environmentId: f.env.id,
      ownerId: f.actor.userId,
      sensitivity: "PHI",
      status: requestMode ? "Pending" : "Draft",
    };
    for (const [field, value] of Object.entries(filters)) {
      // An independent field test, not only an AND query that another filter could mask.
      const query =
        field === "q"
          ? { applicationId: f.app.id, q: value }
          : { q: marker, [field]: value };
      const expected = rows.filter((row) =>
        field === "q"
          ? row.applicationId === f.app.id &&
            row.name.toUpperCase().includes(value)
          : row.name.includes(marker) &&
            String(
              row[
                field === "ownerId" && requestMode
                  ? "requesterId"
                  : field === "status" && !requestMode
                    ? "provisioningStatus"
                    : field
              ],
            ) === value,
      );
      const result = await call(
        f,
        "get",
        path + "?" + new URLSearchParams({ ...query, pageSize: "100" }),
      ).expect(200);
      expect(result.body.total, field).toBe(expected.length);
      expect(result.body.items.map((row: any) => row.id).sort(), field).toEqual(
        expected.map((row) => row.id).sort(),
      );
    }
    for (const sort of ["name", "createdAt", "expirationDate"])
      for (const direction of ["asc", "desc"]) {
        const expected = rows
          .slice(0, 3)
          .sort(
            (a, b) =>
              String(
                a[sort] instanceof Date ? a[sort].toISOString() : a[sort],
              ).localeCompare(
                String(
                  b[sort] instanceof Date ? b[sort].toISOString() : b[sort],
                ),
              ) * (direction === "asc" ? 1 : -1),
          );
        const result = await call(
          f,
          "get",
          path +
            "?" +
            new URLSearchParams({
              ...filters,
              sort,
              direction,
              page: "2",
              pageSize: "1",
            }),
        ).expect(200);
        expect(result.body.total).toBe(3);
        expect(result.body.page).toBe(2);
        expect(result.body.pageSize).toBe(1);
        expect(result.body.items.map((row: any) => row.id)).toEqual([
          expected[1].id,
        ]);
        const first = await call(
          f,
          "get",
          path +
            "?" +
            new URLSearchParams({
              ...filters,
              sort,
              direction,
              page: "1",
              pageSize: "100",
            }),
        ).expect(200);
        expect(first.body.items.map((row: any) => row.id)).toEqual(
          expected.map((row) => row.id),
        );
      }
  },
);
