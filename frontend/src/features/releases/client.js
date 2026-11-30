/** Use existing cookie/CSRF transport for scoped release persistence. */
import { http } from "../../api/http";
/** Read one-based inventories or details with cancellation. */
export function read(path, filters = {}, signal) {
  const q = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v !== "" && v != null),
  );
  return http(path + (q.size ? `?${q}` : ""), { authenticated: true, signal });
}
/** Surface server validation and conflicts without discarding edits. */
export function write(path, body, method = "POST") {
  return http(path, { authenticated: true, body, method });
}
/** Check release form identifiers and instants before submitting. */
export function validate(form) {
  const errors = {};
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const key of ["code", "name"])
    if (!form[key]?.trim() || form[key].length > 200)
      errors[key] = "Enter 1–200 characters.";
  for (const key of ["applicationId", "segmentId", "ownerId", "qeOwnerId"])
    if (!uuid.test(form[key])) errors[key] = "Enter a valid UUID.";
  if (
    !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(form.releaseDate) ||
    !Number.isFinite(Date.parse(form.releaseDate))
  )
    errors.releaseDate = "Use an ISO instant with timezone.";
  const ids = String(form.suiteIds ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (
    ids.length > 100 ||
    new Set(ids).size !== ids.length ||
    ids.some((x) => !uuid.test(x))
  )
    errors.suiteIds = "Use up to 100 unique suite UUIDs.";
  if (
    !Number.isInteger(Number(form.requiredApprovals)) ||
    Number(form.requiredApprovals) < 0 ||
    Number(form.requiredApprovals) > 100
  )
    errors.requiredApprovals = "Use an integer from 0 to 100.";
  return errors;
}

/** Keep the fixed gate registry paired; no expression or arbitrary rule is accepted. */
export const gateNames = [
  "Test Planning Complete",
  "Test Repository Coverage Met",
  "Manual Testing Complete",
  "Automation Execution Complete",
  "Regression Testing Complete",
  "Unit Test Coverage Met",
  "Code Quality Passed",
  "Security Scan Passed",
  "Performance Testing Complete",
  "Accessibility Testing Complete",
  "Defect Threshold Met",
  "Environment Readiness Confirmed",
  "Test Data Readiness Confirmed",
  "Required Evidence Attached",
  "Required Approvals Completed",
  "Post Deployment Monitoring Enabled",
];
export const gateRules = [
  "planning",
  "coverage",
  "manual",
  "automation",
  "regression",
  "unit",
  "codeQuality",
  "security",
  "performance",
  "accessibility",
  "defects",
  "environment",
  "data",
  "evidence",
  "approvals",
  "monitoring",
];
/** Associate invalid gate configuration with the affected controls. */
export function validateGate(form) {
  const errors = {};
  for (const key of ["weight", "passThreshold", "warningThreshold"]) {
    const n = Number(form[key]);
    if (
      String(form[key]).trim() === "" ||
      !Number.isFinite(n) ||
      n < 0 ||
      n > 100 ||
      (key === "weight" && n === 0)
    )
      errors[key] =
        "Use a finite number within bounds (weight must be positive).";
  }
  if (Number(form.warningThreshold) > Number(form.passThreshold))
    errors.warningThreshold =
      "Warning threshold must not exceed pass threshold.";
  if (!form.provenance?.trim() || form.provenance.length > 200)
    errors.provenance = "Enter 1–200 characters.";
  if (
    !form.id &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      form.releaseId,
    )
  )
    errors.releaseId = "Enter a valid release UUID.";
  return errors;
}
