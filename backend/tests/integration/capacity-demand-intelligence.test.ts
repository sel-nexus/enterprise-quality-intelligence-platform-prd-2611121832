/** Verify sync authority, demand home and persisted intelligence registry. Written, not executed in this assignment. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../../src/db/client";
import { config } from "../../src/config";
import { login, resolveSession } from "../../src/features/identity/service";
import * as capacity from "../../src/features/capacity/service";
import * as demand from "../../src/features/demand/service";
import * as intelligence from "../../src/features/intelligence/service";
it("demand home and real registry consume authoritative capacity without modifying actuals", async () => {
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const seedSegment = await db.segment.findFirstOrThrow({ where: { name: "Insurance" } });
  const application = await db.application.create({ data: { code: randomUUID(), name: "Capacity registry", segmentId: seedSegment.id } });
  const p = await db.demandPortfolio.findFirstOrThrow({
    where: { segmentId: application.segmentId },
    include: { teams: { where: { active: true } } },
  });
  const now = new Date(),
    from = new Date(+now - 86400000),
    to = new Date(+now + 40 * 86400000);
  const input = {
    segmentId: p.segmentId,
    applicationId: application.id,
    portfolioId: p.id,
    squadId: p.teams[0].id,
    skill: "Integration unique " + randomUUID(),
    availableFte: "1",
    committedFte: "0",
    periodStart: from.toISOString(),
    periodEnd: to.toISOString(),
    provenance: "Integration capacity evidence",
  };
  const actual = await capacity.create(actor, input, randomUUID());
  const record = await demand.create(
    actor,
    {
      initiativeName: "Cross-feature shortage",
      requestType: "Test Automation Request",
      segmentId: p.segmentId,
      applicationId: application.id,
      portfolioId: p.id,
      businessPriority: "High",
      riskLevel: "Low",
      requestedDate: now.toISOString(),
      targetGoLiveDate: new Date(+now + 86400000).toISOString(),
      estimatedFte: "20",
      expectedValue: "Verify real capacity gaps",
      skillRequirements: [input.skill],
    },
    randomUUID(),
  );
  const home = await demand.summary(actor, { applicationId: application.id });
  expect(home.atRisk.find((x) => x.id === record.id)?.riskReasons).toContain(
    "SKILL_SHORTAGE",
  );
  const dashboard = await intelligence.dashboard(actor, "application", {
    applicationId: application.id,
    startDate: from.toISOString(),
    endDate: now.toISOString(),
  });
  const metric = dashboard.metrics.find(
    (x) => x.key === "capacity_utilization",
  );
  expect(metric).toBeTruthy();
  expect(metric?.source).toBe("internal");
  expect(metric?.drilldown).toContain("/capacity");
  expect(
    await db.metricDefinition.count({
      where: {
        key: {
          in: [
            "capacity_utilization",
            "capacity_shortage",
            "skill_coverage",
            "capacity_at_risk_count",
          ],
        },
      },
    }),
  ).toBe(4);
  expect(
    (
      await db.capacitySnapshot.findUniqueOrThrow({ where: { id: actual.id } })
    ).availableFte.toFixed(2),
  ).toBe("1.00");
  await expect(intelligence.dashboard(actor, "application", {
    applicationId: application.id,
    productArea: "Unsupported capacity cohort",
    startDate: from.toISOString(),
    endDate: now.toISOString(),
  })).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
});

it("exposes capacity-derived Demand Home and registry values through the HTTP boundary", async () => {
  const { default: request } = await import("supertest");
  const { createApp } = await import("../../src/app");
  const app = createApp();
  const auth = await login(
    { email: "admin@eqip.example", password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  const actor = (await resolveSession(auth.token)).actor;
  const segment = await db.segment.create({ data: { name: randomUUID() } });
  const portfolio = await db.demandPortfolio.create({
    data: { name: "HTTP capacity", segmentId: segment.id },
  });
  const team = await db.demandTeam.create({
    data: { name: "QE", portfolioId: portfolio.id },
  });
  const application = await db.application.create({
    data: { code: randomUUID(), name: "HTTP capacity", segmentId: segment.id },
  });
  const now = new Date(),
    from = new Date(+now - 86400000),
    to = new Date(+now + 40 * 86400000);
  await capacity.create(
    actor,
    {
      segmentId: segment.id,
      applicationId: application.id,
      portfolioId: portfolio.id,
      squadId: team.id,
      skill: "API",
      availableFte: "2",
      committedFte: "1",
      periodStart: from.toISOString(),
      periodEnd: to.toISOString(),
      provenance: "HTTP evidence",
    },
    randomUUID(),
  );
  const d = await demand.create(
    actor,
    {
      initiativeName: "HTTP shortage",
      requestType: "Test Automation Request",
      segmentId: segment.id,
      applicationId: application.id,
      portfolioId: portfolio.id,
      businessPriority: "High",
      riskLevel: "Low",
      requestedDate: now.toISOString(),
      targetGoLiveDate: new Date(+now + 86400000).toISOString(),
      estimatedFte: "8",
      expectedValue: "Capacity API",
      skillRequirements: ["API"],
    },
    randomUUID(),
  );
  const get = (path: string) =>
    request(app)
      .get("/api/v1" + path)
      .set("Cookie", `eqip_session=${auth.token}`);
  const home = await get("/demand/summary?applicationId=" + application.id);
  expect(home.status).toBe(200);
  expect(
    home.body.atRisk.find((x: { id: string }) => x.id === d.id).riskReasons,
  ).toContain("SKILL_SHORTAGE");
  const definitions = await get("/metrics/definitions");
  expect(definitions.status).toBe(200);
  const dashboard = await get(
    `/intelligence/application?applicationId=${application.id}&startDate=${encodeURIComponent(from.toISOString())}&endDate=${encodeURIComponent(now.toISOString())}`,
  );
  expect(dashboard.status).toBe(200);
  for (const key of [
    "capacity_utilization",
    "capacity_shortage",
    "skill_coverage",
    "capacity_at_risk_count",
  ]) {
    const metric = dashboard.body.metrics.find(
      (x: { key: string }) => x.key === key,
    );
    expect(metric).toBeTruthy();
    if (key === "skill_coverage") {
      expect(metric.value).toBeNull();
      expect(metric.status).toBe("Unavailable");
    } else {
      expect(metric.source).toBe("internal");
    }
    expect(metric.drilldown).toContain("/capacity");
  }
  expect(
    dashboard.body.metrics.find(
      (x: { key: string }) => x.key === "capacity_utilization",
    ).value,
  ).toBe("50.000000");
});
