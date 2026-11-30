/** Validate immutable metric inputs and shareable half-open cohorts. */
import { z } from "zod";
export const views = z.enum([
  "executive",
  "segment",
  "application",
  "quality",
  "adoption",
  "automation",
]);
export const decimal = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/);
export const filters = z
  .object({
    segmentId: z.string().uuid().optional(),
    applicationId: z.string().uuid().optional(),
    releaseId: z.string().uuid().optional(),
    environmentId: z.string().uuid().optional(),
    productArea: z.string().max(100).optional(),
    riskLevel: z
      .enum(["Low", "Medium", "High", "Critical", "Unavailable"])
      .optional(),
    qualityStatus: z
      .enum(["Pass", "Warning", "Fail", "Waived", "Unavailable"])
      .optional(),
    startDate: z.string().datetime().optional(),
    endDate: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.startDate && q.endDate && q.startDate >= q.endDate)
      ctx.addIssue({
        code: "custom",
        message: "Start must precede exclusive end.",
      });
  });
export type Filters = z.infer<typeof filters>;
export const configuration = z
  .object({
    segmentId: z.string().uuid().optional(),
    applicationId: z.string().uuid().optional(),
    version: z.number().int().positive(),
    effectiveFrom: z.string().datetime(),
    sourcePrecedence: z
      .array(z.enum(["internal", "measured"]))
      .min(1)
      .max(2),
    freshnessHours: z.number().int().min(1).max(8760),
    threshold: decimal.nullable(),
    weights: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), decimal),
    reason: z.string().min(10).max(500),
  })
  .strict();
export const observation = z
  .object({
    definitionId: z.string().uuid(),
    version: z.number().int().positive(),
    applicationId: z.string().uuid(),
    observedAt: z.string().datetime(),
    source: z.literal("measured"),
    sourceReference: z.string().min(5).max(300),
    provenance: z.string().min(10).max(1000),
    unit: z.enum([
      "percent",
      "count",
      "minutes",
      "seconds",
      "USD",
      "score",
      "hours",
    ]),
    numerator: decimal,
    denominator: decimal.optional(),
    inputUnit: z.enum([
      "percent",
      "count",
      "minutes",
      "seconds",
      "USD",
      "score",
      "hours",
    ]),
    synthetic: z.boolean().default(false),
  })
  .strict();

/** Retain calculation evidence and explicit provider limitations without untyped payloads. */
export interface MetricProvenance {
  source: string | null;
  configVersion: number;
  numerator: string | null;
  denominator: string | null;
  unit: string;
  inputUnit: string;
  context?: string;
  startDate?: string;
  endDate?: string;
  id?: string;
  reference?: string;
  provenance?: string;
  synthetic?: boolean;
  observedAt?: string;
  details?: import("@prisma/client").Prisma.JsonValue;
  unsupportedFilterReasons?: string[];
}
