/** Validate repository contracts without accepting fabricated traceability or execution results. */
import { z } from "zod";
export const uuid = z.string().uuid();
const text = z.string().trim().min(1).max(200);
const strings = z.array(text).max(50);
export const assetTypes = [
  "ManualTestCase",
  "AutomatedTestCase",
  "RegressionSuite",
  "SmokeSuite",
  "SanitySuite",
  "ApiTest",
  "PerformanceTest",
  "SecurityTest",
  "AccessibilityTest",
  "EndToEndTest",
  "ComponentTest",
  "SyntheticMonitoringTest",
  "AiGeneratedTest",
] as const;
export const testingTypes = [
  "Functional",
  "EndToEnd",
  "Negative",
  "Performance",
  "Regression",
  "Security",
  "Smoke",
  "Other",
  "NotTagged",
  "Accessibility",
  "API",
  "Component",
  "Sanity",
] as const;
export const testSchema = z
  .object({
    code: text,
    name: text,
    type: z.enum(assetTypes),
    testingType: z.enum(testingTypes),
    applicationId: uuid,
    ownerId: uuid,
    priority: z.enum(["High", "Medium", "Low"]),
    status: z.enum(["Draft", "Active"]),
    automationStatus: z.enum([
      "Automated",
      "Manual",
      "NotRequired",
      "NotFeasible",
    ]),
    framework: z.string().trim().max(200),
    coverageArea: text,
    portfolio: text,
    project: text,
    tags: strings,
    evidenceRequirements: strings,
    linkedRequirementId: uuid.nullable(),
    linkedStoryId: uuid.nullable(),
    linkedReleaseId: uuid.nullable(),
  })
  .strict();
export const suiteSchema = z
  .object({
    code: text,
    name: text,
    type: z.enum(["RegressionSuite", "SmokeSuite", "SanitySuite"]),
    applicationId: uuid,
    ownerId: uuid,
    testIds: z
      .array(uuid)
      .max(100)
      .refine((v) => new Set(v).size === v.length, "Duplicate tests"),
    executionFrequency: z.enum([
      "OnDemand",
      "Daily",
      "Weekly",
      "PerBuild",
      "PerRelease",
    ]),
    environmentRequirements: strings,
    testDataRequirements: strings,
    linkedReleaseIds: z.array(uuid).max(100).refine(v=>new Set(v).size===v.length,"Duplicate releases"),
  })
  .strict();
export const testPatch = testSchema
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Submit a changed field");
export const suitePatch = suiteSchema
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Submit a changed field");
export const actionSchema = z
  .object({ version: z.number().int().positive(), reason: text })
  .strict();
export const cloneSchema = actionSchema
  .extend({ code: text, name: text })
  .strict();
export const importSchema = z
  .object({ items: z.array(testSchema).min(1).max(50) })
  .strict();
const integer = z.string().regex(/^\d+$/).transform(Number);
export const listSchema = z
  .object({
    q: z.string().trim().max(200).optional(),
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    ownerId: uuid.optional(),
    type: z.enum(assetTypes).optional(),
    testingType: z.enum(testingTypes).optional(),
    status: z.enum(["Draft", "Active", "Retired"]).optional(),
    automationStatus: z
      .enum(["Automated", "Manual", "NotRequired", "NotFeasible"])
      .optional(),
    portfolio: text.optional(),
    project: text.optional(),
    startDate: z.string().datetime().optional(),
    endDate: z.string().datetime().optional(),
    page: integer.pipe(z.number().int().min(1)).default("1"),
    pageSize: integer.pipe(z.number().int().min(1).max(100)).default("20"),
    sort: z.enum(["name", "code", "updatedAt"]).default("name"),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict()
  .refine(
    (v) => !v.startDate || !v.endDate || v.startDate <= v.endDate,
    "Invalid date range",
  );
export type TestInput = z.infer<typeof testSchema>;
export type SuiteInput = z.infer<typeof suiteSchema>;
