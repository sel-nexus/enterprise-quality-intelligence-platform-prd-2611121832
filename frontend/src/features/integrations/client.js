/** Use the existing credentialed API boundary for integrations and own notifications. */
import { http } from "../../api/http";
/** Serialize URL filters without empty values. */
const query = (q = {}) =>
  new URLSearchParams(
    Object.entries(q).filter(([, v]) => v !== "" && v != null),
  ).toString();
export const list = (q, signal) =>
  http(`/integrations?${query(q)}`, { authenticated: true, signal });
export const detail = (id) =>
  http(`/integrations/${id}`, { authenticated: true });
export const history = (id, q) =>
  http(`/integrations/${id}/history?${query(q)}`, { authenticated: true });
export const configure = (id, body) =>
  http(`/integrations/${id}`, { method: "PATCH", body, authenticated: true });
export const sync = (id, version) =>
  http(`/integrations/${id}/sync`, {
    method: "POST",
    body: { version },
    authenticated: true,
  });
export const notifications = (q, signal) =>
  http(`/notifications?${query(q)}`, { authenticated: true, signal });
export const readState = (body) =>
  http("/notifications", { method: "PATCH", body, authenticated: true });
export const preferences = () =>
  http("/notification-preferences", { authenticated: true });
export const savePreferences = (body) =>
  http("/notification-preferences", {
    method: "PATCH",
    body,
    authenticated: true,
  });

/** Offer only the documented trigger vocabulary; the server remains authoritative. */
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
  "New Demand Intake",
  "Approval Required (Demand)",
  "Capacity Alert",
  "At Risk Initiative Flag",
];
