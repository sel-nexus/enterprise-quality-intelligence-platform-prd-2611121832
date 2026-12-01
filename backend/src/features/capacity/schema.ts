/** Validate precise FTE strings and half-open UTC capacity periods. */
import { z } from "zod";
export const uuid = z.string().uuid();
export const decimal = z.string().regex(/^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$/);
export const instant = z.string().datetime({ offset: true });
export const filters = z
  .object({
    segmentId: uuid.optional(),
    applicationId: uuid.optional(),
    portfolioId: uuid.optional(),
    squadId: uuid.optional(),
    skill: z.string().min(1).max(100).optional(),
    from: instant.optional(),
    to: instant.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()
  .refine(
    (x) => !x.from || !x.to || new Date(x.from) < new Date(x.to),
    "Invalid period",
  );
export const snapshot = z
  .object({
    segmentId: uuid,
    applicationId: uuid.nullable().default(null),
    portfolioId: uuid,
    squadId: uuid,
    skill: z.string().trim().min(1).max(100),
    availableFte: decimal,
    committedFte: decimal,
    periodStart: instant,
    periodEnd: instant,
    provenance: z.string().trim().min(3).max(500),
    assignments: z
      .array(z.object({ demandId: uuid, fte: decimal }).strict())
      .max(100)
      .default([]),
  })
  .strict()
  .refine(
    (x) => new Date(x.periodStart) < new Date(x.periodEnd),
    "Invalid period",
  );
export const scenario = z
  .object({
    name: z.string().trim().min(3).max(100),
    segmentId: uuid,
    applicationId: uuid.nullable().default(null),
    reason: z.string().trim().min(3).max(500),
    transfers: z
      .array(
        z
          .object({ fromSnapshotId: uuid, toSnapshotId: uuid, fte: decimal })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
export const evaluate = z
  .object({ version: z.number().int().positive() })
  .strict();
