/** Exercise actual PostgreSQL human approval, expiry, routing and retained history. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { insuranceId } from "../prisma/seed";
import { login, resolveSession } from "../src/features/identity/service";
import * as g from "../src/features/governance/service";
import * as release from "../src/features/releases/service";
/** Resolve real seeded human sessions and create independent application scope. */
async function fixture() {
  const admin = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const reviewer = await login(
    { email: "reviewer@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(admin.token)).actor;
  const review = (await resolveSession(reviewer.token)).actor;
  const app = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Governance scope",
      segmentId: insuranceId,
    },
  });
  const input = {
    code: randomUUID(),
    name: "Human request",
    segmentId: insuranceId,
    applicationId: app.id,
    reviewerId: review.userId,
    justification: "Scoped justified request",
    expiresAt: "2035-01-01T00:00:00Z",
  };
  return { actor, review, app, input };
}
it("retains procedure configuration, real distinct decisions and immutable history", async () => {
  const f = await fixture();
  const procedure = await g.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Evidence procedure",
      description: "Required artifact review",
      ownerId: f.actor.userId,
      segmentId: insuranceId,
      applicationId: f.app.id,
      requiredEvidence: ["Proof"],
      complianceRule: "EvidenceAndApproval",
    },
    randomUUID(),
  );
  const a = await g.create(
    f.actor,
    "approvals",
    { ...f.input, procedureId: procedure.id },
    randomUUID(),
  );
  await expect(
    g.decide(
      f.actor,
      "approvals",
      a.id,
      { version: 1, decision: "Approved", reason: "self" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  await g.decide(
    f.review,
    "approvals",
    a.id,
    { version: 1, decision: "Approved", reason: "Reviewed proof" },
    randomUUID(),
  );
  const reread = await g.detail(f.actor, "approvals", a.id);
  expect(reread.status).toBe("Approved");
  expect(reread.history).toHaveLength(2);
  await expect(
    g.decide(
      f.review,
      "approvals",
      a.id,
      { version: 1, decision: "Approved", reason: "stale" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    db.governanceHistory.updateMany({
      where: { entityId: a.id },
      data: { reason: "tamper" },
    }),
  ).rejects.toThrow();
});
it("rejects expiry, duplicate, invalid scope and self routing before writes", async () => {
  const f = await fixture();
  await expect(
    g.create(
      f.actor,
      "approvals",
      { ...f.input, reviewerId: f.actor.userId },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    g.create(
      f.actor,
      "approvals",
      { ...f.input, expiresAt: "2000-01-01T00:00:00Z" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    g.create(
      f.actor,
      "approvals",
      { ...f.input, segmentId: "10000000-0000-4000-8000-000000000002" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  const a = await g.create(f.actor, "approvals", f.input, randomUUID());
  await expect(
    g.create(f.actor, "approvals", f.input, randomUUID()),
  ).rejects.toMatchObject({ status: 409 });
  await db.approval.update({
    where: { id: a.id },
    data: { expiresAt: new Date("2000-01-01") },
  });
  await expect(
    g.decide(
      f.review,
      "approvals",
      a.id,
      { version: 1, decision: "Approved", reason: "late" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    (await db.approval.findUniqueOrThrow({ where: { id: a.id } })).status,
  ).toBe("Pending");
});
it("counts only current distinct release approvals and saves approved waiver gate results", async () => {
  const f = await fixture();
  let row = await release.create(
    f.actor,
    {
      code: randomUUID(),
      name: "Governed release",
      applicationId: f.app.id,
      segmentId: insuranceId,
      ownerId: f.actor.userId,
      qeOwnerId: f.actor.userId,
      releaseDate: "2035-01-01T00:00:00Z",
    },
    randomUUID(),
  );
  const gate = row.gates.find((g) => g.rule === "planning")!;
  await release.gatePatch(
    f.actor,
    gate.id,
    { version: gate.version, waiverEligible: true },
    randomUUID(),
  );
  const a = await g.create(
    f.actor,
    "approvals",
    { ...f.input, releaseId: row.id },
    randomUUID(),
  );
  await g.decide(
    f.review,
    "approvals",
    a.id,
    { version: 1, decision: "Approved", reason: "Release reviewed" },
    randomUUID(),
  );
  const w = await g.create(
    f.actor,
    "waivers",
    {
      ...f.input,
      code: randomUUID(),
      releaseId: row.id,
      gateId: gate.id,
      gateVersion: 2,
    },
    randomUUID(),
  );
  await g.decide(
    f.review,
    "waivers",
    w.id,
    {
      version: 1,
      decision: "Approved",
      reason: "Compensating review accepted",
    },
    randomUUID(),
  );
  row = await release.detail(f.actor, row.id);
  row = await release.evaluate(
    f.actor,
    row.id,
    { version: row.version },
    randomUUID(),
  );
  expect(
    row.evaluations[0].results.find((x) => x.gateId === gate.id)?.status,
  ).toBe("Waived");
  expect(
    row.evaluations[0].results.find(
      (x) =>
        x.definition && (x.definition as { rule: string }).rule === "approvals",
    )?.value,
  ).toBe(100);
  await db.waiver.update({
    where: { id: w.id },
    data: { expiresAt: new Date("2000-01-01") },
  });
  row = await release.evaluate(
    f.actor,
    row.id,
    { version: row.version },
    randomUUID(),
  );
  expect(
    row.evaluations[0].results.find((x) => x.gateId === gate.id)?.status,
  ).toBe("Fail");
});
it.each(["risk-acceptances", "policy-exceptions"] as const)(
  "edits, withdraws and rejects decisions on withdrawn %s",
  async (kind) => {
    const f = await fixture();
    const extra =
      kind === "risk-acceptances"
        ? { riskRating: "High", mitigation: "Explicit mitigation" }
        : { policy: "Required policy", compensatingControls: "Manual review" };
    const a = await g.create(
      f.actor,
      kind,
      { ...f.input, ...extra },
      randomUUID(),
    );
    await g.patch(
      f.actor,
      kind,
      a.id,
      { version: 1, name: "Edited pending request" },
      randomUUID(),
    );
    await g.withdraw(
      f.actor,
      kind,
      a.id,
      { version: 2, reason: "No longer needed" },
      randomUUID(),
    );
    await expect(
      g.decide(
        f.review,
        kind,
        a.id,
        { version: 3, decision: "Approved", reason: "late" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect((await g.detail(f.actor, kind, a.id)).history).toHaveLength(3);
  },
);
it("rolls back record and audit when evidence association fails", async () => {
  const f = await fixture();
  const code = randomUUID();
  await expect(
    g.create(
      f.actor,
      "approvals",
      { ...f.input, code, evidenceIds: [randomUUID()] },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  expect(await db.approval.count({ where: { code } })).toBe(0);
});

/** Build validated inert evidence with real restrictive execution associations. */
async function artifact(f: Awaited<ReturnType<typeof fixture>>) {
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Evidence suite",
      type: "RegressionSuite",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      executionFrequency: "Manual",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  const execution = await db.execution.create({
    data: {
      suiteId: suite.id,
      applicationId: f.app.id,
      segmentId: insuranceId,
      actorId: f.actor.userId,
      triggerType: "Manual",
      browser: "None",
      testingType: "Regression",
      businessUnit: "Insurance",
      vp: "Test",
      squad: "Test squad",
      buildNumber: "1",
      commitId: "test",
      description: "Synthetic",
      scenario: "passed",
    },
  });
  const evidence = await db.evidence.create({
    data: {
      executionId: execution.id,
      actorId: f.actor.userId,
      kind: "Report",
      requirement: "Proof",
      reference: "https://simulation.example/" + randomUUID(),
      title: "Proof",
      mediaType: "application/pdf",
      checksum: "a".repeat(64),
      sizeBytes: 1,
    },
  });
  return { evidence, execution };
}
it("attaches evidence, applies conditional policy, and prevents parent remaps", async () => {
  const f = await fixture();
  const e = await artifact(f);
  const p = await g.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Evidence only",
      description: "Conditional",
      ownerId: f.actor.userId,
      segmentId: insuranceId,
      applicationId: f.app.id,
      requiredEvidence: ["Proof"],
      complianceRule: "Evidence",
    },
    randomUUID(),
  );
  await g.evidence(
    f.actor,
    "procedures",
    p.id,
    { version: 1, evidenceId: e.evidence.id, reason: "Attach proof" },
    randomUUID(),
  );
  const summary = await g.summary(f.actor, { procedureId: p.id });
  expect(summary.procedureAdherence.value).toBe(100);
  expect(summary.requiredArtifactCompletion.denominator).toBe(1);
  await expect(
    db.execution.update({
      where: { id: e.execution.id },
      data: { releaseId: randomUUID() },
    }),
  ).rejects.toThrow();
  await expect(
    db.application.update({
      where: { id: f.app.id },
      data: { segmentId: "10000000-0000-4000-8000-000000000002" },
    }),
  ).rejects.toThrow();
  const other = await fixture();
  await expect(
    g.evidence(
      other.actor,
      "procedures",
      p.id,
      {
        version: 2,
        evidenceId: (await artifact(other)).evidence.id,
        reason: "Cross scope",
      },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    g.evidence(
      f.actor,
      "procedures",
      p.id,
      { version: 2, evidenceId: e.evidence.id, reason: "Duplicate" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
});
it("invalidates old configuration approvals without rewriting decision history", async () => {
  const f = await fixture();
  const p = await g.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Approval only",
      description: "Review",
      ownerId: f.actor.userId,
      segmentId: insuranceId,
      applicationId: f.app.id,
      requiredEvidence: ["Unused"],
      complianceRule: "Approval",
    },
    randomUUID(),
  );
  const a = await g.create(
    f.actor,
    "approvals",
    { ...f.input, procedureId: p.id },
    randomUUID(),
  );
  await g.decide(
    f.review,
    "approvals",
    a.id,
    { version: 1, decision: "Approved", reason: "Current configuration" },
    randomUUID(),
  );
  expect(
    (await g.summary(f.actor, { procedureId: p.id })).procedureAdherence.value,
  ).toBe(100);
  await g.patch(
    f.actor,
    "procedures",
    p.id,
    { version: 1, description: "Changed configuration" },
    randomUUID(),
  );
  expect(
    (await g.summary(f.actor, { procedureId: p.id })).procedureAdherence.value,
  ).toBe(0);
  expect((await g.detail(f.actor, "approvals", a.id)).status).toBe("Approved");
  const pending = await g.create(
    f.actor,
    "approvals",
    { ...f.input, code: randomUUID(), procedureId: p.id },
    randomUUID(),
  );
  await g.patch(
    f.actor,
    "procedures",
    p.id,
    { version: 2, name: "Changed again" },
    randomUUID(),
  );
  await expect(
    g.decide(
      f.review,
      "approvals",
      pending.id,
      { version: 1, decision: "Approved", reason: "Stale config" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
});
it.each(["revoked", "expired"])(
  "reloads %s sessions inside mutations",
  async (mode) => {
    const f = await fixture();
    await db.session.update({
      where: { id: f.actor.sessionId },
      data:
        mode === "revoked"
          ? { revokedAt: new Date() }
          : {
              createdAt: new Date(Date.now() - 2000),
              expiresAt: new Date(Date.now() - 1000),
            },
    });
    await expect(
      g.create(f.actor, "approvals", f.input, randomUUID()),
    ).rejects.toMatchObject({ status: 401 });
    expect(await db.approval.count({ where: { code: f.input.code } })).toBe(0);
  },
);
it("revalidates current grants and rejects unrouted reviewers and unaudited SQL decisions", async () => {
  const f = await fixture();
  const a = await g.create(f.actor, "approvals", f.input, randomUUID());
  await expect(
    db.approval.update({
      where: { id: a.id },
      data: {
        status: "Approved",
        version: 2,
        decidedAt: new Date(),
        decisionReason: "SQL without audit",
      },
    }),
  ).rejects.toThrow();
  expect((await g.detail(f.actor, "approvals", a.id)).status).toBe("Pending");
  const scope = await db.userScope.findFirstOrThrow({
    where: { userId: f.review.userId, segmentId: insuranceId },
  });
  await db.userScope.delete({ where: { id: scope.id } });
  try {
    await expect(
      g.decide(
        f.review,
        "approvals",
        a.id,
        { version: 1, decision: "Approved", reason: "Revoked scope" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 404 });
  } finally {
    await db.userScope.create({ data: scope });
  }
  await g.decide(
    f.review,
    "approvals",
    a.id,
    { version: 1, decision: "Approved", reason: "Restored current scope" },
    randomUUID(),
  );
  expect(
    (await g.summary(f.actor, { applicationId: f.app.id })).approvalCompliance
      .value,
  ).toBe(100);
  await db.userScope.delete({ where: { id: scope.id } });
  try {
    expect(
      (await g.summary(f.actor, { applicationId: f.app.id })).approvalCompliance
        .value,
    ).toBe(0);
  } finally {
    await db.userScope.create({ data: scope });
  }
});
it("rolls back decision and history when the actual audit insert fails", async () => {
  const f = await fixture();
  const a = await g.create(f.actor, "approvals", f.input, randomUUID());
  const requestId = randomUUID();
  await db.$executeRawUnsafe(
    `CREATE FUNCTION governance_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id='${requestId}' THEN RAISE EXCEPTION 'fixture audit failure'; END IF; RETURN NEW; END $$`,
  );
  await db.$executeRawUnsafe(
    "CREATE TRIGGER governance_test_audit_failure BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION governance_test_audit_failure()",
  );
  try {
    await expect(
      g.decide(
        f.review,
        "approvals",
        a.id,
        { version: 1, decision: "Approved", reason: "Rollback" },
        requestId,
      ),
    ).rejects.toThrow();
  } finally {
    await db.$executeRawUnsafe(
      "DROP TRIGGER governance_test_audit_failure ON audit_events",
    );
    await db.$executeRawUnsafe("DROP FUNCTION governance_test_audit_failure()");
  }
  const reread = await g.detail(f.actor, "approvals", a.id);
  expect(reread.status).toBe("Pending");
  expect(reread.version).toBe(1);
  expect(reread.history).toHaveLength(1);
  expect(await db.auditEvent.count({ where: { requestId } })).toBe(0);
});
it.each(["risk-acceptances", "policy-exceptions"] as const)(
  "approves %s and rejects self, blank reason and repeat decisions",
  async (kind) => {
    const f = await fixture();
    const extra =
      kind === "risk-acceptances"
        ? { riskRating: "High", mitigation: "Mitigation" }
        : { policy: "Policy", compensatingControls: "Controls" };
    const a = await g.create(
      f.actor,
      kind,
      { ...f.input, ...extra },
      randomUUID(),
    );
    await expect(
      g.decide(
        f.actor,
        kind,
        a.id,
        { version: 1, decision: "Approved", reason: "Self" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(() =>
      g.decide(
        f.review,
        kind,
        a.id,
        { version: 1, decision: "Approved", reason: " " },
        randomUUID(),
      ),
    ).toThrow();
    await g.decide(
      f.review,
      kind,
      a.id,
      { version: 1, decision: "Approved", reason: "Accepted controls" },
      randomUUID(),
    );
    expect((await g.detail(f.actor, kind, a.id)).history).toHaveLength(2);
    await expect(
      g.decide(
        f.review,
        kind,
        a.id,
        { version: 2, decision: "Rejected", reason: "Repeat" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 409 });
  },
);
it("uses inclusive expiry boundary without fabricated healthy denominators", async () => {
  const now = new Date();
  expect(g.effective({ status: "Approved", expiresAt: now }, now)).toBe(
    "Expired",
  );
  expect(
    g.effective(
      { status: "Approved", expiresAt: new Date(now.getTime() + 1) },
      now,
    ),
  ).toBe("Approved");
  const f = await fixture();
  const summary = await g.summary(f.actor, {
    applicationId: f.app.id,
    procedureId: randomUUID(),
  });
  expect(summary.procedureAdherence.value).toBeNull();
  expect(summary.toolCompliance.denominator).toBeNull();
  expect(summary.nonCompliantTeams.availability).toBe("Unavailable");
});

it("allows valid Edit and review after requester Create revocation and requires Configure for evidence", async () => {
  const f = await fixture();
  const a = await g.create(f.actor, "approvals", f.input, randomUUID());
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Platform Administrator" },
  });
  const create = await db.rolePermission.findFirstOrThrow({
    where: { roleId: role.id, resource: "governance", permission: "Create" },
  });
  await db.rolePermission.deleteMany({ where: create });
  try {
    await g.patch(
      f.actor,
      "approvals",
      a.id,
      { version: 1, name: "Edit without create" },
      randomUUID(),
    );
    await g.decide(
      f.review,
      "approvals",
      a.id,
      {
        version: 2,
        decision: "Approved",
        reason: "Requester no longer creates",
      },
      randomUUID(),
    );
  } finally {
    await db.rolePermission.create({ data: create });
  }
  const p = await g.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Configured",
      description: "Configure evidence",
      segmentId: insuranceId,
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      complianceRule: "Evidence",
    },
    randomUUID(),
  );
  const e = await artifact(f);
  const grant = await db.rolePermission.findFirstOrThrow({
    where: { roleId: role.id, resource: "governance", permission: "Configure" },
  });
  await db.rolePermission.deleteMany({ where: grant });
  try {
    await expect(
      g.evidence(
        f.actor,
        "procedures",
        p.id,
        { version: 1, evidenceId: e.evidence.id, reason: "Configure absent" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    await db.rolePermission.create({ data: grant });
  }
  expect(
    await db.governanceEvidence.count({ where: { procedureId: p.id } }),
  ).toBe(0);
});
it("measures persisted framework membership and excludes unmatched applicability", async () => {
  const f = await fixture();
  const test = await db.testCase.create({
    data: {
      code: randomUUID(),
      name: "Framework input",
      type: "AutomatedTestCase",
      testingType: "Regression",
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      createdById: f.actor.userId,
      priority: "High",
      automationStatus: "Automated",
      framework: "Playwright",
      coverageArea: "Test",
      portfolio: "Test",
      project: "Test",
      tags: [],
      evidenceRequirements: [],
      status: "Active",
    },
  });
  const p = await g.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Framework policy",
      description: "Framework membership",
      segmentId: insuranceId,
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      complianceRule: "Framework",
      frameworks: ["Playwright"],
      requiredApproval: false,
      applicableTestTypes: ["Regression"],
    },
    randomUUID(),
  );
  let summary = await g.summary(f.actor, { procedureId: p.id });
  expect(summary.frameworkCompliance.value).toBe(100);
  expect(summary.frameworkCompliance.denominator).toBe(1);
  await db.testCase.update({
    where: { id: test.id },
    data: { framework: "Other" },
  });
  summary = await g.summary(f.actor, { procedureId: p.id });
  expect(summary.frameworkCompliance.value).toBe(0);
  expect(summary.nonCompliance[0].provenance.testIds).toEqual([test.id]);
  await g.patch(
    f.actor,
    "procedures",
    p.id,
    { version: 1, applicableTestTypes: ["Security"] },
    randomUUID(),
  );
  expect(
    (await g.summary(f.actor, { procedureId: p.id })).procedureAdherence
      .denominator,
  ).toBeNull();
});

it("rejects a genuine second authorized but unrouted human reviewer", async () => {
  const f = await fixture();
  const original = await db.user.findUniqueOrThrow({
    where: { id: f.review.userId },
  });
  const second = await db.user.create({
    data: {
      email: randomUUID() + "@eqip.example",
      name: "Second authorized reviewer",
      passwordHash: original.passwordHash,
      roleId: original.roleId,
      status: "Active",
    },
  });
  const scope = await db.userScope.findFirstOrThrow({
    where: { userId: f.review.userId, segmentId: insuranceId },
  });
  await db.userScope.create({
    data: { userId: second.id, roleId: scope.roleId, segmentId: insuranceId },
  });
  const auth = await login(
    { email: second.email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const a = await g.create(f.actor, "approvals", f.input, randomUUID());
  await expect(
    g.decide(
      actor,
      "approvals",
      a.id,
      { version: 1, decision: "Approved", reason: "Authorized but not routed" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403, code: "ROUTING_DENIED" });
  expect((await g.detail(f.actor, "approvals", a.id)).history).toHaveLength(1);
});
it("accepts complete audited SQL decisions, rejects forged snapshots and exact database expiry boundary", async () => {
  const f = await fixture();
  const a = await g.create(f.actor, "approvals", f.input, randomUUID());
  await db.$transaction(async (tx) => {
    const [saved] = await tx.$queryRaw<
      Array<{ id: string }>
    >`UPDATE approvals SET status='Approved',version=version+1,decision_reason='Audited SQL review',decided_at=clock_timestamp() WHERE id=${a.id}::uuid RETURNING id`;
    const row = await tx.approval.findUniqueOrThrow({
      where: { id: saved.id },
    });
    await tx.governanceHistory.create({
      data: {
        kind: "approvals",
        entityId: row.id,
        version: row.version,
        actorId: f.review.userId,
        action: "Approved",
        reason: row.decisionReason!,
        snapshot: JSON.parse(JSON.stringify(row)),
      },
    });
  });
  expect((await g.detail(f.actor, "approvals", a.id)).status).toBe("Approved");
  await expect(db.approval.delete({ where: { id: a.id } })).rejects.toThrow();
  const b = await g.create(
    f.actor,
    "approvals",
    { ...f.input, code: randomUUID() },
    randomUUID(),
  );
  await expect(
    db.$transaction(async (tx) => {
      const row = await tx.approval.update({
        where: { id: b.id },
        data: {
          status: "Approved",
          version: 2,
          decisionReason: "Forged",
          decidedAt: new Date(),
        },
      });
      await tx.governanceHistory.create({
        data: {
          kind: "approvals",
          entityId: b.id,
          version: 2,
          actorId: f.review.userId,
          action: "Approved",
          reason: "Forged",
          snapshot: {
            ...JSON.parse(JSON.stringify(row)),
            justification: "Untrusted substituted justification",
          },
        },
      });
    }),
  ).rejects.toThrow();
  // Same database statement sets expires_at equal to decided_at, no mocked clock or DB.
  await expect(
    db.$executeRaw`UPDATE approvals SET status='Approved',version=2,decision_reason='Boundary',expires_at=statement_timestamp(),decided_at=statement_timestamp() WHERE id=${b.id}::uuid`,
  ).rejects.toThrow();
  expect((await g.detail(f.actor, "approvals", b.id)).status).toBe("Pending");
});
it("automatically invalidates actual SQL config changes but not no-op edits", async () => {
  const f = await fixture();
  const p = await g.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Automatic config",
      description: "Policy",
      ownerId: f.actor.userId,
      segmentId: insuranceId,
      applicationId: f.app.id,
      complianceRule: "Approval",
    },
    randomUUID(),
  );
  const a = await g.create(
    f.actor,
    "approvals",
    { ...f.input, procedureId: p.id },
    randomUUID(),
  );
  await g.decide(
    f.review,
    "approvals",
    a.id,
    { version: 1, decision: "Approved", reason: "Policy reviewed" },
    randomUUID(),
  );
  await g.patch(
    f.actor,
    "procedures",
    p.id,
    { version: 1, name: "Automatic config" },
    randomUUID(),
  );
  expect(
    (await db.procedure.findUniqueOrThrow({ where: { id: p.id } }))
      .configVersion,
  ).toBe(1);
  await db.$executeRaw`UPDATE procedures SET required_approval=false WHERE id=${p.id}::uuid`;
  expect(
    (await db.procedure.findUniqueOrThrow({ where: { id: p.id } }))
      .configVersion,
  ).toBe(2);
  expect(
    (await g.summary(f.actor, { procedureId: p.id })).approvalCompliance.value,
  ).toBe(0);
});
it("expands broad release types into authorized cohorts with configured weighted EQE provenance", async () => {
  const f = await fixture();
  const rel = await release.create(
    f.actor,
    {
      code: randomUUID(),
      name: "Cohort release",
      segmentId: insuranceId,
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      qeOwnerId: f.actor.userId,
      releaseDate: "2035-01-01T00:00:00Z",
    },
    randomUUID(),
  );
  const p = await g.create(
    f.actor,
    "procedures",
    {
      code: randomUUID(),
      name: "Broad policy",
      description: "Cohort",
      segmentId: insuranceId,
      ownerId: f.actor.userId,
      complianceRule: "EvidenceAndApproval",
      requiredEvidence: ["Proof"],
      applicableReleaseTypes: [rel.releaseType],
      weight: 3,
      component: "Operational",
      provenance: "Configured governance policy",
    },
    randomUUID(),
  );
  let summary = await g.summary(f.actor, {
    procedureId: p.id,
    applicationId: f.app.id,
  });
  expect(summary.procedureAdherence.denominator).toBe(1);
  expect(summary.nonCompliance[0].releaseId).toBe(rel.id);
  const a = await g.create(
    f.actor,
    "approvals",
    { ...f.input, releaseId: rel.id, procedureId: p.id },
    randomUUID(),
  );
  await g.decide(
    f.review,
    "approvals",
    a.id,
    { version: 1, decision: "Approved", reason: "Cohort review" },
    randomUUID(),
  );
  summary = await g.summary(f.actor, {
    procedureId: p.id,
    applicationId: f.app.id,
  });
  expect(summary.eqeComplianceScore.value).toBe(50);
  expect(summary.procedureAdherence.value).toBe(0);
  expect(summary.eqeComplianceScore.denominator).toBe(3);
  expect(summary.eqeComplianceScore.provenance[0].configuredComponent).toBe(
    "Operational",
  );
  const reader = await login(
    { email: "reader@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(reader.token)).actor;
  const foreign = await db.application.create({
    data: {
      code: randomUUID(),
      name: "Foreign cohort",
      segmentId: "10000000-0000-4000-8000-000000000002",
    },
  });
  expect(
    (await g.summary(actor, { procedureId: p.id, applicationId: foreign.id }))
      .procedureAdherence.denominator,
  ).toBeNull();
});
it("revalidates gate approval and waiver expiry without overwriting evaluation snapshots", async () => {
  const f = await fixture();
  let rel = await release.create(
    f.actor,
    {
      code: randomUUID(),
      name: "Live governance",
      segmentId: insuranceId,
      applicationId: f.app.id,
      ownerId: f.actor.userId,
      qeOwnerId: f.actor.userId,
      releaseDate: "2035-01-01T00:00:00Z",
    },
    randomUUID(),
  );
  const gate = rel.gates.find((x) => x.rule === "planning")!;
  await release.gatePatch(
    f.actor,
    gate.id,
    { version: 1, waiverEligible: true },
    randomUUID(),
  );
  const a = await g.create(
    f.actor,
    "approvals",
    { ...f.input, releaseId: rel.id },
    randomUUID(),
  );
  await g.decide(
    f.review,
    "approvals",
    a.id,
    { version: 1, decision: "Approved", reason: "Reviewed" },
    randomUUID(),
  );
  const w = await g.create(
    f.actor,
    "waivers",
    {
      ...f.input,
      code: randomUUID(),
      releaseId: rel.id,
      gateId: gate.id,
      gateVersion: 2,
    },
    randomUUID(),
  );
  await g.decide(
    f.review,
    "waivers",
    w.id,
    { version: 1, decision: "Approved", reason: "Controls" },
    randomUUID(),
  );
  rel = await release.detail(f.actor, rel.id);
  rel = await release.evaluate(
    f.actor,
    rel.id,
    { version: rel.version },
    randomUUID(),
  );
  let summary = await g.summary(f.actor, { releaseId: rel.id });
  expect(
    summary.gateMeasurements.find((x) => x.gateId === gate.id)?.status,
  ).toBe("Waived");
  await db.approval.update({
    where: { id: a.id },
    data: { expiresAt: new Date("2000-01-01") },
  });
  await db.waiver.update({
    where: { id: w.id },
    data: { expiresAt: new Date("2000-01-01") },
  });
  summary = await g.summary(f.actor, { releaseId: rel.id });
  expect(
    summary.gateMeasurements.find((x) => x.gateId === gate.id)?.status,
  ).toBe("Fail");
  expect(
    summary.gateMeasurements.find((x) => x.source.startsWith("Live"))?.value,
  ).toBe(0);
  expect(
    (await release.detail(f.actor, rel.id)).evaluations[0].results.find(
      (x) => x.gateId === gate.id,
    )?.status,
  ).toBe("Waived");
});
