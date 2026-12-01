/** Project every capacity HTTP response through an explicit recursive allowlist. Frozen ORM baselines remain private. */
import { z } from "zod";
const CapacityAssignment = z.object({
  id: z.string(),
  snapshotId: z.string(),
  demandId: z.string(),
  fte: z.string(),
});
const CapacityTeam = z.object({
  id: z.string(),
  name: z.string(),
  portfolioId: z.string(),
  active: z.boolean(),
});
const CapacityPortfolio = z.object({
  id: z.string(),
  name: z.string(),
  segmentId: z.string(),
  teams: z.array(CapacityTeam),
});
const CapacitySnapshot = z.object({
  providerCohort: z.string().nullable(),
  providerVersion: z.number(),
  providerObservedAt: z.string(),
  id: z.string(),
  segmentId: z.string(),
  applicationId: z.string().nullable(),
  portfolioId: z.string(),
  squadId: z.string(),
  skill: z.string(),
  source: z.string(),
  sourceKey: z.string(),
  stagingId: z.string().nullable(),
  availableFte: z.string(),
  committedFte: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  simulated: z.boolean(),
  provenance: z.string(),
  version: z.number(),
  createdAt: z.string(),
  assignments: z.array(CapacityAssignment),
});
const CapacitySnapshotInventory = z.object({
  providerCohort: z.string().nullable(),
  providerVersion: z.number(),
  providerObservedAt: z.string(),
  id: z.string(),
  segmentId: z.string(),
  applicationId: z.string().nullable(),
  portfolioId: z.string(),
  squadId: z.string(),
  skill: z.string(),
  source: z.string(),
  sourceKey: z.string(),
  stagingId: z.string().nullable(),
  availableFte: z.string(),
  committedFte: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  simulated: z.boolean(),
  provenance: z.string(),
  version: z.number(),
  createdAt: z.string(),
  assignments: z.array(CapacityAssignment),
  portfolio: z.object({
    id: z.string(),
    name: z.string(),
    segmentId: z.string(),
  }),
  squad: CapacityTeam,
});
const CapacitySummary = z.object({
  availableFte: z.string(),
  committedFte: z.string(),
  uncommittedFte: z.string(),
  overCapacityFte: z.string(),
  shortageFte: z.string(),
  utilization: z.string().nullable(),
  status: z.enum(["Available", "Unavailable"] as [string, ...string[]]),
  reason: z.string(),
  window: z.object({ from: z.string(), to: z.string() }),
  totalDemandFte: z.string(),
  skillCoverage: z.string().nullable(),
  skills: z.array(
    z.object({
      skill: z.string(),
      requestedFte: z.string(),
      availableFte: z.string(),
      fulfilledFte: z.string(),
      shortageFte: z.string(),
    }),
  ),
  portfolios: z.array(
    z.object({
      availableFte: z.string(),
      committedFte: z.string(),
      uncommittedFte: z.string(),
      overCapacityFte: z.string(),
      shortageFte: z.string(),
      utilization: z.string().nullable(),
      id: z.string(),
      name: z.string(),
      demandFte: z.string(),
    }),
  ),
  atRisk: z.array(
    z.object({
      id: z.string(),
      initiativeName: z.string(),
      portfolio: z.string(),
      targetGoLiveDate: z.string(),
      riskLevel: z.enum(["Low", "Medium", "High"] as [string, ...string[]]),
      reasonCodes: z.array(z.string()),
    }),
  ),
  atRiskCount: z.number(),
  provenance: z.array(
    z.object({
      id: z.string(),
      source: z.string(),
      simulated: z.boolean(),
      provenance: z.string(),
    }),
  ),
  recommendations: z.object({
    simulated: z.literal(true),
    confidence: z.string(),
    narrative: z.string(),
    items: z.array(z.string()),
  }),
});
const CapacityForecast = z.object({
  points: z.array(
    z.object({
      month: z.string(),
      actualCapacityFte: z.string().nullable(),
      actualDemandFte: z.string(),
      forecastCapacityFte: z.string(),
      lowerFte: z.string(),
      upperFte: z.string(),
      simulated: z.boolean(),
    }),
  ),
  simulated: z.boolean(),
  provenance: z.string(),
  confidence: z.string(),
});
const CapacityEvaluation = z.object({
  simulated: z.boolean(),
  actualsUnchanged: z.boolean(),
  provenance: z.string(),
  before: CapacitySummary,
  after: CapacitySummary,
  comparison: z.array(
    z.object({ id: z.string(), beforeFte: z.string(), afterFte: z.string() }),
  ),
});
const CapacityScenario = z.object({
  id: z.string(),
  name: z.string(),
  segmentId: z.string(),
  applicationId: z.string().nullable(),
  transfers: z.array(
    z.object({
      fromSnapshotId: z.string(),
      toSnapshotId: z.string(),
      fte: z.string(),
    }),
  ),
  evaluation: CapacityEvaluation.nullable(),
  reason: z.string(),
  version: z.number(),
  simulated: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
const CapacityScenarioList = z.object({
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
  items: z.array(CapacityScenario),
});
const CapacitySnapshotList = z.object({
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
  items: z.array(CapacitySnapshotInventory),
  choices: z.array(CapacityPortfolio),
  segments: z.array(z.object({ id: z.string(), name: z.string() })),
  applications: z.array(
    z.object({ id: z.string(), name: z.string(), segmentId: z.string() }),
  ),
  demands: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      portfolioId: z.string(),
      applicationId: z.string().nullable(),
      committedFte: z.string(),
    }),
  ),
  skills: z.array(z.string()),
  actions: z.object({ create: z.boolean(), edit: z.boolean() }),
});
/** Strip undocumented fields recursively and validate the public transport contract. */
export function projectResponse(action: string, result: unknown) {
  const schemas: Record<string, z.ZodTypeAny> = {
    list: CapacitySnapshotList,
    create: CapacitySnapshot,
    summary: CapacitySummary,
    forecast: CapacityForecast,
    scenarios: CapacityScenarioList,
    scenarioDetail: CapacityScenario,
    createScenario: CapacityScenario,
    evaluate: CapacityScenario,
  };
  return schemas[action].parse(JSON.parse(JSON.stringify(result)));
}
