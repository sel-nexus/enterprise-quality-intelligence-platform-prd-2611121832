/** Verify named governance HTTP workflows against real PostgreSQL. */
import { it, expect } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { db } from "../src/db/client";
import { login } from "../src/features/identity/service";
/** Authenticate actual synthetic humans with separate cookies. */
async function fixture() {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const reviewer = await login(
    { email: "reviewer@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return { auth, reviewer };
}
/** Send actual session, origin and csrf to the in-process API. */
function call(
  auth: Awaited<ReturnType<typeof login>>,
  method: "get" | "post" | "patch" | "delete",
  path: string,
) {
  return request(createApp())
    [method]("/api/v1" + path)
    .set("Cookie", "eqip_session=" + auth.token)
    .set("Origin", config.origins[0])
    .set("X-CSRF-Token", auth.dto.csrfToken);
}
it.each(["approvals", "risk-acceptances", "policy-exceptions"] as const)(
  "creates lists details edits and decides %s with durable reread",
  async (kind) => {
    const f = await fixture();
    const extra =
      kind === "risk-acceptances"
        ? { riskRating: "High", mitigation: "Review mitigation" }
        : kind === "policy-exceptions"
          ? { policy: "Test policy", compensatingControls: "Review controls" }
          : {};
    const created = await call(f.auth, "post", "/" + kind).send({
      code: randomUUID(),
      name: "HTTP human review",
      segmentId: insuranceId,
      reviewerId: f.reviewer.dto.user.id,
      justification: "Explicit scope justification",
      expiresAt: "2035-01-01T00:00:00Z",
      ...extra,
    });
    expect(created.status).toBe(201);
    const id = created.body.id;
    expect(
      (await call(f.auth, "get", "/" + kind + "/" + id)).body.history,
    ).toHaveLength(1);
    expect(
      (await call(f.auth, "get", "/" + kind + "?q=HTTP")).body.total,
    ).toBeGreaterThan(0);
    expect(
      (
        await call(f.auth, "patch", "/" + kind + "/" + id).send({
          version: 1,
          name: "Edited HTTP",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          f.reviewer,
          "post",
          "/" + kind + "/" + id + "/decision",
        ).send({
          version: 2,
          decision: "Rejected",
          reason: "Evidence insufficient",
        })
      ).status,
    ).toBe(200);
    const reread = await call(f.auth, "get", "/" + kind + "/" + id);
    expect(reread.body.status).toBe("Rejected");
    expect(reread.body.history).toHaveLength(3);
    expect(
      (
        await call(
          f.reviewer,
          "post",
          "/" + kind + "/" + id + "/decision",
        ).send({ version: 2, decision: "Approved", reason: "stale" })
      ).status,
    ).toBe(409);
  },
);
it("creates and patches full procedure policy and summarizes authorized scope", async () => {
  const f = await fixture();
  await db.application.create({
    data: {
      code: randomUUID(),
      name: "Procedure cohort",
      segmentId: insuranceId,
    },
  });
  const created = await call(f.auth, "post", "/procedures").send({
    code: randomUUID(),
    name: "HTTP procedure",
    description: "Full policy",
    segmentId: insuranceId,
    ownerId: f.auth.dto.user.id,
    complianceRule: "Evidence",
    requiredEvidence: ["Proof"],
  });
  expect(created.status).toBe(201);
  expect(
    (
      await call(f.auth, "patch", "/procedures/" + created.body.id).send({
        version: 1,
        description: "Updated policy",
      })
    ).status,
  ).toBe(200);
  expect(
    (await db.procedure.findUniqueOrThrow({ where: { id: created.body.id } }))
      .description,
  ).toBe("Updated policy");
  const summary = await call(
    f.auth,
    "get",
    "/governance/summary?procedureId=" + created.body.id,
  );
  expect(summary.status).toBe(200);
  expect(summary.body.procedureAdherence.value).toBe(0);
});
it("rejects unauthenticated, invalid, missing, absent csrf and reader mutation", async () => {
  const f = await fixture();
  expect((await request(createApp()).get("/api/v1/procedures")).status).toBe(
    401,
  );
  expect((await call(f.auth, "post", "/approvals").send({})).status).toBe(422);
  expect((await call(f.auth, "get", "/approvals/" + randomUUID())).status).toBe(
    404,
  );
  expect((await call(f.auth, "get", "/approvals?unrecognized=1")).status).toBe(
    422,
  );
  expect(
    (
      await request(createApp())
        .post("/api/v1/approvals")
        .set("Cookie", "eqip_session=" + f.auth.token)
        .set("Origin", config.origins[0])
        .send({})
    ).status,
  ).toBe(403);
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect(
    (
      await call(reader, "post", "/approvals").send({
        code: randomUUID(),
        name: "Denied",
        segmentId: insuranceId,
        reviewerId: f.reviewer.dto.user.id,
        justification: "Denied request",
        expiresAt: "2035-01-01T00:00:00Z",
      })
    ).status,
  ).toBe(403);
});

it("completes waiver HTTP workflow and rejects stale gate and self review", async () => {
  const f = await fixture();
  const app = await db.application.create({
    data: { code: randomUUID(), name: "Waiver HTTP", segmentId: insuranceId },
  });
  const rel = await call(f.auth, "post", "/releases").send({
    code: randomUUID(),
    name: "Waiver release",
    segmentId: insuranceId,
    applicationId: app.id,
    ownerId: f.auth.dto.user.id,
    qeOwnerId: f.auth.dto.user.id,
    releaseDate: "2035-01-01T00:00:00Z",
  });
  expect(rel.status).toBe(201);
  const gate = rel.body.gates.find(
    (x: { rule: string }) => x.rule === "planning",
  );
  expect(
    (
      await call(f.auth, "patch", "/gates/" + gate.id).send({
        version: 1,
        waiverEligible: true,
      })
    ).status,
  ).toBe(200);
  const body = {
    code: randomUUID(),
    name: "HTTP waiver",
    segmentId: insuranceId,
    applicationId: app.id,
    releaseId: rel.body.id,
    reviewerId: f.reviewer.dto.user.id,
    justification: "Controls",
    expiresAt: "2035-01-01T00:00:00Z",
    gateId: gate.id,
    gateVersion: 2,
  };
  expect(
    (await call(f.auth, "post", "/waivers").send({ ...body, gateVersion: 1 }))
      .status,
  ).toBe(422);
  const w = await call(f.auth, "post", "/waivers").send(body);
  expect(w.status).toBe(201);
  expect(
    (
      await call(f.auth, "post", "/waivers/" + w.body.id + "/decision").send({
        version: 1,
        decision: "Approved",
        reason: "Self",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await call(
        f.reviewer,
        "post",
        "/waivers/" + w.body.id + "/decision",
      ).send({
        version: 1,
        decision: "Approved",
        reason: "Authorized controls",
      })
    ).status,
  ).toBe(200);
  const detail = await call(f.auth, "get", "/waivers/" + w.body.id);
  expect(detail.body.history).toHaveLength(2);
  expect(detail.body.status).toBe("Approved");
  expect(
    (await call(f.auth, "get", "/waivers?applicationId=" + app.id)).body.total,
  ).toBe(1);
});
it("excludes foreign scopes from lists, detail and summary", async () => {
  const f = await fixture();
  const foreign = await call(f.auth, "post", "/procedures").send({
    code: randomUUID(),
    name: "Foreign persisted procedure",
    description: "Hidden scope",
    segmentId: "10000000-0000-4000-8000-000000000002",
    ownerId: f.auth.dto.user.id,
    complianceRule: "Evidence",
  });
  expect(foreign.status).toBe(201);
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect(
    (
      await call(
        reader,
        "get",
        "/procedures?segmentId=10000000-0000-4000-8000-000000000002",
      )
    ).body.total,
  ).toBe(0);
  const summary = await call(
    reader,
    "get",
    "/governance/summary?procedureId=" + foreign.body.id,
  );
  expect(summary.status).toBe(200);
  expect(
    summary.body.records.every((x: { count: number }) => x.count === 0),
  ).toBe(true);
  expect(
    (await call(reader, "get", "/procedures/" + foreign.body.id)).status,
  ).toBe(404);
});

it("attaches actual evidence through HTTP and rejects cross-application associations", async () => {
  const f = await fixture();
  const app = await db.application.create({
    data: { code: randomUUID(), name: "HTTP evidence", segmentId: insuranceId },
  });
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Suite",
      type: "RegressionSuite",
      applicationId: app.id,
      ownerId: f.auth.dto.user.id,
      executionFrequency: "Manual",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  const execution = await db.execution.create({
    data: {
      suiteId: suite.id,
      applicationId: app.id,
      segmentId: insuranceId,
      actorId: f.auth.dto.user.id,
      triggerType: "Manual",
      browser: "None",
      testingType: "Regression",
      businessUnit: "Insurance",
      vp: "Test",
      squad: "Test",
      buildNumber: "1",
      commitId: "test",
      description: "Synthetic",
      scenario: "passed",
    },
  });
  const e = await db.evidence.create({
    data: {
      executionId: execution.id,
      actorId: f.auth.dto.user.id,
      kind: "Report",
      requirement: "Proof",
      reference: "https://simulation.example/" + randomUUID(),
      title: "Proof",
      mediaType: "application/pdf",
      checksum: "a".repeat(64),
      sizeBytes: 1,
    },
  });
  const body = {
    code: randomUUID(),
    name: "Evidence review",
    segmentId: insuranceId,
    applicationId: app.id,
    reviewerId: f.reviewer.dto.user.id,
    justification: "Review proof",
    expiresAt: "2035-01-01T00:00:00Z",
  };
  const a = await call(f.auth, "post", "/approvals").send(body);
  expect(a.status).toBe(201);
  expect(
    (
      await call(f.auth, "post", "/approvals/" + a.body.id + "/evidence").send({
        version: 1,
        evidenceId: e.id,
        reason: "Attach validated proof",
      })
    ).status,
  ).toBe(200);
  const reread = await call(f.auth, "get", "/approvals/" + a.body.id);
  expect(reread.body.evidence[0].evidenceId).toBe(e.id);
  expect(reread.body.history).toHaveLength(2);
  expect(
    (
      await call(f.auth, "post", "/approvals/" + a.body.id + "/evidence").send({
        version: 2,
        evidenceId: e.id,
        reason: "Duplicate",
      })
    ).status,
  ).toBe(409);
  const other = await db.application.create({
    data: { code: randomUUID(), name: "Other", segmentId: insuranceId },
  });
  const b = await call(f.auth, "post", "/approvals").send({
    ...body,
    code: randomUUID(),
    applicationId: other.id,
  });
  expect(b.status).toBe(201);
  expect(
    (
      await call(f.auth, "post", "/approvals/" + b.body.id + "/evidence").send({
        version: 1,
        evidenceId: e.id,
        reason: "Cross scope",
      })
    ).status,
  ).toBe(422);
  expect(
    await db.governanceEvidence.count({ where: { approvalId: b.body.id } }),
  ).toBe(0);
});

it.each(["risk-acceptances", "policy-exceptions"] as const)(
  "exercises full %s HTTP approval and withdrawal negatives",
  async (kind) => {
    const f = await fixture();
    const extra =
      kind === "risk-acceptances"
        ? { riskRating: "High", mitigation: "Mitigation" }
        : { policy: "Policy", compensatingControls: "Controls" };
    const body = {
      code: randomUUID(),
      name: "HTTP matrix",
      segmentId: insuranceId,
      reviewerId: f.reviewer.dto.user.id,
      justification: "Controls justified",
      expiresAt: "2035-01-01T00:00:00Z",
      ...extra,
    };
    expect(
      (
        await call(f.auth, "post", "/" + kind).send({
          ...body,
          expiresAt: "2000-01-01T00:00:00Z",
        })
      ).status,
    ).toBe(422);
    const a = await call(f.auth, "post", "/" + kind).send(body);
    expect(a.status).toBe(201);
    expect((await call(f.auth, "post", "/" + kind).send(body)).status).toBe(
      409,
    );
    const path = "/" + kind + "/" + a.body.id;
    expect(
      (
        await call(f.auth, "post", path + "/decision").send({
          version: 1,
          decision: "Approved",
          reason: "Self",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(f.reviewer, "post", path + "/decision").send({
          version: 1,
          decision: "Approved",
          reason: " ",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(f.reviewer, "post", path + "/decision").send({
          version: 9,
          decision: "Approved",
          reason: "Stale",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(f.reviewer, "post", path + "/decision").send({
          version: 1,
          decision: "Approved",
          reason: "Controls reviewed",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(f.reviewer, "post", path + "/decision").send({
          version: 2,
          decision: "Rejected",
          reason: "Repeat",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(f.auth, "patch", path).send({
          version: 2,
          name: "After decision",
        })
      ).status,
    ).toBe(409);
    const reread = await call(f.auth, "get", path);
    expect(reread.body.status).toBe("Approved");
    expect(reread.body.history).toHaveLength(2);
    const b = await call(f.auth, "post", "/" + kind).send({
      ...body,
      code: randomUUID(),
    });
    expect(b.status).toBe(201);
    expect(
      (
        await call(f.reviewer, "delete", "/" + kind + "/" + b.body.id).send({
          version: 1,
          reason: "Not requester",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(f.auth, "delete", "/" + kind + "/" + b.body.id).send({
          version: 1,
          reason: "Withdraw",
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await call(
          f.reviewer,
          "post",
          "/" + kind + "/" + b.body.id + "/decision",
        ).send({ version: 2, decision: "Approved", reason: "Withdrawn" })
      ).status,
    ).toBe(409);
    expect(
      (await call(f.auth, "get", "/" + kind + "/" + b.body.id)).body.history,
    ).toHaveLength(2);
  },
);

it("returns only current scoped safe responsible-party choices and rejects directory leakage", async () => {
  const f = await fixture();
  const path = `/governance/reviewers?segmentId=${insuranceId}&permission=Waive&pageSize=100`;
  const choices = await call(f.auth, "get", path);
  expect(choices.status).toBe(200);
  expect(choices.body.items).toContainEqual({
    id: f.reviewer.dto.user.id,
    name: f.reviewer.dto.user.name,
  });
  expect(
    choices.body.items.some((x: { id: string }) => x.id === f.auth.dto.user.id),
  ).toBe(false);
  expect(
    choices.body.items.every(
      (x: object) => Object.keys(x).sort().join() === "id,name",
    ),
  ).toBe(true);
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  expect((await call(reader, "get", path)).status).toBe(403);
  expect((await call(f.auth, "get", path + "&unknown=1")).status).toBe(422);
  expect(
    (await call(f.auth, "get", path.replace("Waive", "Execute"))).status,
  ).toBe(422);
  expect(
    (await call(f.auth, "get", path.replace(insuranceId, randomUUID()))).status,
  ).toBe(422);
  await db.user.update({
    where: { id: f.reviewer.dto.user.id },
    data: { status: "Disabled" },
  });
  const inactive = await call(f.auth, "get", path);
  expect(inactive.status).toBe(200);
  expect(
    inactive.body.items.some(
      (x: { id: string }) => x.id === f.reviewer.dto.user.id,
    ),
  ).toBe(false);
  await db.user.update({
    where: { id: f.reviewer.dto.user.id },
    data: { status: "Active" },
  });
});
