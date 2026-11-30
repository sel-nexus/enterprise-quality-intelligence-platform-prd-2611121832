/** Validate explicit procedure policy and routed human review requests. */
import { z } from "zod";
export const uuid = z.string().uuid();
const text = z.string().trim().min(1).max(200);
const narrative = z.string().trim().min(1).max(4000);
const strings = z
  .array(text)
  .max(100)
  .refine((x) => new Set(x).size === x.length, "Duplicate value");
export const kinds = [
  "procedures",
  "approvals",
  "waivers",
  "risk-acceptances",
  "policy-exceptions",
] as const;
export type Kind = (typeof kinds)[number];
export const scopeFields = {
  segmentId: uuid,
  applicationId: uuid.nullable().default(null),
  releaseId: uuid.nullable().default(null),
};
export const procedure = z
  .object({
    ...scopeFields,
    code: text,
    name: text,
    description: narrative,
    ownerId: uuid,
    weight: z.number().positive().max(100).default(1),
    component: z
      .enum(["Business", "Technical", "Quality", "Operational"])
      .default("Quality"),
    provenance: text.default("Inferred equal-weight governance baseline"),
    requiredApplicability: z.boolean().default(true),
    requiredEvidence: strings.default([]),
    requiredApproval: z.boolean().default(true),
    applicableTestTypes: strings.default([]),
    applicableReleaseTypes: strings.default([]),
    complianceRule: z.enum([
      "EvidenceAndApproval",
      "Evidence",
      "Approval",
      "Framework",
      "Tool",
    ]),
    frameworks: strings.default([]),
    tools: strings.default([]),
    status: z.enum(["Active", "Retired"]).default("Active"),
  })
  .strict();
export const request = z
  .object({
    ...scopeFields,
    code: text,
    name: text,
    justification: narrative,
    procedureId: uuid.nullable().default(null),
    reviewerId: uuid,
    expiresAt: z.string().datetime({ offset: true }),
    evidenceIds: z
      .array(uuid)
      .max(100)
      .refine((x) => new Set(x).size === x.length, "Duplicate evidence")
      .default([]),
  })
  .strict();
export const waiver = request.extend({
  gateId: uuid,
  gateVersion: z.number().int().positive(),
});
export const risk = request.extend({
  riskRating: z.enum(["Low", "Medium", "High", "Critical"]),
  mitigation: narrative,
});
export const exception = request.extend({
  policy: text,
  compensatingControls: narrative,
});
export const decision = z
  .object({
    decision: z.enum(["Approved", "Rejected"]),
    reason: narrative,
    version: z.number().int().positive(),
  })
  .strict();
export const evidence = z
  .object({
    evidenceId: uuid,
    version: z.number().int().positive(),
    reason: narrative,
  })
  .strict();
export const filters = z
  .object({
    q: z.string().max(200).optional(),
    segmentId: uuid.optional(),
    applicationId: uuid.optional(),
    releaseId: uuid.optional(),
    procedureId: uuid.optional(),
    ownerId: uuid.optional(),
    status: z
      .enum([
        "Active",
        "Retired",
        "Pending",
        "Approved",
        "Rejected",
        "Withdrawn",
        "Expired",
      ])
      .optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(["name", "createdAt", "updatedAt"]).default("updatedAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
/** Select only the named business record's schema. */
export function fields(kind: Kind) {
  switch (kind) {
    case "procedures":
      return procedure;
    case "waivers":
      return waiver;
    case "risk-acceptances":
      return risk;
    case "policy-exceptions":
      return exception;
    default:
      return request;
  }
}

/** Select requirements from the allowlisted policy, never evaluate user expressions. */
export function policy(rule: string, requiredApproval: boolean) {
  const rules = {
    EvidenceAndApproval: {
      evidence: true,
      approval: requiredApproval,
      framework: false,
      tool: false,
    },
    Evidence: {
      evidence: true,
      approval: false,
      framework: false,
      tool: false,
    },
    Approval: {
      evidence: false,
      approval: requiredApproval,
      framework: false,
      tool: false,
    },
    Framework: {
      evidence: false,
      approval: requiredApproval,
      framework: true,
      tool: false,
    },
    Tool: {
      evidence: false,
      approval: requiredApproval,
      framework: false,
      tool: true,
    },
  };
  if (!(rule in rules))
    throw new Error("Unsupported persisted compliance policy");
  return rules[rule as keyof typeof rules];
}
