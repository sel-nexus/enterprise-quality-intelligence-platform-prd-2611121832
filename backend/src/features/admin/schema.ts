/** Validate explicit identity, grant and configuration contracts; reject unknown fields. */
import { z } from "zod";
import { channels, triggers } from "../integrations/schema";
import { testingTypes } from "../repository/schema";
export const runtimeFlags = [
  "repository-import",
  "notification-delivery",
] as const;
export const referenceValues = testingTypes;
export const notificationTemplate = z
  .object({
    trigger: z.enum(triggers),
    enabled: z.boolean(),
    channels: z
      .array(z.enum(channels))
      .min(1)
      .max(4)
      .refine((v) => new Set(v).size === v.length, "Duplicate channel"),
    message: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(
        (v) =>
          !/[<>]/.test(v) && !/\{(?!trigger\}|entityId\}|resource\})/.test(v),
        "Plain text with {trigger}, {entityId}, {resource} tokens only",
      ),
    version: z.number().int().min(0),
  })
  .strict();
export type NotificationTemplateInput = z.infer<typeof notificationTemplate>;
/** Derive one canonical policy identity per typed enum value. */
export function policyKey(value: string) {
  return value.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
}

export const uuid = z.string().uuid();
export const classes = [
  "View",
  "Create",
  "Edit",
  "Delete",
  "Approve",
  "Waive",
  "Export",
  "Configure",
  "Execute",
  "Administer",
] as const;
export const resources = [
  "admin",
  "identity",
  "applications",
  "segments",
  "repository",
  "execution",
  "scheduling",
  "environments",
  "testdata",
  "data-requests",
  "releases",
  "governance",
  "integrations",
  "production",
  "intelligence",
  "agents",
  "graph",
  "demand",
  "capacity",
  "reporting",
] as const;
export const categories = [
  "Access",
  "Configuration",
  "Approval",
  "Waiver",
  "Integration",
  "Workflow",
  "Data",
  "Security",
] as const;
export const kinds = [
  "segments",
  "applications",
  "test-types",
  "quality-gates",
  "governance-rules",
  "notifications",
  "scheduler",
  "integrations",
  "reference-data",
  "feature-flags",
  "retention",
] as const;
export const filters = z
  .object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().max(200).optional(),
    segmentId: uuid.optional(),
    applicationId: uuid.optional(),
    category: z.enum(categories).optional(),
    status: z
      .enum(["Active", "Disabled", "Pending", "Approved", "Rejected"])
      .optional(),
    sort: z
      .enum(["name", "email", "updatedAt", "createdAt"])
      .default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
export const assignment = z
  .object({ segmentId: uuid, applicationId: uuid.nullable(), roleId: uuid })
  .strict();
export const userFields = z
  .object({
    name: z.string().trim().min(2).max(200),
    email: z
      .string()
      .email()
      .max(254)
      .transform((x) => x.toLowerCase()),
    roleId: uuid,
    status: z.enum(["Active", "Disabled", "Pending"]),
    authenticationSource: z.enum(["Simulated SSO", "Local"]),
    manager: z.string().trim().max(200).nullable(),
    vendorIndicator: z.boolean(),
    accessReviewDate: z.string().datetime({ offset: true }).nullable(),
    scopes: z
      .array(assignment)
      .max(100)
      .refine(
        (x) => new Set(x.map((v) => JSON.stringify(v))).size === x.length,
        "Duplicate assignment",
      ),
  })
  .strict();
export const createUserSchema = userFields
  .extend({ password: z.string().min(12).max(128) })
  .strict();
export const patchUserSchema = userFields
  .partial()
  .extend({
    version: z.number().int().positive(),
    password: z.string().min(12).max(128).optional(),
  })
  .strict()
  .refine((x) => Object.keys(x).length > 1, "Provide a change");
export const roleSchema = z
  .object({
    version: z.number().int().positive(),
    permissions: z
      .array(
        z
          .object({ resource: z.enum(resources), permission: z.enum(classes) })
          .strict(),
      )
      .max(200)
      .refine(
        (x) =>
          new Set(x.map((g) => g.resource + g.permission)).size === x.length,
        "Duplicate grant",
      ),
  })
  .strict();
export const decisionSchema = z
  .object({
    version: z.number().int().positive(),
    decision: z.enum(["Approved", "Rejected"]),
    reason: z.string().trim().min(10).max(1000),
    userId: uuid.optional(),
    password: z.string().min(12).max(128).optional(),
    accessReviewDate: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
export const settingSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9-]{1,79}$/),
    label: z.string().trim().min(2).max(200),
    enabled: z.boolean(),
    value: z.string().trim().max(200).nullable().optional(),
    retentionDays: z.number().int().min(30).max(3650).optional(),
    version: z.number().int().min(0),
  })
  .strict();

export type UserInput = z.infer<typeof userFields>;
export const testTypes = [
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
];
export const integrationCommand = z.object({ id: uuid }).passthrough();
export const delegatedPatch = z.object({ id: uuid }).passthrough();
export type DelegatedPatchIdentity = z.infer<typeof delegatedPatch>;
