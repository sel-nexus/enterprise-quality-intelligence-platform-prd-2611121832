/** Validate resource contracts without accepting unknown fields or naive instants. */
import { z } from "zod";
import { reference } from "../execution/schema";
export const uuid = z.string().uuid();
const text = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[<>\x00-\x1f]/.test(v), "Plain text required");
export const instant = z.string().datetime({ offset: true });
const refs = z
  .array(uuid)
  .max(50)
  .refine((v) => new Set(v).size === v.length, "Duplicate references");
export const windowSchema = z
  .object({ startTime: instant, endTime: instant, reason: text })
  .strict()
  .refine(
    (v) => new Date(v.endTime) > new Date(v.startTime),
    "End must follow start",
  );
export const fields = z
  .object({
    code: text,
    name: text,
    type: z.enum(["Prod", "Pre-Prod", "UAT", "QA", "SIT", "Dev"]),
    segmentId: uuid,
    ownerId: uuid,
    applicationIds: refs.refine(
      (v) => v.length > 0,
      "Map at least one application",
    ),
    availabilityStatus: z.enum([
      "Available",
      "Unavailable",
      "Maintenance",
      "Retired",
    ]),
    healthStatus: z.enum(["Healthy", "Degraded", "Unhealthy", "Unknown"]),
    currentReleaseId: uuid.nullable().default(null),
    activeUsers: z.number().int().min(0).max(100000),
    capacity: z.number().int().min(1).max(100000),
    maintenanceWindows: z.array(windowSchema).max(50).default([]),
    lastRefreshDate: instant.nullable().default(null),
    dataRefreshStatus: z.enum([
      "Current",
      "Pending",
      "Refreshing",
      "Failed",
      "Unknown",
    ]),
    dependencyIds: refs.default([]),
    monitoringLink: reference.nullable().default(null),
    monitoringSimulated: z.literal(true).default(true),
    incidentHistory: z
      .array(
        z
          .object({
            code: text,
            summary: text,
            status: z.enum(["Open", "Resolved"]),
            occurredAt: instant,
            resolvedAt: instant.nullable(),
          })
          .strict()
          .refine(
            (v) =>
              v.status === "Resolved"
                ? !!v.resolvedAt &&
                  new Date(v.resolvedAt) >= new Date(v.occurredAt)
                : v.resolvedAt === null,
            "Incident resolution mismatch",
          ),
      )
      .max(100)
      .default([]),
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
export const reservationSchema = z
  .object({
    environmentId: uuid,
    applicationId: uuid,
    ownerId: uuid,
    users: z.number().int().positive().max(100000),
    startTime: instant,
    endTime: instant,
    purpose: text,
    version: z.number().int().positive(),
  })
  .strict()
  .refine(
    (v) => new Date(v.endTime) > new Date(v.startTime),
    "End must follow start",
  );
export const filters = z
  .object({
    q: z.string().max(200).optional(),
    segmentId: uuid.optional(),
    applicationId: uuid.optional(),
    ownerId: uuid.optional(),
    healthStatus: fields.shape.healthStatus.optional(),
    type: fields.shape.type.optional(),
    availabilityStatus: fields.shape.availabilityStatus.optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(["name", "updatedAt", "createdAt"]).default("updatedAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

/** Accept only reservation-specific filters; date bounds select intersecting half-open windows. */
export const reservationFilters = z.object({
  environmentId: uuid.optional(),
  applicationId: uuid.optional(),
  ownerId: uuid.optional(),
  status: z.enum(["Reserved", "Cancelled"]).optional(),
  startDate: instant.optional(),
  endDate: instant.optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict().refine(v => !v.startDate || !v.endDate || new Date(v.startDate) < new Date(v.endDate), "End date must follow start date");
