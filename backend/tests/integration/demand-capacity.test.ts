/** Trace approved demand through actual capacity, scenario and controlled export. */
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../../src/db/client";
import { insuranceId } from "../../prisma/seed";
import { config } from "../../src/config";
import { login, resolveSession } from "../../src/features/identity/service";
import * as demand from "../../src/features/demand/service";
import * as governance from "../../src/features/governance/service";
import * as capacity from "../../src/features/capacity/service";
import * as reporting from "../../src/features/reporting/service";
import * as integrations from "../../src/features/integrations/service";

/** Authenticate through real persisted sessions. */
async function actor(email = "admin@eqip.example") {
  const auth = await login({ email, password: config.DEV_PASSWORD }, undefined, randomUUID());
  return (await resolveSession(auth.token)).actor;
}

it("connects routed approval, funded demand, capacity and safe report state", async () => {
  const requester = await actor();
  const portfolio = await db.demandPortfolio.findFirstOrThrow({ where: { name: "Insurance", segmentId: insuranceId }, include: { teams: true } });
  const application = await db.application.create({ data: { code: randomUUID(), name: "Demand chain", segmentId: insuranceId } });
  const now = Date.now();
  let row = await demand.create(requester, { initiativeName: randomUUID(), requestType: "Test Automation Request", segmentId: insuranceId, portfolioId: portfolio.id, applicationId: application.id, businessPriority: "High", riskLevel: "Medium", requestedDate: new Date(now).toISOString(), targetGoLiveDate: new Date(now + 30 * 86400000).toISOString(), estimatedFte: "2", expectedValue: "Synthetic chain verification", skillRequirements: ["API"] }, randomUUID());
  row = await demand.transition(requester, row.id, { version: row.version, status: "In Review", reason: "Triage complete" }, randomUUID());
  row = await demand.transition(requester, row.id, { version: row.version, status: "Queued", reason: "Prioritized" }, randomUUID());
  row = await demand.requestApproval(requester, row.id, { version: row.version, reason: "Funding review" }, randomUUID());
  const approval = row.approvals[0];
  await expect(governance.decide(requester, "approvals", approval.id, { version: approval.version, decision: "Approved", reason: "Self review forbidden" }, randomUUID())).rejects.toMatchObject({ status: 403 });
  const reviewer = await actor("reviewer@eqip.example");
  await governance.decide(reviewer, "approvals", approval.id, { version: approval.version, decision: "Approved", reason: "Independent funding review" }, randomUUID());
  row = await demand.detail(requester, row.id);
  expect(row.status).toBe("Approved");
  row = await demand.transition(requester, row.id, { version: row.version, status: "In Progress", reason: "Funded assignment", ownerId: requester.userId, teamId: portfolio.teams[0].id, funded: true, committedFte: "1" }, randomUUID());
  const snapshot = await capacity.create(requester, { segmentId: insuranceId, applicationId: application.id, portfolioId: portfolio.id, squadId: portfolio.teams[0].id, skill: "API", availableFte: "2", committedFte: "1", periodStart: new Date(now - 86400000).toISOString(), periodEnd: new Date(now + 40 * 86400000).toISOString(), provenance: "Synthetic integration capacity", assignments: [{ demandId: row.id, fte: "1" }] }, randomUUID());
  const destinationSquad = await db.demandTeam.create({ data: { name: `Scenario destination ${randomUUID()}`, portfolioId: portfolio.id } });
  const destination = await capacity.create(requester, { segmentId: insuranceId, applicationId: application.id, portfolioId: portfolio.id, squadId: destinationSquad.id, skill: "API", availableFte: "0", committedFte: "0", periodStart: new Date(now - 86400000).toISOString(), periodEnd: new Date(now + 40 * 86400000).toISOString(), provenance: "Scenario destination" }, randomUUID());
  const scenario = await capacity.createScenario(requester, { name: "Conserved transfer", segmentId: insuranceId, applicationId: application.id, reason: "Verify what-if only", transfers: [{ fromSnapshotId: snapshot.id, toSnapshotId: destination.id, fte: "0.5" }] }, randomUUID());
  const comparison = await capacity.evaluate(requester, scenario.id, { version: scenario.version }, randomUUID());
  const evaluated = JSON.parse(JSON.stringify(comparison.evaluation));
  expect(evaluated).toMatchObject({ simulated: true, actualsUnchanged: true, before: { availableFte: "2.00", committedFte: "1.00", totalDemandFte: "2.00" }, after: { availableFte: "2.00", committedFte: "1.00", totalDemandFte: "2.00" } });
  expect(evaluated.comparison).toHaveLength(2);
  expect(evaluated.comparison).toEqual(expect.arrayContaining([{ id: snapshot.id, beforeFte: "2.00", afterFte: "1.50" }, { id: destination.id, beforeFte: "0.00", afterFte: "0.50" }]));
  expect(await db.capacitySnapshot.findMany({ where: { id: { in: [snapshot.id, destination.id] } }, orderBy: { id: "asc" }, include: { assignments: true } })).toEqual([snapshot, destination].sort((a, b) => a.id.localeCompare(b.id)));
  expect((await db.demand.findUniqueOrThrow({ where: { id: row.id } })).committedFte.toFixed(2)).toBe("1.00");
  const forecast = await capacity.forecast(requester, { applicationId: application.id });
  expect(forecast.points).toHaveLength(12);
  expect(forecast.simulated).toBe(true);
  const summary = await demand.summary(requester, { applicationId: application.id });
  expect(summary).toMatchObject({ totalFte: "2.00", committedFte: "1.00" });
  expect(summary.pipeline).toContainEqual({ name: "Approved/Funded", count: 1, fte: "2.00", percentage: "100.00" });
  const queued = await reporting.submit(requester, { category: "demand-capacity", format: "csv", filters: { applicationId: application.id } });
  const exportJob = await reporting.claim(randomUUID());
  expect(exportJob?.id).toBe(queued.id);
  await reporting.run(exportJob!);
  const downloaded = await reporting.download(requester, queued.id);
  expect(downloaded.format).toBe("csv");
  expect(downloaded.bytes.toString("utf8")).toContain("Humana Internal Use Only");
  expect(downloaded.bytes.length).toBeGreaterThan(0);
  for (const source of ["Workday", "Fieldglass"]) {
    const provider = await db.integration.findUniqueOrThrow({ where: { name: source } });
    const sourcePortfolio = await db.demandPortfolio.findFirstOrThrow({ where: { segmentId: provider.segmentId } });
    const teamName = source === "Workday" ? "Employee" : "Contractor";
    const sourceSquad = await db.demandTeam.findFirst({ where: { portfolioId: sourcePortfolio.id, name: teamName, active: true } }) ?? await db.demandTeam.create({ data: { name: teamName, portfolioId: sourcePortfolio.id } });
    const sync = await integrations.sync(requester, provider.id, { version: provider.version }, randomUUID());
    const claimed = await db.integrationJob.update({ where: { id: sync.jobId }, data: { status: "Running", workerId: "integration-chain", leaseUntil: new Date(Date.now() + 60000), attempts: { increment: 1 }, startedAt: new Date() } });
    await integrations.run(claimed);
    const persisted = await db.syncRecord.findFirstOrThrow({ where: { jobId: sync.jobId } });
    expect(persisted.status).toBe("Succeeded");
    const staged = await db.integrationCapacitySnapshot.findFirstOrThrow({ where: { syncRecordId: persisted.id } });
    expect(staged.source).toBe(source);
    expect(staged.status).toBe("Processed");
    expect(staged.availableFte.toFixed(2)).toBe("5.00");
    expect(staged.committedFte.toFixed(2)).toBe("3.00");
    const converted = await db.capacitySnapshot.findMany({ where: { stagingId: staged.id } });
    expect(converted).toHaveLength(1);
    const actual = converted[0];
    expect(actual).toMatchObject({ source, stagingId: staged.id, sourceKey: `sync:${staged.id}`, segmentId: provider.segmentId, applicationId: provider.applicationId, portfolioId: sourcePortfolio.id, squadId: sourceSquad.id, skill: "Quality Engineering", periodStart: staged.periodStart, periodEnd: staged.periodEnd, simulated: true, providerObservedAt: claimed.createdAt, providerCohort: [source, provider.segmentId, provider.applicationId ?? "segment", teamName, sourcePortfolio.id, sourceSquad.id].join(":") });
    expect(actual.availableFte.toFixed(2)).toBe("5.00");
    expect(actual.committedFte.toFixed(2)).toBe("3.00");
    const sourceFilters = { segmentId: provider.segmentId, portfolioId: sourcePortfolio.id, squadId: sourceSquad.id, skill: staged.skill, from: staged.periodStart.toISOString(), to: staged.periodEnd.toISOString() };
    const sourceForecast = await capacity.forecast(requester, sourceFilters);
    expect(sourceForecast.points).toHaveLength(12);
    expect(sourceForecast.points[0]).toMatchObject({ month: staged.periodStart.toISOString(), actualCapacityFte: "5.00", forecastCapacityFte: "5.00", lowerFte: "4.00", upperFte: "6.00", simulated: true });
    const sourceSummary = await capacity.summary(requester, sourceFilters);
    expect(sourceSummary).toMatchObject({ status: "Available", availableFte: "5.00", committedFte: "3.00", uncommittedFte: "2.00", utilization: "60.00" });
    expect(sourceSummary.provenance).toContainEqual(expect.objectContaining({ id: actual.id, source, simulated: true }));
    const sourceReport = await reporting.read(requester, "demand-capacity", { segmentId: provider.segmentId, ...(provider.applicationId ? { applicationId: provider.applicationId } : {}), from: staged.periodStart.toISOString(), to: staged.periodEnd.toISOString(), inventoryKind: "capacity", pageSize: 100 });
    expect(sourceReport.items).toContainEqual(expect.objectContaining({ id: actual.id, kind: "Capacity", source, segmentId: provider.segmentId, applicationId: provider.applicationId ?? "Unavailable", availableFte: "5", committedFte: "3", providerCohort: reporting.mask(actual.providerCohort) }));
  }
  const report = await reporting.read(requester, "demand-capacity", { applicationId: application.id });
  expect(report.items).toContainEqual(expect.objectContaining({ id: row.id, kind: "Demand", applicationId: application.id, committedFte: "1" }));
  expect(report.items).toContainEqual(expect.objectContaining({ id: snapshot.id, kind: "Capacity", applicationId: application.id, availableFte: "2", committedFte: "1" }));
  expect((await db.demand.findUniqueOrThrow({ where: { id: row.id } })).committedFte.toFixed(2)).toBe("1.00");
  expect((await db.capacitySnapshot.findUniqueOrThrow({ where: { id: snapshot.id } })).availableFte.toFixed(2)).toBe("2.00");
  expect(await db.notificationEvent.count({ where: { entityId: row.id } })).toBeGreaterThan(0);
});

it("rejects invalid upstream capacity while preserving unrelated demand and audit state", async () => {
  const requester = await actor();
  const before = await db.capacitySnapshot.count();
  const auditsBefore = await db.auditEvent.count();
  const demandBefore = await db.demand.count();
  await expect(capacity.create(requester, { segmentId: insuranceId, applicationId: randomUUID(), portfolioId: randomUUID(), squadId: randomUUID(), skill: "API", availableFte: "1", committedFte: "0", periodStart: new Date().toISOString(), periodEnd: new Date(Date.now() + 86400000).toISOString(), provenance: "Rejected fixture" }, randomUUID())).rejects.toMatchObject({ status: 422, code: "INVALID_MAPPING" });
  expect(await db.capacitySnapshot.count()).toBe(before);
  expect(await db.auditEvent.count()).toBe(auditsBefore);
  expect(await db.demand.count()).toBe(demandBefore);
});
