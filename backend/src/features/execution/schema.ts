/** Validate deterministic simulation inputs and inert, bounded artifact references. */
import { z } from "zod";
import { config } from "../../config";
export const uuid = z.string().uuid();
export const text = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => !/[<>\x00-\x08]/.test(v), "Use plain text, not markup");
/** Accept only HTTPS on explicitly configured evidence hosts; never fetch references. */
export function safeReference(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      !url.search &&
      config.EVIDENCE_HOSTS.split(",").includes(url.hostname) &&
      !/%|\\|\.\./.test(value) &&
      /^\/[a-zA-Z0-9/_\-.]*$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}
export const reference = z
  .string()
  .max(1000)
  .refine(
    safeReference,
    "Use an approved HTTPS artifact reference without query, credentials or traversal",
  );
export const scenario = z.enum([
  "passed",
  "failed",
  "blocked",
  "flaky",
  "retryOnce",
  "runnerFailure",
]);
export const createSchema = z
  .object({
    datasetIds: z.array(uuid).max(100).default([]).refine(v=>new Set(v).size===v.length,"Duplicate dataset"),
    suiteId: uuid,
    applicationId: uuid,
    scenario: scenario.default("passed"),
    triggerType: z.enum(["Manual", "Automated", "Pipeline"]).default("Manual"),
    browser: z
      .enum(["Chromium", "Firefox", "WebKit", "None"])
      .default("Chromium"),
    testingType: text.default("Functional"),
    businessUnit: text.default(""),
    vp: text.default(""),
    squad: text.default(""),
    pipelineReference: reference.nullable().default(null),
    buildNumber: text.refine((v) => v.length > 0).default("1"),
    commitId: text.default(""),
    description: text.default(""),
    buildSummaryReport: reference.nullable().default(null),
    releaseId: uuid.nullable().default(null),
    environmentId: uuid.nullable().default(null),
  })
  .strict();
export const versionSchema = z
  .object({
    version: z.number().int().positive(),
    scenario: scenario.optional(),
  })
  .strict();
export const analysisSchema = z
  .object({
    version: z.number().int().positive(),
    analysis: z.enum(["Not Started", "In Progress", "Root-caused"]),
    analysisNotes: text,
    defectId: uuid.nullable().optional(),
  })
  .strict();
export const evidenceSchema = z
  .object({
    executionId: uuid,
    resultId: uuid.nullable().default(null),
    version: z.number().int().positive(),
    kind: z.enum(["Logs", "Screenshot", "Video", "Report", "Other"]),
    requirement: text.nullable().default(null),
    reference,
    title: text.refine((v) => !!v),
    mediaType: z.enum([
      "text/plain",
      "image/png",
      "video/mp4",
      "application/pdf",
      "application/json",
    ]),
    checksum: z.string().regex(/^[a-f0-9]{64}$/),
    sizeBytes: z.number().int().min(1).max(100000000),
    releaseId: uuid.nullable().default(null),
    gateId: uuid.nullable().default(null),
    governanceId: z.null().optional(),
  })
  .strict();
export const filters = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    suiteId: uuid.optional(),
    q: text.optional(),
    businessUnit: text.optional(),
    vp: text.optional(),
    squad: text.optional(),
    status: z
      .enum(["Queued", "In Progress", "Passed", "Failed", "Blocked"])
      .optional(),
    startDate: z.string().datetime().optional(),
    endDate: z.string().datetime().optional(),
    sort: z.enum(["createdAt", "buildNumber", "status"]).default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict()
  .refine(
    (q) => !q.startDate || !q.endDate || q.startDate <= q.endDate,
    "Invalid date range",
  );
