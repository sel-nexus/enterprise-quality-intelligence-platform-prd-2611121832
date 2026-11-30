/** Validate bounded release configuration and fixed measured rule identifiers. */
import { z } from "zod";
export const uuid = z.string().uuid();
const text = z.string().trim().min(1).max(200);
export const names = [
  "Test Planning Complete",
  "Test Repository Coverage Met",
  "Manual Testing Complete",
  "Automation Execution Complete",
  "Regression Testing Complete",
  "Unit Test Coverage Met",
  "Code Quality Passed",
  "Security Scan Passed",
  "Performance Testing Complete",
  "Accessibility Testing Complete",
  "Defect Threshold Met",
  "Environment Readiness Confirmed",
  "Test Data Readiness Confirmed",
  "Required Evidence Attached",
  "Required Approvals Completed",
  "Post Deployment Monitoring Enabled",
] as const;
export const rules = [
  "planning",
  "coverage",
  "manual",
  "automation",
  "regression",
  "unit",
  "codeQuality",
  "security",
  "performance",
  "accessibility",
  "defects",
  "environment",
  "data",
  "evidence",
  "approvals",
  "monitoring",
] as const;
export const ids = z
  .array(uuid)
  .max(100)
  .refine((v) => new Set(v).size === v.length, "Duplicate relationship");
export const fields = z
  .object({
    code: text,
    name: text,
    applicationId: uuid,
    segmentId: uuid,
    ownerId: uuid,
    qeOwnerId: uuid,
    releaseDate: z.string().datetime({ offset: true }),
    releaseType: z
      .enum(["Standard", "Emergency", "Major", "Minor"])
      .default("Standard"),
    description: z.string().max(2000).default(""),
    requiredApprovals: z.number().int().min(0).max(100).default(1),
    suiteIds: ids.default([]),
  })
  .strict();
export const patchSchema = fields
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Provide a change");
export const versionSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
export const gateFields = z
  .object({
    releaseId: uuid,
    name: z.enum(names),
    rule: z.enum(rules),
    component: z.enum(["Business", "Technical", "Quality", "Operational"]),
    weight: z.number().finite().positive().max(100),
    passThreshold: z.number().finite().min(0).max(100),
    warningThreshold: z.number().finite().min(0).max(100),
    mandatory: z.boolean(),
    applicable: z.boolean(),
    waiverEligible: z.boolean(),
    provenance: text,
  })
  .strict();
/** Enforce threshold ordering and prevent remapping a gate to unrelated evidence. */
export function validGate(v: z.infer<typeof gateFields>) {
  return (
    v.warningThreshold <= v.passThreshold &&
    rules[names.indexOf(v.name)] === v.rule
  );
}
export const gateSchema = gateFields.refine(
  validGate,
  "Rule must match gate and warning threshold must not exceed pass threshold",
);
export const gatePatch = gateFields
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Provide a change");
export const filters = z
  .object({
    q: z.string().max(200).optional(),
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    releaseId: uuid.optional(),
    recommendation: z
      .enum([
        "Ready",
        "Ready with Risk",
        "Not Ready",
        "Blocked",
        "Waiver Required",
      ])
      .optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(["name", "releaseDate", "updatedAt"]).default("updatedAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

/** Reject irrelevant release filters and parse literal configured booleans. */
const configuredBoolean = z
  .enum(["true", "false"])
  .transform((v) => v === "true");
export const gateFilters = z
  .object({
    q: z.string().max(200).optional(),
    releaseId: uuid.optional(),
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    name: z.enum(names).optional(),
    rule: z.enum(rules).optional(),
    component: gateFields.shape.component.optional(),
    mandatory: configuredBoolean.optional(),
    applicable: configuredBoolean.optional(),
    waiverEligible: configuredBoolean.optional(),
    page: filters.shape.page,
    pageSize: filters.shape.pageSize,
    sort: z.enum(["name", "updatedAt", "weight"]).default("name"),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict();
