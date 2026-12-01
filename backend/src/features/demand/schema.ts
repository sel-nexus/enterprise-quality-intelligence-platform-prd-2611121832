/** Validate full intake, safe metadata and explicit lifecycle operations. */
import { z } from "zod";
export const uuid = z.string().uuid();
export const statuses = [
  "New",
  "In Review",
  "Queued",
  "Approved",
  "In Progress",
  "On Hold",
  "Delivered",
  "Closed",
] as const;
export const types = [
  "New Application Onboarding",
  "Test Automation Request",
  "Test Data Request",
  "Environment Request",
  "Quality Dashboard Request",
  "AI Experiment Request",
  "Integration Request",
  "Reporting Request",
  "Governance Exception Request",
  "Platform Enhancement Request",
  "Resource Request (Employee / Fieldglass)",
] as const;
export const riskReasons = [
  "Capacity shortage",
  "Skilled resources",
  "Multiple dependencies",
  "Environment readiness",
  "Manual testing bandwidth",
] as const;
export const fte = z
  .string()
  .regex(
    /^(0|[1-9]\d{0,5})(\.\d{1,2})?$/,
    "Use a nonnegative decimal FTE with at most two places",
  );
const text = z.string().trim().min(1).max(500);
const list = z
  .array(text)
  .max(30)
  .refine((x) => new Set(x).size === x.length, "Duplicate requirement");
export const intake = z
  .object({
    initiativeName: text,
    requestType: z.enum(types),
    resourceSource: z.enum(["Employee", "Fieldglass"]).default("Employee"),
    segmentId: uuid,
    portfolioId: uuid,
    applicationId: uuid.nullable().default(null),
    businessPriority: z.enum(["High", "Medium", "Low"]),
    riskLevel: z.enum(["High", "Medium", "Low"]),
    riskReasons: z.array(z.enum(riskReasons)).max(5).default([]),
    requestedDate: z.string().datetime(),
    targetGoLiveDate: z.string().datetime(),
    estimatedFte: fte,
    expectedValue: text,
    dependencies: list.default([]),
    skillRequirements: list.default([]),
    environmentRequirements: list.default([]),
    testDataRequirements: list.default([]),
    notes: z.string().max(3000).default(""),
    attachments: z
      .array(
        z
          .object({
            name: z.string().regex(/^[a-zA-Z0-9 _.-]{1,120}$/),
            url: z
              .string()
              .url()
              .refine((x) => {
                const u = new URL(x);
                return u.protocol === "https:" && !u.username && !u.password;
              }, "Use a credential-free HTTPS metadata link"),
            description: z.string().max(300).default(""),
          })
          .strict(),
      )
      .max(10)
      .default([]),
  })
  .strict();
export const patch = intake
  .partial()
  .extend({ version: z.number().int().positive(), reason: text })
  .strict();
export const transition = z
  .object({
    status: z.enum(statuses),
    version: z.number().int().positive(),
    reason: text,
    ownerId: uuid.optional(),
    teamId: uuid.optional(),
    committedFte: fte.optional(),
    funded: z.boolean().optional(),
  })
  .strict();
export const approval = z
  .object({ version: z.number().int().positive(), reason: text })
  .strict();
export const filters = z
  .object({
    q: z.string().max(160).optional(),
    segmentId: uuid.optional(),
    portfolioId: uuid.optional(),
    applicationId: uuid.optional(),
    ownerId: uuid.optional(),
    status: z.enum(statuses).optional(),
    requestType: z.enum(types).optional(),
    resourceSource: z.enum(["Employee", "Fieldglass"]).optional(),
    riskLevel: z.enum(["High", "Medium", "Low"]).optional(),
    from: z.string().datetime().optional(),
    to: z.string().datetime().optional(),
    view: z
      .enum([
        "home",
        "all",
        "portfolio",
        "intake",
        "queue",
        "backlog",
        "approved",
        "roadmap",
        "forecast",
        "resource",
        "fieldglass",
        "insights",
        "capacity",
      ])
      .default("all"),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z
      .enum(["createdAt", "targetGoLiveDate", "initiativeName", "estimatedFte"])
      .default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict()
  .refine((x) => !x.from || !x.to || x.from <= x.to, "Date range reversed");
