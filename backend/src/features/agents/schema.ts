/** Bound untrusted prompt data and allowlist simulation capabilities and policy controls. */
import { z } from "zod";
export const capabilities = [
  "Natural Language Search",
  "Ask EQIP",
  "Release Risk Prediction",
  "Defect Escape Prediction",
  "Regression Risk Prediction",
  "Test Coverage Gap Detection",
  "Duplicate Test Detection",
  "Flaky Test Detection",
  "Root Cause Analysis",
  "Executive Summary Generation",
  "Recommended Next Actions",
  "Test Optimization Recommendations",
  "Automation Candidate Recommendations",
  "Production Risk Forecasting",
] as const;
export const catalog = [
  [
    "Planning & Design Agent",
    "Review recorded requirements and planning context",
  ],
  ["Test Case Generation Agent", "Propose a draft test for human acceptance"],
  [
    "Execution Agent",
    "Analyze recorded execution outcomes without running domain actions",
  ],
  [
    "Autonomous Exploration Test Agent",
    "Discover deterministic synthetic coverage candidates; no browser exploration",
  ],
  ["Critic Agent", "Assess policy, evidence and confidence limitations"],
  ["Test Data Agent", "Analyze recorded data readiness without provisioning"],
  ["Quality Intelligence Agent", "Summarize scoped quality facts"],
  [
    "Release Readiness Agent",
    "Advise on recorded release risks, never certify",
  ],
] as const;
export const id = z.string().uuid();
export const version = z.number().int().positive();
/** Mask government and insurance identifiers before persistence, not just rendering. */
export function mask(value: string): string {
  return value
    .replace(/\b\d{3}-\d{2}-(\d{4})\b/g, "***-**-$1")
    .replace(/\b\d{9,19}\b/g, (x) => "****" + x.slice(-4))
    .replace(
      /\b[1-9][A-Z][A-Z0-9]\d[A-Z][A-Z0-9]\d[A-Z]{2}\d{2}\b/gi,
      (x) => "****" + x.slice(-4),
    )
    .replace(
      /\b((?:account|member|insurance|medicare|mbi)\s*(?:id|number|#)?\s*[:=]\s*)[a-z0-9-]{5,30}\b/gi,
      (_, label: string) => label + "[MASKED]",
    );
}
export const prompt = z
  .string()
  .trim()
  .min(3)
  .max(2000)
  .refine(
    (x) => !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(x),
    "Control characters forbidden",
  )
  .refine(
    (x) =>
      !/(ignore\s+(all\s+)?(previous|prior|system)|system\s*prompt|<\/?(?:script|system)|execute\s+(?:shell|sql|code)|reveal\s+(?:secret|password)|bypass\s+(?:policy|approval))/i.test(
        x,
      ),
    "Prompt injection pattern rejected",
  )
  .transform(mask);
export const agentCreate = z
  .object({
    code: z.string().trim().min(3).max(60),
    name: z.string().trim().min(3).max(100).transform(mask),
    type: z.enum(catalog.map((x) => x[0]) as unknown as [string, ...string[]]),
    purpose: z.string().trim().min(3).max(300).transform(mask),
    applicationId: id,
    status: z.enum(["Active", "Idle", "Learning", "Disabled"]).default("Idle"),
    confidenceThreshold: z.number().min(0).max(1).default(0.75),
  })
  .strict();
export const agentPatch = agentCreate
  .omit({ code: true, applicationId: true })
  .partial()
  .extend({ version })
  .strict();
export const promptCreate = z
  .object({ agentId: id, version, content: prompt, reason: prompt })
  .strict();
export const runCreate = z
  .object({
    agentId: id,
    applicationId: id,
    capability: z.enum(capabilities),
    prompt,
    version,
    promptVersionId: id.optional(),
  })
  .strict();
export const review = z
  .object({
    version,
    decision: z.enum(["Accepted", "Rejected", "Escalated"]),
    reason: prompt,
  })
  .strict();
export const filters = z
  .object({
    q: z.string().max(100).optional(),
    type: z.string().max(100).optional(),
    status: z.string().max(30).optional(),
    applicationId: id.optional(),
    segmentId: id.optional(),
    agentId: id.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

/** Describe immutable simulated evidence projections shared by the API service. */
export interface AgentFindingDTO {
  reasonCode: string;
  recordIds: string[];
  description: string;
}
export interface AgentRatioDTO {
  value: number | null;
  numerator: number;
  denominator: number;
}
export interface AgentComplianceRatioDTO extends AgentRatioDTO {
  formula: string;
  provenance: string;
}
export interface AgentOutputDTO {
  label: string;
  algorithmVersion: number;
  capability: string;
  facts: {
    tests: number;
    requirements: number;
    defects: number;
    executions: number;
    releases: number;
    datasets: number;
    deployments: number;
  };
  findings: AgentFindingDTO[];
  confidence: number;
  summary: string;
  limitations: string[];
}

/** Retain exact persisted scalar run fields without duplicating generated schema types. */
export type AgentRunDTO = import("@prisma/client").AgentRun;
/** Retain exact persisted human decision and immutable proposal fields. */
export type RecommendationDTO = import("@prisma/client").Recommendation;
/** Retain exact separately identifiable explanatory policy finding fields. */
export type CriticFindingDTO = import("@prisma/client").CriticFinding;
/** Retain the independent immutable deterministic critic execution identity and result. */
export type AgentCriticRunDTO = import("@prisma/client").AgentCriticRun;
/** Infer the complete metric response from its single repository implementation. */
export type AgentMetricsDTO = Awaited<
  ReturnType<typeof import("./repository").metrics>
>;
