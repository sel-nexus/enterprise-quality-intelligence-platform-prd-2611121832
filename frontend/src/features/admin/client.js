/** Use the shared credentialed HTTP boundary for administration workflows. */
import { http } from "../../api/http";
/** Fetch an administration resource with shareable filters. */
export function read(path, filters = {}, signal) {
  return http(
    path +
      "?" +
      new URLSearchParams(
        Object.entries(filters).filter(([, v]) => v !== "" && v != null),
      ),
    { authenticated: true, signal },
  );
}
/** Persist a typed administration command using the current session proof. */
export function write(path, body, method = "POST") {
  return http(path, { method, body, authenticated: true });
}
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
];
export const delegated = {
  segments: "/applications?tab=segments",
  applications: "/applications",
  "quality-gates": "/releases?tab=gates",
  "governance-rules": "/governance",
  scheduler: "/scheduling",
  integrations: "/integrations",
};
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

export const runtimeFlags = ["repository-import", "notification-delivery"];
export const referenceValues = [
  "Functional",
  "EndToEnd",
  "Negative",
  "Performance",
  "Regression",
  "Security",
  "Smoke",
  "Other",
  "NotTagged",
  "Accessibility",
  "API",
  "Component",
  "Sanity",
];
export const notificationTriggers = [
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
];
export const notificationChannels = [
  "InApp",
  "Email",
  "Microsoft Teams",
  "Slack",
];
/** Exhaust paginated reference choices rather than silently truncating at the first hundred. */
export async function choices(path, signal) {
  const items = [];
  for (let page = 1; ; page++) {
    const result = await read(
      path,
      { page: String(page), pageSize: "100" },
      signal,
    );
    items.push(...result.items);
    if (
      result.total == null ||
      items.length >= result.total ||
      result.items.length === 0
    )
      return items;
  }
}
/** Canonicalize a typed policy value without permitting arbitrary registry keys. */
export function policyKey(value) {
  return value.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
}
