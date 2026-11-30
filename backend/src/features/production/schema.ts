/** Validate production observations and reject fabricated live monitoring. */
import { z } from "zod";
export const uuid = z.string().uuid();
export const text = z.string().trim().min(1).max(2000);
export const instant = z.string().datetime({ offset: true });
const nullableInstant = instant.nullable().default(null);
export const validation = z.enum([
  "Pending",
  "Passed",
  "Failed",
  "NotApplicable",
]);
export const deployment = z
  .object({
    code: text,
    applicationId: uuid,
    releaseId: uuid,
    deployedAt: instant,
    status: z.enum(["Succeeded", "Failed", "RolledBack"]),
    productionHealth: z
      .enum(["Unknown", "Healthy", "Degraded", "Unhealthy"])
      .default("Unknown"),
    changeFailure: z.boolean().default(false),
    rollback: z.boolean().default(false),
    rollbackAt: nullableInstant,
    customerImpact: z.string().max(2000).default(""),
    errorRate: z.number().finite().min(0).max(100).nullable().default(null),
    availability: z.number().finite().min(0).max(100).nullable().default(null),
    performanceDegradation: z
      .number()
      .finite()
      .min(0)
      .max(100)
      .nullable()
      .default(null),
    syntheticMonitoringResults: z
      .array(
        z
          .object({
            name: text,
            status: z.enum(["Passed", "Failed", "Unknown"]),
            observedAt: instant,
            testId: uuid.nullable().default(null),
          })
          .strict(),
      )
      .max(50)
      .default([]),
    observabilityAlerts: z
      .array(
        z
          .object({
            code: text,
            summary: text,
            severity: z.enum(["Critical", "High", "Medium", "Low"]),
            observedAt: instant,
          })
          .strict(),
      )
      .max(50)
      .default([]),
    validationStatus: validation.default("Pending"),
    monitoringSimulated: z.literal(true).default(true),
  })
  .strict();
export const event = z
  .object({
    code: text,
    deploymentId: uuid,
    kind: z.enum(["Incident", "EscapedDefect", "Validation", "Signal"]),
    summary: text,
    status: z.enum(["Open", "Investigating", "Resolved"]).default("Open"),
    severity: z.enum(["Critical", "High", "Medium", "Low"]),
    occurredAt: instant,
    detectedAt: instant,
    resolvedAt: nullableInstant,
    customerImpact: z.string().max(2000).default(""),
    validationStatus: validation.default("Pending"),
    testId: uuid.nullable().default(null),
    executionId: uuid.nullable().default(null),
    incidentId: uuid.nullable().default(null),
  })
  .strict();
export const lesson = z
  .object({
    code: text,
    deploymentId: uuid,
    eventId: uuid.nullable().default(null),
    summary: text,
    rootCause: text,
    correctiveAction: text,
    learnedAt: instant,
  })
  .strict();
export const deploymentPatch = deployment
  .omit({ applicationId: true, releaseId: true, deployedAt: true, code: true })
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((x) => Object.keys(x).length > 1, "Provide a change");
export const eventPatch = event
  .omit({ deploymentId: true, code: true, kind: true })
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((x) => Object.keys(x).length > 1, "Provide a change");
export const lessonPatch = lesson
  .omit({ deploymentId: true, code: true, eventId: true })
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((x) => Object.keys(x).length > 1, "Provide a change");
export const feedback = z
  .object({
    version: z.number().int().positive(),
    idempotencyKey: uuid,
    code: text,
    name: text,
  })
  .strict();
export const filters = z
  .object({
    q: z.string().max(200).optional(),
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    releaseId: uuid.optional(),
    deploymentId: uuid.optional(),
    status: z.string().max(50).optional(),
    kind: event.shape.kind.optional(),
    productionHealth: deployment.shape.productionHealth.optional(),
    startDate: instant.optional(),
    endDate: instant.optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(["createdAt", "updatedAt", "code"]).default("updatedAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict()
  .refine(
    (x) =>
      !x.startDate || !x.endDate || new Date(x.startDate) < new Date(x.endDate),
    "End must follow start",
  );
export type Kind = "deployments" | "events" | "lessons";
