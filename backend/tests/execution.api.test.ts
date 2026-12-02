/** Exercise actual session/CSRF HTTP boundary and PostgreSQL execution records. */
import { it, expect, vi } from "vitest";
import * as repository from "../src/features/execution/repository";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app";
import { config } from "../src/config";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { claim } from "../src/platform/jobs";
import { run } from "../src/features/execution/service";
/** Authenticate over HTTP and create a real runnable suite. */
async function fixture(email = "admin@eqip.example") {
  const app = createApp();
  const login = await request(app)
    .post("/api/v1/auth/login")
    .set("Origin", config.origins[0])
    .send({ email, password: config.DEV_PASSWORD });
  expect(login.status).toBe(200);
  const admin = await db.user.findUniqueOrThrow({
    where: { email: "admin@eqip.example" },
  });
  const application = await db.application.create({
    data: {
      name: "HTTP execution",
      code: randomUUID(),
      segmentId: insuranceId,
    },
  });
  const test = await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "HTTP contract",
      type: "ApiTest",
      testingType: "API",
      applicationId: application.id,
      ownerId: admin.id,
      createdById: admin.id,
      priority: "Medium",
      status: "Active",
      automationStatus: "Manual",
      framework: "Synthetic",
      coverageArea: "Contract",
      portfolio: "CTO",
      project: "Demo",
      tags: [],
      evidenceRequirements: ["Report"],
    },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "HTTP suite",
      type: "SmokeSuite",
      applicationId: application.id,
      ownerId: admin.id,
      executionFrequency: "OnDemand",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
      memberships: { create: { testId: test.id } },
    },
  });
  const call = (method: "get" | "post" | "patch", path: string) =>
    request(app)
      [method]("/api/v1" + path)
      .set("Cookie", login.headers["set-cookie"][0])
      .set("Origin", config.origins[0])
      .set("X-CSRF-Token", login.body.csrfToken);
  return {
    app,
    call,
    input: { suiteId: suite.id, applicationId: application.id },
    login,
  };
}
it("returns 202 persisted queue then actual detail/list/summary/results and evidence", async () => {
  const f = await fixture();
  const queued = await f
    .call("post", "/executions")
    .send({ ...f.input, scenario: "failed" });
  expect(queued.status).toBe(202);
  const id = queued.body.executionId;
  expect(
    (await db.job.findUniqueOrThrow({ where: { id: queued.body.jobId } }))
      .status,
  ).toBe("Queued");
  await run((await claim("http"))!);
  const d = (await f.call("get", `/executions/${id}`).expect(200)).body;
  expect(d.status).toBe("Failed");
  expect(d.buildHistory).toHaveLength(1);
  expect(
    (
      await f
        .call("get", `/executions?applicationId=${f.input.applicationId}`)
        .expect(200)
    ).body.total,
  ).toBe(1);
  expect(
    (
      await f
        .call("get", `/hth/summary?applicationId=${f.input.applicationId}`)
        .expect(200)
    ).body.failureRate,
  ).toBe(100);
  expect(
    (await f.call("get", `/evidence?executionId=${id}`).expect(200)).body.items,
  ).toHaveLength(1);
  const result = d.results[0];
  expect(
    (
      await f.call("patch", `/executions/${id}/results/${result.id}`).send({
        version: result.version,
        analysis: "In Progress",
        analysisNotes: "Checking",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await f.call("patch", `/executions/${id}/results/${result.id}`).send({
        version: result.version,
        analysis: "Root-caused",
        analysisNotes: "Stale",
      })
    ).status,
  ).toBe(409);
  const evidence = {
    executionId: id,
    resultId: result.id,
    version: d.version,
    kind: "Report",
    requirement: "Report",
    title: "Saved report",
    reference: "https://simulation.example/artifacts/http.pdf",
    mediaType: "application/pdf",
    checksum: "b".repeat(64),
    sizeBytes: 100,
  };
  expect((await f.call("post", "/evidence").send(evidence)).status).toBe(201);
  expect(await db.evidence.count({ where: { executionId: id } })).toBe(2);
  expect(
    (
      await f
        .call("post", `/executions/${id}/favorite`)
        .send({ favorite: true })
    ).status,
  ).toBe(200);
  expect(
    (await f.call("get", `/executions/${id}`).expect(200)).body.favorite,
  ).toBe(true);
  expect(
    (await f.call("get", `/suites/${f.input.suiteId}`).expect(200)).body
      .lastExecutionResult,
  ).toBe("Failed");
});
it("rejects unsafe inputs, missing parents and evidence before side effects", async () => {
  const f = await fixture();
  for (const body of [
    {},
    { ...f.input, scenario: "exec" },
    { ...f.input, description: "<script>" },
    { ...f.input, environmentId: randomUUID() },
    { ...f.input, pipelineReference: "https://evil.example/path" },
  ])
    expect((await f.call("post", "/executions").send(body)).status).toBe(422);
  expect((await f.call("get", "/executions?pageSize=101")).status).toBe(422);
  expect((await f.call("get", `/executions/${randomUUID()}`)).status).toBe(404);
  const q = await f.call("post", "/executions").send(f.input);
  expect(q.status).toBe(202);
  const id = q.body.executionId;
  expect(
    (await f.call("post", `/executions/${id}/rerun`).send({ version: 1 }))
      .status,
  ).toBe(409);
  for (const reference of [
    "javascript:alert(1)",
    "https://simulation.example/../secret",
    "https://simulation.example/%2e%2e/secret",
    "https://127.0.0.1/private",
    "https://user:pass@simulation.example/report",
    "https://simulation.example/report?token=secret",
  ]) {
    expect(
      (
        await f.call("post", "/evidence").send({
          executionId: id,
          version: 1,
          kind: "Logs",
          title: "Bad",
          reference,
          mediaType: "text/plain",
          checksum: "a".repeat(64),
          sizeBytes: 1,
        })
      ).status,
    ).toBe(422);
  }
  expect(await db.evidence.count({ where: { executionId: id } })).toBe(0);
  await run((await claim("http"))!);
});
it("separates View/Execute/Edit and rejects missing CSRF", async () => {
  const admin = await fixture();
  const reader = await fixture("reader@eqip.example");
  expect((await request(admin.app).get("/api/v1/executions")).status).toBe(401);
  expect(
    (await reader.call("post", "/executions").send(admin.input)).status,
  ).toBe(403);
  expect(
    (
      await request(admin.app)
        .post("/api/v1/executions")
        .set("Origin", config.origins[0])
        .set("Cookie", admin.login.headers["set-cookie"][0])
        .send(admin.input)
    ).status,
  ).toBe(403);
  const q = await admin.call("post", "/executions").send(admin.input);
  expect(q.status).toBe(202);
  await run((await claim("http"))!);
  const d = (
    await admin.call("get", `/executions/${q.body.executionId}`).expect(200)
  ).body;
  expect((await reader.call("get", `/executions/${d.id}`)).status).toBe(200);
  expect(
    (
      await reader.call("post", "/evidence").send({
        executionId: d.id,
        version: d.version,
        kind: "Logs",
        title: "Report",
        reference: "https://simulation.example/reader.log",
        mediaType: "text/plain",
        checksum: "a".repeat(64),
        sizeBytes: 1,
      })
    ).status,
  ).toBe(403);
});
it("hides genuinely persisted other-segment detail/evidence/summary from reader", async () => {
  const f = await fixture();
  const other = await db.segment.create({ data: { name: randomUUID() } });
  await db.application.update({
    where: { id: f.input.applicationId },
    data: { segmentId: other.id },
  });
  const q = await f.call("post", "/executions").send(f.input);
  expect(q.status).toBe(202);
  await run((await claim("http"))!);
  const reader = await fixture("reader@eqip.example");
  const id = q.body.executionId;
  expect((await reader.call("get", `/executions/${id}`)).status).toBe(404);
  expect((await reader.call("get", `/evidence?executionId=${id}`)).status).toBe(
    404,
  );
  expect(
    (await reader.call("get", `/executions?segmentId=${other.id}`).expect(200))
      .body.total,
  ).toBe(0);
  expect(
    (await reader.call("get", `/hth/summary?segmentId=${other.id}`).expect(200))
      .body.total,
  ).toBe(0);
  expect(
    (await reader.call("post", `/executions/${id}/rerun`).send({ version: 3 }))
      .status,
  ).toBe(404);
});

it("accepts every inventory filter, rejects unknown filters and returns typed trend/results", async () => {
  const f = await fixture();
  const q = await f.call("post", "/executions").send({
    ...f.input,
    businessUnit: "Synthetic",
    vp: "VP",
    squad: "Squad",
    buildNumber: "scope-42",
  });
  expect(q.status).toBe(202);
  await run((await claim("filters"))!);
  const query = new URLSearchParams({
    ...f.input,
    segmentId: insuranceId,
    q: "scope-42",
    businessUnit: "Synthetic",
    vp: "VP",
    squad: "Squad",
    status: "Passed",
    startDate: "2020-01-01T00:00:00Z",
    endDate: "2099-01-01T00:00:00Z",
    page: "1",
    pageSize: "1",
    sort: "buildNumber",
    direction: "asc",
  });
  const list = await f.call("get", `/executions?${query}`);
  expect(list.status).toBe(200);
  expect(list.body.total).toBe(1);
  expect(list.body.items[0].results[0].applicationId).toBe(
    f.input.applicationId,
  );
  const summary = await f.call("get", `/hth/summary?${query}`);
  expect(summary.status).toBe(200);
  expect(summary.body.daily).toHaveLength(7);
  expect(summary.body.trends.total.series).toHaveLength(7);
  expect((await f.call("get", "/hth/summary?unknown=1")).status).toBe(422);
  expect((await f.call("get", "/evidence")).status).toBe(422);
});

it("HTTP execution reservation input rejects missing environment and runner rejects degraded queued resource", async () => {
  const f = await fixture();
  expect(
    (
      await f
        .call("post", "/executions")
        .send({ ...f.input, reservationId: randomUUID() })
    ).status,
  ).toBe(422);
  expect(
    (
      await f
        .call("post", "/executions")
        .send({ ...f.input, reservationId: "bad" })
    ).status,
  ).toBe(422);
  const admin = await db.user.findUniqueOrThrow({
    where: { email: "admin@eqip.example" },
  });
  const env = await db.environment.create({
    data: {
      code: randomUUID(),
      name: "HTTP runner QA",
      type: "QA",
      segmentId: insuranceId,
      ownerId: admin.id,
      availabilityStatus: "Available",
      healthStatus: "Healthy",
      activeUsers: 0,
      capacity: 5,
      lastRefreshDate: new Date(Date.now() - 1000),
      dataRefreshStatus: "Current",
      applications: { create: { applicationId: f.input.applicationId } },
    },
  });
  await db.dataSet.create({
    data: {
      code: randomUUID(),
      name: "Simulated reference",
      applicationId: f.input.applicationId,
      segmentId: insuranceId,
      environmentId: env.id,
      ownerId: admin.id,
      dataType: "Reference",
      sourceSystem: "Synthetic",
      sensitivity: "Internal",
      synthetic: true,
      refreshDate: new Date(Date.now() - 1000),
      expirationDate: new Date(Date.now() + 86400000),
      provisioningStatus: "Available",
      recordCount: 10,
      outcomeDigest: "SIMULATED metadata",
    },
  });
  const queued = await f
    .call("post", "/executions")
    .send({ ...f.input, environmentId: env.id });
  expect(queued.status).toBe(202);
  await db.environment.update({
    where: { id: env.id },
    data: { healthStatus: "Degraded" },
  });
  await run((await claim("http-degraded"))!);
  const detail = await f.call("get", `/executions/${queued.body.executionId}`);
  expect(detail.status).toBe(200);
  expect(detail.body.job.status).toBe("Failed");
  expect(detail.body.results[0].status).toBe("NOT_EXECUTED");
  expect(detail.body.evidence).toEqual([]);
});

it("reruns a terminal execution over HTTP with a fresh job/results and rejects stale or invalid bodies atomically", async () => {
  const f = await fixture();
  const original = await f
    .call("post", "/executions")
    .send({ ...f.input, scenario: "failed" })
    .expect(202);
  const firstJob = await claim("http-rerun-parent");
  expect(firstJob?.id).toBe(original.body.jobId);
  await run(firstJob!);
  const parentPath = `/executions/${original.body.executionId}`;
  const parent = (await f.call("get", parentPath).expect(200)).body;
  expect(parent.status).toBe("Failed");
  expect(parent.job.status).toBe("Completed");
  expect(parent.results).toHaveLength(1);
  expect(parent.results[0].status).toBe("FAILED");

  const rerun = await f
    .call("post", `${parentPath}/rerun`)
    .send({ version: parent.version, scenario: "passed" })
    .expect(202);
  expect(rerun.body).toEqual({
    executionId: expect.any(String),
    jobId: expect.any(String),
    status: "Queued",
    simulated: true,
  });
  expect(rerun.body.executionId).not.toBe(parent.id);
  expect(rerun.body.jobId).not.toBe(parent.job.id);
  const childPath = `/executions/${rerun.body.executionId}`;
  const queued = (await f.call("get", childPath).expect(200)).body;
  expect(queued.rerunOfId).toBe(parent.id);
  expect(queued.status).toBe("Queued");
  expect(queued.scenario).toBe("passed");
  expect(queued.job.id).toBe(rerun.body.jobId);
  expect(queued.job.status).toBe("Queued");
  expect(queued.results).toHaveLength(1);
  expect(queued.results[0].id).not.toBe(parent.results[0].id);
  expect(queued.results[0].testId).toBe(parent.results[0].testId);
  expect(queued.results[0].status).toBe("NOT_EXECUTED");
  const advanced = (await f.call("get", parentPath).expect(200)).body;
  expect(advanced.version).toBe(parent.version + 1);
  expect(advanced.status).toBe("Failed");
  expect(advanced.results).toEqual(parent.results);

  const stale = await f
    .call("post", `${parentPath}/rerun`)
    .send({ version: parent.version })
    .expect(409);
  expect(stale.body).toEqual({
    error: {
      code: "VERSION_CONFLICT",
      message: "Execution changed. Reload first.",
      requestId: expect.any(String),
    },
  });
  for (const [body, fields] of [
    [{}, { version: ["Required"] }],
    [{ version: "3" }, { version: ["Expected number, received string"] }],
    [{ version: advanced.version, unexpected: true }, {}],
  ]) {
    const invalid = await f
      .call("post", `${parentPath}/rerun`)
      .send(body)
      .expect(422);
    expect(invalid.body).toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the submitted fields.",
        fields,
        requestId: expect.any(String),
      },
    });
  }
  const malformed = await f
    .call("post", `${parentPath}/rerun`)
    .set("Content-Type", "application/json")
    .send('{"version":')
    .expect(422);
  expect(malformed.body).toEqual({
    error: {
      code: "INVALID_JSON",
      message: "Submit a valid JSON body.",
      requestId: expect.any(String),
    },
  });
  expect((await f.call("get", parentPath).expect(200)).body.version).toBe(
    advanced.version,
  );
  expect(
    (
      await f
        .call("get", `/executions?applicationId=${f.input.applicationId}`)
        .expect(200)
    ).body.items
      .map((item: { id: string }) => item.id)
      .sort(),
  ).toEqual([parent.id, queued.id].sort());
  expect(
    await db.job.count({
      where: { execution: { applicationId: f.input.applicationId } },
    }),
  ).toBe(2);

  const childJob = await claim("http-rerun-child");
  expect(childJob?.id).toBe(rerun.body.jobId);
  await run(childJob!);
  const finished = (await f.call("get", childPath).expect(200)).body;
  expect(finished.rerunOfId).toBe(parent.id);
  expect(finished.status).toBe("Passed");
  expect(finished.job.id).toBe(rerun.body.jobId);
  expect(finished.job.status).toBe("Completed");
  expect(finished.results).toHaveLength(1);
  expect(finished.results[0].id).toBe(queued.results[0].id);
  expect(finished.results[0].status).toBe("PASSED");
  const unchanged = (await f.call("get", parentPath).expect(200)).body;
  expect(unchanged.version).toBe(advanced.version);
  expect(unchanged.status).toBe("Failed");
  expect(unchanged.results).toEqual(parent.results);
});

