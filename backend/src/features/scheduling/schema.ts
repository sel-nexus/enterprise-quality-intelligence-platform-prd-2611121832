/** Validate bounded schedule contracts and explicit UTC instants. */
import { z } from "zod";
export const uuid = z.string().uuid();
const text = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[<>]/.test(v), "Plain text required");
export const instant = z
  .string()
  .datetime({ offset: true })
  .transform((v) => new Date(v));
export const timezone = z
  .string()
  .max(100)
  .refine((v) => {
    try {
      return (
        !/^[+-]/.test(v) &&
        !!new Intl.DateTimeFormat("en", { timeZone: v }).resolvedOptions()
          .timeZone
      );
    } catch {
      return false;
    }
  }, "Use an IANA time zone");
export const fields = z
  .object({
    name: text,
    applicationId: uuid,
    datasetIds: z.array(uuid).max(100).default([]).refine(v=>new Set(v).size===v.length,"Duplicate dataset"),
    suiteId: uuid,
    ownerId: uuid,
    environment: text,
    environmentId: uuid.nullable().default(null),
    frequency: z.enum(["Once", "Hourly", "Daily", "Weekly"]),
    timezone,
    startTime: instant,
    endTime: instant.nullable().default(null),
    triggerType: z.enum(["Automated", "Pipeline"]).default("Automated"),
    notificationRules: z
      .array(
        z.enum(["Completed", "Failed", "InApp", "Email", "Teams", "Slack"]),
      )
      .max(6)
      .default([])
      .refine(
        (v) => new Set(v).size === v.length,
        "Duplicate notification rule",
      ),
    failureHandling: z
      .enum(["Continue", "Pause", "Disable"])
      .default("Continue"),
    retryLimit: z.number().int().min(0).max(4).default(0),
    retryDelayMs: z.number().int().min(1).max(60000).default(1000),
    scenario: z
      .enum([
        "passed",
        "failed",
        "blocked",
        "flaky",
        "retryOnce",
        "runnerFailure",
      ])
      .default("passed"),
  })
  .strict();
export const createSchema = fields;
export const patchSchema = fields
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Provide a change");
export const versionSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
export const filters = z
  .object({
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    ownerId: uuid.optional(),
    status: z.enum(["Active", "Paused", "Disabled"]).optional(),
    q: z.string().max(200).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(["name", "nextRun", "createdAt"]).default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
export const summaryFilters = z
  .object({
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    framework: z.string().max(200).optional(),
    startDate: instant.optional(),
    endDate: instant.optional(),
  })
  .strict()
  .refine(
    (v) => !v.startDate || !v.endDate || v.endDate > v.startDate,
    "End must follow start",
  );
