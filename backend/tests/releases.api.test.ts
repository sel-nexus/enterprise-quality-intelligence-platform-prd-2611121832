/** Verify real authenticated HTTP persistence, failures and scope. */
import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/releases/service";
import { createApp } from "../src/app";
/** Create independent HTTP fixture. */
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
      name: "Release fixture",
      segmentId: insuranceId,
    },
  });
  const input = {
    code: randomUUID(),
    name: "Measured release",
    applicationId: app.id,
    segmentId: insuranceId,
    ownerId: actor.userId,
    qeOwnerId: actor.userId,
    releaseDate: "2030-01-01T00:00:00Z",
    suiteIds: [],
  };
  const row = await service.create(actor, input, randomUUID());
  return { auth, actor, app, input, row };
}
/** Send authenticated requests with existing CSRF/origin proof. */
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
it("serves list detail patch evaluate and gate inventory with persisted reread", async () => {
  const f = await fixture();
  expect(
    (await call(f, "get", `/releases?applicationId=${f.app.id}`).expect(200))
      .body.total,
  ).toBe(1);
  expect(
    (await call(f, "get", `/releases/${f.row.id}`).expect(200)).body.gates,
  ).toHaveLength(16);
  expect(
    (
      await call(f, "patch", `/releases/${f.row.id}`).send({
        version: 1,
        name: "HTTP edit",
      })
    ).status,
  ).toBe(200);
  const evaluated = await call(
    f,
    "post",
    `/releases/${f.row.id}/evaluate`,
  ).send({ version: 2 });
  expect(evaluated.status).toBe(200);
  expect(evaluated.body.recommendation).toBe("Blocked");
  expect(
    (
      await call(f, "get", `/gates?releaseId=${f.row.id}&pageSize=100`).expect(
        200,
      )
    ).body.total,
  ).toBe(16);
  expect(
    (
      await call(f, "patch", `/gates/${f.row.gates[0].id}`).send({
        version: 1,
        weight: 3,
      })
    ).status,
  ).toBe(200);
  expect(
    (await db.release.findUniqueOrThrow({ where: { id: f.row.id } })).name,
  ).toBe("HTTP edit");
  expect(await db.evaluation.count({ where: { releaseId: f.row.id } })).toBe(1);
});
it("creates full release and rejects duplicate gates and stale versions", async () => {
  const f = await fixture();
  const created = await call(f, "post", "/releases").send({
    ...f.input,
    code: randomUUID(),
  });
  expect(created.status).toBe(201);
  expect(
    (await call(f, "post", "/gates").send(service.baseline(created.body.id)[0]))
      .status,
  ).toBe(409);
  expect(
    (
      await call(f, "post", `/releases/${f.row.id}/evaluate`).send({
        version: 99,
      })
    ).status,
  ).toBe(409);
});
it("retains complete historical DTOs and ordered results after gate edits and reevaluation", async () => {
  const f = await fixture();
  const first = await call(f, "post", `/releases/${f.row.id}/evaluate`)
    .send({ version: f.row.version })
    .expect(200);
  const before = (await call(f, "get", `/releases/${f.row.id}`).expect(200))
    .body;
  const captured = before.evaluations[0];
  expect(captured).toEqual(first.body.evaluations[0]);
  const ids = captured.results.map((result: { id: string }) => result.id);
  expect(ids).toEqual([...ids].sort());
  expect(new Set(ids).size).toBe(16);
  const gate = before.gates.find(
    (gate: { rule: string }) => gate.rule === "evidence",
  );
  const oldResult = captured.results.find(
    (result: { gateId: string }) => result.gateId === gate.id,
  );
  const stored = await db.evaluation.findUniqueOrThrow({
    where: { id: captured.id },
    include: { results: { orderBy: { id: "asc" } } },
  });
  const changedFields = {
    weight: 7,
    passThreshold: 95,
    warningThreshold: 70,
    mandatory: false,
    applicable: false,
    waiverEligible: true,
    component: "Technical",
    provenance: "Historical isolation regression",
  };
  await call(f, "patch", `/gates/${gate.id}`)
    .send({ version: gate.version, ...changedFields })
    .expect(200);
  const configured = (await call(f, "get", `/releases/${f.row.id}`).expect(200))
    .body;
  expect(configured.version).toBe(before.version + 1);
  expect(configured.overallReadinessScore).toBeNull();
  expect(configured.qualityGateStatus).toBe("Unavailable");
  expect(configured.evaluations).toEqual(before.evaluations);
  expect(
    configured.gates.find((current: { id: string }) => current.id === gate.id),
  ).toMatchObject({
    ...changedFields,
    version: gate.version + 1,
    configHistory: [
      expect.objectContaining({ version: 2 }),
      expect.objectContaining({ version: 1 }),
    ],
  });
  const second = await call(f, "post", `/releases/${f.row.id}/evaluate`)
    .send({ version: configured.version })
    .expect(200);
  const persisted = (await call(f, "get", `/releases/${f.row.id}`).expect(200))
    .body;
  expect(persisted.evaluations).toEqual(second.body.evaluations);
  expect(persisted.evaluations).toHaveLength(2);
  expect(
    persisted.evaluations.find(
      (evaluation: { id: string }) => evaluation.id === captured.id,
    ),
  ).toEqual(captured);
  const current = persisted.evaluations.find(
    (evaluation: { id: string }) => evaluation.id !== captured.id,
  );
  expect(
    current.results.find(
      (result: { gateId: string }) => result.gateId === gate.id,
    ),
  ).toMatchObject({
    gateVersion: gate.version + 1,
    status: "Not Applicable",
    definition: { ...changedFields, version: gate.version + 1 },
  });
  expect(oldResult.definition).toEqual(gate);
  expect(
    await db.evaluation.findUniqueOrThrow({
      where: { id: captured.id },
      include: { results: { orderBy: { id: "asc" } } },
    }),
  ).toEqual(stored);
  const inventory = (
    await call(f, "get", `/releases?applicationId=${f.app.id}`).expect(200)
  ).body;
  expect(inventory.items[0].evaluations).toEqual(persisted.evaluations);
  await expect(
    db.gateResult.update({
      where: { id: oldResult.id },
      data: { reason: "rewrite" },
    }),
  ).rejects.toThrow();
});
it("creates a missing gate with a full 201 DTO and durable configuration/audit", async () => {
  const f = await fixture();
  // Independent release missing one fixed gate; do not delete immutable history.
  const { suiteIds, releaseDate, ...fields } = f.input;
  const release = await db.release.create({
    data: { ...fields, code: randomUUID(), releaseDate: new Date(releaseDate) },
  });
  const [missing, ...remaining] = service.baseline(release.id);
  for (const gate of remaining) await db.gateDefinition.create({ data: gate });
  expect(
    await db.gateDefinition.count({ where: { releaseId: release.id } }),
  ).toBe(15);
  const input = {
    ...missing,
    weight: 7,
    passThreshold: 95,
    warningThreshold: 70,
    mandatory: false,
    applicable: true,
    waiverEligible: true,
    provenance: "Explicit HTTP gate configuration",
  };
  const created = await call(f, "post", "/gates").send(input);
  expect(created.status).toBe(201);
  const requestId = created.headers["x-request-id"];
  expect(requestId).toEqual(expect.any(String));
  expect(created.body).toEqual({
    ...input,
    id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    version: 1,
    createdAt: expect.any(String),
    updatedAt: expect.any(String),
  });
  expect(Number.isFinite(Date.parse(created.body.createdAt))).toBe(true);
  expect(Number.isFinite(Date.parse(created.body.updatedAt))).toBe(true);
  const persisted = await db.gateDefinition.findUniqueOrThrow({
    where: { id: created.body.id },
    include: { configHistory: true },
  });
  const { configHistory, ...definition } = persisted;
  expect(JSON.parse(JSON.stringify(definition))).toEqual(created.body);
  expect(configHistory).toHaveLength(1);
  expect(configHistory[0]).toMatchObject({
    gateId: created.body.id,
    version: 1,
    snapshot: {
      id: created.body.id,
      release_id: release.id,
      name: input.name,
      rule: input.rule,
      component: input.component,
      weight: input.weight,
      pass_threshold: input.passThreshold,
      warning_threshold: input.warningThreshold,
      mandatory: input.mandatory,
      applicable: input.applicable,
      waiver_eligible: input.waiverEligible,
      provenance: input.provenance,
      version: 1,
    },
  });
  expect(
    await db.auditEvent.findMany({
      where: { entityId: created.body.id, requestId },
    }),
  ).toEqual([
    expect.objectContaining({
      action: "GateCreated",
      actorId: f.actor.userId,
      entityId: created.body.id,
      requestId,
    }),
  ]);
  const reread = await call(
    f,
    "get",
    `/gates?releaseId=${release.id}&pageSize=100`,
  );
  expect(reread.status).toBe(200);
  expect(reread.body.total).toBe(16);
  expect(
    reread.body.items.find(
      (gate: { id: string }) => gate.id === created.body.id,
    ),
  ).toMatchObject({
    ...created.body,
    configHistory: [expect.objectContaining({ version: 1 })],
  });
  const audits = await db.auditEvent.count({
    where: { entityId: created.body.id },
  });
  expect((await call(f, "post", "/gates").send(input)).status).toBe(409);
  f.auth = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect((await call(f, "post", "/gates").send(input)).status).toBe(403);
  expect(
    await db.gateDefinition.count({ where: { releaseId: release.id } }),
  ).toBe(16);
  expect(
    await db.gateConfigHistory.count({ where: { gateId: created.body.id } }),
  ).toBe(1);
  expect(
    await db.auditEvent.count({ where: { entityId: created.body.id } }),
  ).toBe(audits);
});
it("rejects unauthenticated invalid missing and csrf requests", async () => {
  const f = await fixture();
  expect((await request(createApp()).get("/api/v1/releases")).status).toBe(401);
  expect((await call(f, "get", "/releases?sort=expression")).status).toBe(422);
  expect((await call(f, "get", `/releases/${randomUUID()}`)).status).toBe(404);
  expect(
    (
      await call(f, "post", "/releases").send({
        ...f.input,
        overallReadinessScore: 100,
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await request(createApp())
        .post(`/api/v1/releases/${f.row.id}/evaluate`)
        .set("Cookie", `eqip_session=${f.auth.token}`)
        .set("Origin", config.origins[0])
        .send({ version: 1 })
    ).status,
  ).toBe(403);
});
it("denies reader evaluate and configure independently", async () => {
  const f = await fixture();
  f.auth = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect((await call(f, "get", `/releases/${f.row.id}`)).status).toBe(200);
  expect(
    (
      await call(f, "post", `/releases/${f.row.id}/evaluate`).send({
        version: 1,
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call(f, "patch", `/gates/${f.row.gates[0].id}`).send({
        version: 1,
        weight: 2,
      })
    ).status,
  ).toBe(403);
});

it("exposes immutable config history and rejects evaluation using pre-edit release version", async () => {
  const f = await fixture();
  const changed = await call(f, "patch", `/gates/${f.row.gates[0].id}`).send({
    version: 1,
    weight: 2,
  });
  expect(changed.status).toBe(200);
  const current = await call(f, "get", `/releases/${f.row.id}`);
  expect(current.status).toBe(200);
  expect(current.body.version).toBe(f.row.version + 1);
  expect(current.body.overallReadinessScore).toBeNull();
  expect(
    current.body.gates.find((x: { id: string }) => x.id === f.row.gates[0].id)
      .configHistory,
  ).toHaveLength(2);
  expect(
    (
      await call(f, "post", `/releases/${f.row.id}/evaluate`).send({
        version: f.row.version,
      })
    ).status,
  ).toBe(409);
  const evaluated = await call(
    f,
    "post",
    `/releases/${f.row.id}/evaluate`,
  ).send({ version: current.body.version });
  expect(evaluated.status).toBe(200);
  expect(
    evaluated.body.evaluations[0].results.every(
      (x: { releaseId: string }) => x.releaseId === f.row.id,
    ),
  ).toBe(true);
});

it("filters configured gates before count and paging with strict query allowlist", async () => {
  const f = await fixture();
  const gate = f.row.gates.find((x) => x.rule === "planning")!;
  expect(
    (
      await call(f, "patch", `/gates/${gate.id}`).send({
        version: gate.version,
        mandatory: false,
        applicable: false,
        waiverEligible: true,
        weight: 7,
      })
    ).status,
  ).toBe(200);
  const query = `releaseId=${f.row.id}&applicationId=${f.app.id}&segmentId=${insuranceId}&q=planning&name=${encodeURIComponent(gate.name)}&rule=planning&component=Business&mandatory=false&applicable=false&waiverEligible=true&sort=weight&direction=desc&pageSize=1`;
  const found = await call(f, "get", `/gates?${query}`);
  expect(found.status).toBe(200);
  expect(found.body.total).toBe(1);
  expect(found.body.items.map((x: { id: string }) => x.id)).toEqual([gate.id]);
  expect(found.body.items[0].configHistory).toHaveLength(2);
  const page = await call(f, "get", `/gates?${query}&page=2`);
  expect(page.status).toBe(200);
  expect(page.body.total).toBe(1);
  expect(page.body.items).toEqual([]);
  expect(
    (
      await call(
        f,
        "get",
        `/gates?${query.replace("mandatory=false", "mandatory=true")}`,
      ).expect(200)
    ).body.total,
  ).toBe(0);
  expect(
    (
      await call(
        f,
        "get",
        `/gates?${query.replace(f.app.id, randomUUID())}`,
      ).expect(200)
    ).body.total,
  ).toBe(0);
  for (const invalid of [
    "status=Pass",
    "recommendation=Ready",
    "mandatory=1",
    "applicable=yes",
    "waiverEligible=0",
    "sort=releaseDate",
    "component=Unknown",
    "rule=expression",
    "unknown=x",
  ])
    expect((await call(f, "get", `/gates?${invalid}`)).status).toBe(422);
  expect((await call(f, "get", "/releases?mandatory=true")).status).toBe(422);
});
it("sorts release inventory deterministically before pagination", async () => {
  const f = await fixture();
  await service.create(
    f.actor,
    {
      ...f.input,
      code: randomUUID(),
      name: "A first",
      releaseDate: "2029-01-01T00:00:00Z",
    },
    randomUUID(),
  );
  const response = await call(
    f,
    "get",
    `/releases?applicationId=${f.app.id}&sort=releaseDate&direction=asc&pageSize=1`,
  );
  expect(response.status).toBe(200);
  expect(response.body.total).toBe(2);
  expect(response.body.items[0].name).toBe("A first");
});
