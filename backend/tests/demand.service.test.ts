/** Verify demand behavior against real isolated PostgreSQL, never database mocks. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../src/db/client";
import { insuranceId } from "../prisma/seed";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as demand from "../src/features/demand/service";
import * as governance from "../src/features/governance/service";
/** Authenticate seeded identities through the real session service. */
async function auth(email = "admin@eqip.example") {
  const result = await login(
    { email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return { ...result, actor: (await resolveSession(result.token)).actor };
}
/** Create a full intake with authoritative portfolio and application references. */
async function fixture() {
  const user = await auth();
  const portfolio = await db.demandPortfolio.findFirstOrThrow({
    where: { segmentId: insuranceId, name: "Insurance" },
    include: { teams: true },
  });
  const app = await db.application.create({
    data: { code: randomUUID(), name: "Demand app", segmentId: insuranceId },
  });
  const input = {
    initiativeName: "Demand " + randomUUID(),
    requestType: "Test Automation Request",
    segmentId: insuranceId,
    portfolioId: portfolio.id,
    applicationId: app.id,
    businessPriority: "High",
    riskLevel: "Medium",
    requestedDate: new Date().toISOString(),
    targetGoLiveDate: new Date(Date.now() + 30 * 86400000).toISOString(),
    estimatedFte: "2.25",
    expectedValue: "Regression coverage",
    skillRequirements: ["API automation"],
    dependencies: ["Policy service"],
    environmentRequirements: ["QA"],
    testDataRequirements: ["Synthetic claims"],
    notes: "Non-sensitive",
    attachments: [
      { name: "plan.pdf", url: "https://simulation.example/plan.pdf" },
    ],
  };
  return { user, portfolio, app, input };
}
/** Move through triage using only legal versioned service transitions. */
async function queued() {
  const f = await fixture();
  let row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  row = (await demand.transition(
    f.user.actor,
    row.id,
    { version: row.version, status: "In Review", reason: "Triage" },
    randomUUID(),
  ))!;
  row = (await demand.transition(
    f.user.actor,
    row.id,
    { version: row.version, status: "Queued", reason: "Prioritized" },
    randomUUID(),
  ))!;
  return { ...f, row };
}

it("persists complete fields and decimal FTE without rounding", async () => {
  const f = await fixture();
  const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  const reread = await demand.detail(f.user.actor, row.id);
  expect(reread.estimatedFte.toString()).toBe("2.25");
  expect(reread.skillRequirements).toEqual(["API automation"]);
  expect(reread.history).toHaveLength(1);
  expect(
    await db.notificationEvent.count({ where: { entityId: row.id } }),
  ).toBe(1);
});
it.each(["-1", "0", "1.001", "NaN", "1000000"])(
  "rejects invalid FTE %s atomically",
  async (estimatedFte) => {
    const f = await fixture();
    const count = await db.demand.count();
    await expect(
      demand.create(f.user.actor, { ...f.input, estimatedFte }, randomUUID()),
    ).rejects.toThrow();
    expect(await db.demand.count()).toBe(count);
  },
);
it("rejects wrong portfolio mapping and unsafe attachment metadata", async () => {
  const f = await fixture();
  await expect(
    demand.create(
      f.user.actor,
      { ...f.input, portfolioId: randomUUID() },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    demand.create(
      f.user.actor,
      {
        ...f.input,
        attachments: [{ name: "file", url: "javascript:alert(1)" }],
      },
      randomUUID(),
    ),
  ).rejects.toThrow();
});
it("rejects self approval and completes distinct approval funding delivery closure", async () => {
  const f = await queued();
  let row = (await demand.requestApproval(
    f.user.actor,
    f.row.id,
    { version: f.row.version, reason: "Review resources" },
    randomUUID(),
  ))!;
  const approval = row.approvals[0];
  await expect(
    governance.decide(
      f.user.actor,
      "approvals",
      approval.id,
      { version: approval.version, decision: "Approved", reason: "Self" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  const reviewer = await auth("reviewer@eqip.example");
  await governance.decide(
    reviewer.actor,
    "approvals",
    approval.id,
    {
      version: approval.version,
      decision: "Approved",
      reason: "Funding review",
    },
    randomUUID(),
  );
  row = await demand.detail(f.user.actor, row.id);
  expect(row.status).toBe("Approved");
  await expect(
    demand.transition(
      f.user.actor,
      row.id,
      { version: row.version, status: "In Progress", reason: "Start" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    demand.transition(
      f.user.actor,
      row.id,
      {
        version: row.version,
        status: "In Progress",
        reason: "Start",
        ownerId: f.user.actor.userId,
        teamId: f.portfolio.teams[0].id,
        funded: true,
        committedFte: "3",
      },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 422 });
  row = (await demand.transition(
    f.user.actor,
    row.id,
    {
      version: row.version,
      status: "In Progress",
      reason: "Assigned",
      ownerId: f.user.actor.userId,
      teamId: f.portfolio.teams[0].id,
      funded: true,
      committedFte: "1.75",
    },
    randomUUID(),
  ))!;
  row = (await demand.transition(
    f.user.actor,
    row.id,
    { version: row.version, status: "Delivered", reason: "Evidence verified" },
    randomUUID(),
  ))!;
  row = (await demand.transition(
    f.user.actor,
    row.id,
    { version: row.version, status: "Closed", reason: "Outcome accepted" },
    randomUUID(),
  ))!;
  expect(
    (await db.demand.findUniqueOrThrow({ where: { id: row.id } })).status,
  ).toBe("Closed");
  expect((await demand.detail(f.user.actor, row.id)).history).toHaveLength(8);
});
it("rolls back governance decision when demand review snapshot became stale", async () => {
  const f = await queued();
  const row = (await demand.requestApproval(
    f.user.actor,
    f.row.id,
    { version: f.row.version, reason: "Review" },
    randomUUID(),
  ))!;
  await demand.patch(
    f.user.actor,
    row.id,
    { version: row.version, notes: "Changed scope", reason: "Update" },
    randomUUID(),
  );
  const reviewer = await auth("reviewer@eqip.example");
  await expect(
    governance.decide(
      reviewer.actor,
      "approvals",
      row.approvals[0].id,
      { version: 1, decision: "Approved", reason: "Review" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    (
      await db.approval.findUniqueOrThrow({
        where: { id: row.approvals[0].id },
      })
    ).status,
  ).toBe("Pending");
});
it("rechecks revocation and rejects reader writes", async () => {
  const f = await fixture();
  const reader = await auth("reader@eqip.example");
  await expect(
    demand.create(reader.actor, f.input, randomUUID()),
  ).rejects.toMatchObject({ status: 403 });
  await db.session.update({
    where: { id: f.user.actor.sessionId },
    data: { revokedAt: new Date() },
  });
  await expect(demand.list(f.user.actor, {})).rejects.toMatchObject({
    status: 401,
  });
});
it("returns scoped next90 FTE pipeline and explicit missing capacity", async () => {
  const f = await fixture();
  await demand.create(
    f.user.actor,
    { ...f.input, riskReasons: ["Environment readiness"] },
    randomUUID(),
  );
  const summary = await demand.summary(f.user.actor, {
    applicationId: f.app.id,
  });
  expect(summary.totalFte).toBe("2.25");
  expect(summary.pipeline[0].percentage).toBe("100.00");
  expect(summary.atRisk).toHaveLength(1);
  expect(summary.capacity.status).toBe("Unavailable");
});
it.each(
  Object.entries(demand.transitions).flatMap(([from, tos]) =>
    tos.map((to) => [from, to]),
  ),
)("allows %s to %s with required invariants", async (from, to) => {
  const f = await fixture();
  let row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  await db.demand.update({
    where: { id: row.id },
    data: {
      status: from,
      approvalStatus: "Approved",
      funded: true,
      ownerId: f.user.actor.userId,
      teamId: f.portfolio.teams[0].id,
      committedFte: "1",
    },
  });
  row = await demand.detail(f.user.actor, row.id);
  const extra =
    to === "In Progress"
      ? {
          ownerId: f.user.actor.userId,
          teamId: f.portfolio.teams[0].id,
          funded: true,
          committedFte: "1",
        }
      : {};
  expect(
    (await demand.transition(
      f.user.actor,
      row.id,
      {
        version: row.version,
        status: to,
        reason: "Legal transition",
        ...extra,
      },
      randomUUID(),
    ))!.status,
  ).toBe(to);
});
it.each([
  "New",
  "In Review",
  "Queued",
  "Approved",
  "In Progress",
  "On Hold",
  "Delivered",
  "Closed",
])(
  "rejects illegal transition from %s without history changes",
  async (status) => {
    const f = await fixture();
    const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
    await db.demand.update({
      where: { id: row.id },
      data: {
        status,
        ...(status === "In Progress"
          ? {
              ownerId: f.user.actor.userId,
              teamId: f.portfolio.teams[0].id,
              funded: true,
              committedFte: "1",
              approvalStatus: "Approved",
            }
          : {}),
      },
    });
    await expect(
      demand.transition(
        f.user.actor,
        row.id,
        { version: 1, status: "New", reason: "Illegal" },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await db.demandHistory.count({ where: { demandId: row.id } })).toBe(
      1,
    );
  },
);
it("denies absent portfolio route and scopes hidden detail/counts", async () => {
  const f = await queued();
  const portfolio = await db.demandPortfolio.create({
    data: { name: randomUUID(), segmentId: insuranceId },
  });
  await db.demand.update({
    where: { id: f.row.id },
    data: { portfolioId: portfolio.id },
  });
  await expect(
    demand.requestApproval(
      f.user.actor,
      f.row.id,
      { version: f.row.version, reason: "Review" },
      randomUUID(),
    ),
  ).rejects.toMatchObject({ status: 403 });
  const reader = await auth("reader@eqip.example");
  const other = await db.segment.findFirstOrThrow({
    where: { name: "Growth" },
  });
  const p = await db.demandPortfolio.findFirstOrThrow({
    where: { segmentId: other.id },
  });
  const hidden = (await demand.create(
    f.user.actor,
    { ...f.input, applicationId: null, segmentId: other.id, portfolioId: p.id },
    randomUUID(),
  ))!;
  await expect(demand.detail(reader.actor, hidden.id)).rejects.toMatchObject({
    status: 404,
  });
  expect((await demand.list(reader.actor, { segmentId: other.id })).total).toBe(
    0,
  );
});

it("enforces PostgreSQL constraints and immutable history independently of HTTP", async () => {
  const f = await fixture();
  const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  await expect(
    db.demand.update({ where: { id: row.id }, data: { estimatedFte: "-1" } }),
  ).rejects.toThrow();
  await expect(
    db.demand.update({
      where: { id: row.id },
      data: { portfolioId: randomUUID() },
    }),
  ).rejects.toThrow();
  await expect(
    db.demandHistory.updateMany({
      where: { demandId: row.id },
      data: { reason: "Rewrite" },
    }),
  ).rejects.toThrow();
  expect(
    (
      await db.demand.findUniqueOrThrow({ where: { id: row.id } })
    ).estimatedFte.toString(),
  ).toBe("2.25");
});

it.each([
  "Rejected",
  "expired",
  "route changed",
  "role changed",
  "reviewer disabled",
])("handles %s approval without partial writes", async (mode) => {
  const f = await queued();
  const row = (await demand.requestApproval(
    f.user.actor,
    f.row.id,
    { version: 3, reason: "Review" },
    randomUUID(),
  ))!;
  const reviewer = await auth("reviewer@eqip.example");
  const approval = row.approvals[0];
  const route = await db.demandApprovalRoute.findFirstOrThrow({
    where: { portfolioId: f.portfolio.id, reviewerId: reviewer.actor.userId },
  });
  const user = await db.user.findUniqueOrThrow({
    where: { id: reviewer.actor.userId },
  });
  try {
    if (mode === "expired")
      await db.approval.update({
        where: { id: approval.id },
        data: { expiresAt: new Date(0) },
      });
    if (mode === "route changed")
      await db.demandApprovalRoute.update({
        where: { id: route.id },
        data: { active: false },
      });
    if (mode === "role changed")
      await db.demandApprovalRoute.update({
        where: { id: route.id },
        data: { roleName: "QE Manager" },
      });
    if (mode === "reviewer disabled")
      await db.user.update({
        where: { id: user.id },
        data: { status: "Disabled" },
      });
    const decision = governance.decide(
      reviewer.actor,
      "approvals",
      approval.id,
      {
        version: 1,
        decision: mode === "Rejected" ? "Rejected" : "Approved",
        reason: "Independent review",
      },
      randomUUID(),
    );
    if (mode === "Rejected") {
      await decision;
      expect((await demand.detail(f.user.actor, row.id)).status).toBe(
        "In Review",
      );
    } else {
      await expect(decision).rejects.toThrow();
      expect(
        (await db.approval.findUniqueOrThrow({ where: { id: approval.id } }))
          .status,
      ).toBe("Pending");
      expect((await demand.detail(f.user.actor, row.id)).version).toBe(4);
    }
  } finally {
    await db.demandApprovalRoute.update({
      where: { id: route.id },
      data: { active: route.active, roleName: route.roleName },
    });
    await db.user.update({
      where: { id: user.id },
      data: { status: user.status },
    });
  }
});
it("returns active assignable owners with exact contexts, excluding read-only identities", async () => {
  const f = await fixture();
  const reader = await db.user.findUniqueOrThrow({
    where: { email: "reader@eqip.example" },
  });
  const list = await demand.list(f.user.actor, {});
  expect(list.choices.owners.some((x) => x.id === reader.id)).toBe(false);
  expect(
    list.choices.owners
      .find((x) => x.id === f.user.actor.userId)
      ?.contexts.some((x) => x.applicationId === f.app.id),
  ).toBe(true);
});
it("permits only one concurrent expected-version edit and one new history snapshot", async () => {
  const f = await fixture();
  const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  const results = await Promise.allSettled(
    ["A", "B"].map((notes) =>
      demand.patch(
        f.user.actor,
        row.id,
        { version: 1, notes, reason: "Concurrent edit" },
        randomUUID(),
      ),
    ),
  );
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((x) => x.status === "rejected")).toHaveLength(1);
  expect((await demand.detail(f.user.actor, row.id)).history).toHaveLength(2);
});
it("rolls back demand, audit and outbox when immutable history insertion fails", async () => {
  const f = await fixture();
  const row = (await demand.create(f.user.actor, f.input, randomUUID()))!;
  await db.demandHistory.create({
    data: {
      demandId: row.id,
      actorId: f.user.actor.userId,
      action: "Failure fixture",
      reason: "Reserved next snapshot",
      version: 2,
      snapshot: {},
    },
  });
  const audits = await db.auditEvent.count();
  const events = await db.notificationEvent.count({
    where: { entityId: row.id },
  });
  await expect(
    demand.patch(
      f.user.actor,
      row.id,
      {
        version: 1,
        notes: "Must roll back",
        reason: "Injected uniqueness failure",
      },
      randomUUID(),
    ),
  ).rejects.toThrow();
  expect((await demand.detail(f.user.actor, row.id)).version).toBe(1);
  expect(await db.auditEvent.count()).toBe(audits);
  expect(
    await db.notificationEvent.count({ where: { entityId: row.id } }),
  ).toBe(events);
});
it.each(["0.01", "999999.99"])(
  "preserves boundary FTE %s",
  async (estimatedFte) => {
    const f = await fixture();
    const row = (await demand.create(
      f.user.actor,
      { ...f.input, estimatedFte },
      randomUUID(),
    ))!;
    expect(row.estimatedFte.toFixed(2)).toBe(estimatedFte);
  },
);
it("uses current role grants rather than a cached admin actor", async () => {
  const f = await fixture();
  const user = await db.user.findUniqueOrThrow({
    where: { id: f.user.actor.userId },
  });
  const role = await db.role.findUniqueOrThrow({
    where: { name: "Read Only User" },
  });
  const scopes = await db.userScope.findMany({ where: { userId: user.id } });
  try {
    await db.userScope.updateMany({
      where: { userId: user.id },
      data: { roleId: role.id },
    });
    await db.user.update({ where: { id: user.id }, data: { roleId: role.id } });
    await expect(
      demand.create(f.user.actor, f.input, randomUUID()),
    ).rejects.toMatchObject({ status: 403 });
  } finally {
    for (const scope of scopes)
      await db.userScope.update({
        where: { id: scope.id },
        data: { roleId: scope.roleId },
      });
    await db.user.update({
      where: { id: user.id },
      data: { roleId: user.roleId },
    });
  }
});

it("rejects reverse application and portfolio mapping moves in PostgreSQL", async () => {
  const f = await fixture();
  await demand.create(f.user.actor, f.input, randomUUID());
  const growth = await db.segment.findFirstOrThrow({
    where: { name: "Growth" },
  });
  await expect(
    db.application.update({
      where: { id: f.app.id },
      data: { segmentId: growth.id },
    }),
  ).rejects.toThrow();
  await expect(
    db.demandPortfolio.update({
      where: { id: f.portfolio.id },
      data: { segmentId: growth.id },
    }),
  ).rejects.toThrow();
  expect(
    (await db.application.findUniqueOrThrow({ where: { id: f.app.id } }))
      .segmentId,
  ).toBe(insuranceId);
});