// Coordinate real PostgreSQL snapshots, not mocked database results.
it("attaches at completed version 3 during same-session favorite traffic", async () => {
  const f = await fixture();
  const queued = await f.call("post", "/executions").send(f.input).expect(202);
  await run((await claim("http-attach-race"))!);
  const d = (await f.call("get", `/executions/${queued.body.executionId}`).expect(200)).body;
  expect(d.version).toBe(3);
  expect(d.job.status).toBe("Completed");
  let read!: () => void;
  let resume!: () => void;
  const ready = new Promise<void>(resolve => { read = resolve; });
  const proceed = new Promise<void>(resolve => { resume = resolve; });
  const original = repository.findExecution;
  let first = true;
  const spy = vi.spyOn(repository, "findExecution").mockImplementation(async (...args) => {
    const row = await original(...args);
    if (first) { first = false; read(); await proceed; }
    return row;
  });
  try {
    const pending = f.call("post", "/evidence").send({
      executionId: d.id, resultId: d.results[0].id, version: d.version,
      kind: "Report", requirement: "Report", title: "Concurrent report",
      reference: "https://simulation.example/artifacts/concurrent.pdf",
      mediaType: "application/pdf", checksum: "c".repeat(64), sizeBytes: 100,
    }).then(response => response);
    await ready;
    const favorite = await f.call("post", `/executions/${d.id}/favorite`).send({ favorite: true });
    resume();
    expect(favorite.status).toBe(200);
    const attached = await pending;
    expect(attached.status).toBe(201);
    const after = (await f.call("get", `/executions/${d.id}`).expect(200)).body;
    expect(after.version).toBe(4);
    expect(after.favorite).toBe(true);
    expect(after.evidence).toHaveLength(2);
    const repeat = {
      executionId: d.id, resultId: d.results[0].id, version: d.version,
      kind: "Report", requirement: "Report", title: "Concurrent report",
      reference: "https://simulation.example/artifacts/concurrent.pdf",
      mediaType: "application/pdf", checksum: "c".repeat(64), sizeBytes: 100,
    };
    const stale = await f.call("post", "/evidence").send(repeat).expect(409);
    expect(stale.body.error.code).toBe("VERSION_CONFLICT");
    const duplicate = await f.call("post", "/evidence").send({...repeat, version: after.version}).expect(409);
    expect(duplicate.body.error.code).toBe("CONFLICT");
    expect((await f.call("get", `/executions/${d.id}`).expect(200)).body.version).toBe(4);
    expect(await db.evidence.count({where: {executionId: d.id}})).toBe(2);

    expect(await db.auditEvent.count({where: {entityId: attached.body.id, action: "EvidenceAttached"}})).toBe(1);
  } finally { resume(); spy.mockRestore(); }
});
