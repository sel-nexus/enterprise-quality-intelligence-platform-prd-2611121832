/** Use the real credentialed demand and governance API boundary. */
import { http } from "../../api/http";
/** Preserve shareable filters while omitting UI-only selection. */
export function query(filters = {}) {
  return new URLSearchParams(
    Object.entries(filters).filter(
      ([k, v]) => v !== undefined && v !== null && v !== "" && k !== "id",
    ),
  ).toString();
}
/** Read scoped inventory and reference choices. */
export const list = (filters) =>
  http(`/demands?${query(filters)}`, { authenticated: true });
/** Read current detail and history. */
export const detail = (id) => http(`/demands/${id}`, { authenticated: true });
/** Read actual next90 FTE aggregates. */
export const summary = (filters) =>
  http(`/demand/summary?${query(filters)}`, { authenticated: true });
/** Submit complete intake. */
export const create = (body) =>
  http("/demands", { method: "POST", body, authenticated: true });
/** Update expected-version triage or tracking fields. */
export const patch = (id, body) =>
  http(`/demands/${id}`, { method: "PATCH", body, authenticated: true });
/** Apply explicit lifecycle transitions. */
export const transition = (id, body) =>
  http(`/demands/${id}/transition`, {
    method: "POST",
    body,
    authenticated: true,
  });
/** Request the configured distinct portfolio reviewer. */
export const requestApproval = (id, body) =>
  http(`/demands/${id}/request-approval`, {
    method: "POST",
    body,
    authenticated: true,
  });
/** Decide the routed governance approval, not a client status shortcut. */
export const decide = (id, body) =>
  http(`/approvals/${id}/decision`, {
    method: "POST",
    body,
    authenticated: true,
  });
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
];
export const views = {
  home: "Demand Home",
  all: "All Demand",
  portfolio: "By Portfolio",
  intake: "New Intake",
  queue: "Intake Queue",
  backlog: "Backlog",
  approved: "Approved Demand",
  roadmap: "Portfolio Roadmap",
  forecast: "Initiative Forecast",
  resource: "Resource Requests",
  fieldglass: "Fieldglass Requests",
  insights: "Demand Insights",
  capacity: "Capacity Reports",
};
