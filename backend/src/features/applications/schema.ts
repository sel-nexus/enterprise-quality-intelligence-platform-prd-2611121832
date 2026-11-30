/** Validate inventory inputs strictly, including unavailable connected references. */
import { z } from "zod";
export const uuid = z.string().uuid();
const text = z.string().trim().max(200);
const score = z.number().int().min(0).max(100).nullable();
const link = z
  .string()
  .url()
  .max(1000)
  .refine((v) => /^https?:\/\//.test(v), "Use HTTP or HTTPS")
  .nullable();
const unavailable = z
  .array(uuid)
  .max(0, "Connected entity workspace is not available yet");
export const stages = ["Production", "UAT", "Pre-Prod", "Retiring"] as const;
export const assessments = [
  "NotAssessed",
  "Pass",
  "Warning",
  "Fail",
  "NotApplicable",
] as const;
export const applicationSchema = z
  .object({
    code: text.min(1),
    name: text.min(2),
    description: z.string().trim().max(4000),
    segmentId: uuid,
    productArea: text,
    businessCapability: text,
    businessOwnerId: uuid.nullable(),
    technologyOwnerId: uuid.nullable(),
    qeOwnerId: uuid.nullable(),
    criticality: z.enum(["High", "Medium", "Low"]),
    tier: z.enum(["Tier 1", "Tier 2", "Tier 3"]),
    lifecycleStage: z.enum(stages),
    lifecycleStatus: z.enum(["Active", "Inactive", "Retired"]),
    technologyStack: z.array(text.min(1)).max(30),
    apiServiceRefs: z.array(uuid).max(50),
    technologyRefs: z.array(uuid).max(50).optional(),
    dependencies: z.array(uuid).max(50),
    ownershipContacts: z.array(uuid).max(50),
    repositoryLink: link,
    pipelineLink: link,
    azureDevOpsProject: text.nullable(),
    qtestProject: text.nullable(),
    jiraAlignMapping: text.nullable(),
    environmentRefs: unavailable,
    testSuiteRefs: z.array(uuid).max(50).refine(v => new Set(v).size === v.length, "Duplicate suite references"),
    automationCoverage: score,
    unitTestCoverage: score,
    securityScanStatus: z.enum(assessments),
    performanceTestStatus: z.enum(assessments),
    accessibilityTestStatus: z.enum(assessments),
    productionMonitoringLink: link,
    qualityScore: score,
    applicationHealthScore: score,
  })
  .strict();
export const patchApplicationSchema = applicationSchema
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Submit a changed field");
export const segmentSchema = z.object({ name: text.min(2) }).strict();
export const patchSegmentSchema = segmentSchema
  .extend({ version: z.number().int().positive() })
  .strict();
export const deleteSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
const integer = z.string().regex(/^\d+$/).transform(Number);
export const listSchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    segmentId: uuid.optional(),
    applicationId: uuid.optional(),
    businessCapability: text.optional(),
    ownerId: uuid.optional(),
    lifecycleStage: z.enum(stages).optional(),
    criticality: z.enum(["High", "Medium", "Low"]).optional(),
    minQuality: integer.pipe(z.number().max(100)).optional(),
    maxQuality: integer.pipe(z.number().max(100)).optional(),
    insight: z
      .enum(["highCriticality", "production", "below70", "orphaned"])
      .optional(),
    page: integer.pipe(z.number().int().min(1).max(1000000)).default("1"),
    pageSize: integer.pipe(z.number().int().min(1).max(100)).default("20"),
    sort: z
      .enum([
        "name",
        "code",
        "updatedAt",
        "qualityScore",
        "criticality",
        "lifecycleStage",
      ])
      .default("name"),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict()
  .refine(
    (v) =>
      v.minQuality === undefined ||
      v.maxQuality === undefined ||
      v.minQuality <= v.maxQuality,
    "Invalid score range",
  );
export type ApplicationInput = z.infer<typeof applicationSchema>;
export type ListInput = z.infer<typeof listSchema>;
