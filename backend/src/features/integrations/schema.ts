/** Validate simulated configuration and own notification state; never accept credentials. */
import { z } from "zod";
export const uuid = z.string().uuid();
export const channels = ["InApp", "Email", "Microsoft Teams", "Slack"] as const;
export const triggers = [
  "Test Execution Failed",
  "Test Execution Completed",
  "Quality Gate Failed",
  "Release Ready",
  "Release Blocked",
  "Approval Required",
  "Waiver Requested",
  "Governance Non Compliance",
  "Environment Unavailable",
  "Test Data Refresh Complete",
  "Integration Sync Failure",
  "Production Incident Detected",
  "Post Deployment Validation Failed",
  "AI Risk Alert",
  "AI Review Decision",
  "Demand Status Change",
  "New Demand Intake",
  "Approval Required (Demand)",
  "Capacity Alert",
  "At Risk Initiative Flag",
] as const;
export const catalog = [
  ["Azure DevOps", "Work Management", "Requirements"],
  ["qTest", "Test Management", "Tests"],
  ["Jira", "Work Management", "Stories"],
  ["Jira Align", "Portfolio", "Initiatives"],
  ["GitHub", "Repository", "Repositories"],
  ["GitLab", "Repository", "Repositories"],
  ["Jenkins", "Pipeline", "Builds"],
  ["Harness", "Pipeline", "Deployments"],
  ["Azure Pipelines", "Pipeline", "Builds"],
  ["SonarQube", "Quality", "Quality Findings"],
  ["Checkmarx", "Security", "Security Findings"],
  ["CAST", "Quality", "Quality Findings"],
  ["Dynatrace", "Monitoring", "Telemetry"],
  ["Splunk", "Monitoring", "Incidents"],
  ["ServiceNow", "Service Management", "Incidents"],
  ["Power BI", "Reporting", "Reports"],
  ["Microsoft Teams", "Notification", "Notifications"],
  ["Slack", "Notification", "Notifications"],
  ["Azure Entra ID", "Identity", "Identity Metadata"],
  ["Okta", "Identity", "Identity Metadata"],
  ["Workday", "Capacity", "Capacity Snapshots"],
  ["Fieldglass", "Capacity", "Capacity Snapshots"],
] as const;
const version = z.number().int().positive();
const unique = <T extends z.ZodTypeAny>(type: T) =>
  z
    .array(type)
    .max(30)
    .refine((x) => new Set(x).size === x.length, "Duplicate selection");
export const configSchema = z
  .object({
    version,
    ownerId: uuid.optional(),
    connectionStatus: z.enum(["Ready", "Disabled"]).optional(),
    syncFrequency: z.enum(["OnDemand", "Hourly", "Daily", "Weekly"]).optional(),
    authenticationMethod: z
      .enum([
        "Simulated OAuth2",
        "Simulated SAML",
        "Simulated API Token",
        "None",
      ])
      .optional(),
    dataObjects: unique(
      z.enum([
        "Requirements",
        "Tests",
        "Stories",
        "Initiatives",
        "Repositories",
        "Builds",
        "Deployments",
        "Quality Findings",
        "Security Findings",
        "Telemetry",
        "Incidents",
        "Reports",
        "Notifications",
        "Identity Metadata",
        "Capacity Snapshots",
      ]),
    )
      .refine((x) => x.length > 0, "Select data objects")
      .optional(),
    retryLimit: z.number().int().min(0).max(4).optional(),
    retryDelayMs: z.number().int().min(1).max(60000).optional(),
    simulationScenario: z.enum(["success", "transient", "failure"]).optional(),
  })
  .strict()
  .refine((x) => Object.keys(x).length > 1, "Provide a change");
export const syncSchema = z.object({ version }).strict();
export const filters = z
  .object({
    q: z.string().max(160).optional(),
    segmentId: uuid.optional(),
    applicationId: uuid.optional(),
    ownerId: uuid.optional(),
    status: z
      .enum(["Ready", "Disabled", "Queued", "Running", "Failed"])
      .optional(),
    systemType: z.string().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z
      .enum(["name", "createdAt", "lastSync", "errorCount"])
      .default("name"),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict();
export const historyFilters = filters
  .pick({ page: true, pageSize: true })
  .extend({
    sort: z.enum(["createdAt", "status"]).default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();
export const notificationFilters = historyFilters
  .extend({
    segmentId: uuid.optional(),
    applicationId: uuid.optional(),
    sort: z.enum(["createdAt", "trigger", "channel"]).default("createdAt"),
    channel: z.enum(channels).optional(),
    trigger: z.enum(triggers).optional(),
    unread: z.enum(["true", "false"]).optional(),
  })
  .strict();
export const readSchema = z
  .object({ id: uuid, version, read: z.boolean() })
  .strict();
export const preferenceSchema = z
  .object({
    version,
    channels: unique(z.enum(channels)),
    triggers: unique(z.enum(triggers)),
  })
  .strict();
