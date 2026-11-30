/** Validate metadata only; never accept data rows, secrets or arbitrary payloads. */
import { z } from "zod";
export const uuid = z.string().uuid();
export const text = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9 _.,()/-]+$/, "Use a non-sensitive catalog label");
export const ids = z
  .array(uuid)
  .max(100)
  .refine((v) => new Set(v).size === v.length, "Duplicate mapping");
export const fields = z
  .object({
    code: text,
    name: text,
    applicationId: uuid,
    segmentId: uuid,
    environmentId: uuid,
    ownerId: uuid,
    dataType: z.enum(["Claims", "Policy", "Member", "Reference", "Other"]),
    sourceSystem: text,
    sensitivity: z.enum(["Public", "Internal", "PII", "PHI", "Restricted"]),
    synthetic: z.boolean(),
    expirationDate: z.string().datetime({ offset: true }),
    suiteIds: ids.default([]),
    requirementKeys: z.array(text).max(100).default([]).refine(v => new Set(v.map(x => x.toLowerCase())).size === v.length, "Duplicate requirement key"),
  })
  .strict();
export const createSchema = fields;
export const patchSchema = fields
  .partial()
  .extend({ version: z.number().int().positive() })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Provide a change");
export const actionSchema = z
  .object({
    version: z.number().int().positive(),
    expirationDate: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
export const requestSchema = fields.omit({ ownerId: true });
export const requestActionSchema = z
  .object({
    version: z.number().int().positive(),
    action: z.enum(["fulfill", "reject", "cancel"]),
    ownerId: uuid.optional(),
  })
  .strict();
export const filters = z
  .object({
    q: z.string().max(160).optional(),
    applicationId: uuid.optional(),
    segmentId: uuid.optional(),
    environmentId: uuid.optional(),
    ownerId: uuid.optional(),
    sensitivity: fields.shape.sensitivity.optional(),
    status: z
      .enum([
        "Draft",
        "Available",
        "Retired",
        "Pending",
        "Fulfilled",
        "Rejected",
        "Cancelled",
      ])
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(["name", "createdAt", "expirationDate"]).default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
