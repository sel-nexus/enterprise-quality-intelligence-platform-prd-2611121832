/** Use the existing cookie/CSRF transport for persisted graph operations. */
import { http } from "../../api/http";
export const kinds = [
  "Application",
  "API",
  "Service",
  "Requirement",
  "Story",
  "TestCase",
  "Suite",
  "Execution",
  "Defect",
  "Environment",
  "DataSet",
  "Pipeline",
  "Deployment",
  "Incident",
  "People",
  "Team",
  "Vendor",
  "Policy",
  "Release",
];
export const relationships = [
  "Ownership",
  "Dependency",
  "Coverage",
  "Traceability",
  "Causation",
  "Impact",
];
/** Read an inventory without local graph fixtures. */
export function list(params = {}, signal) {
  return http(`/graph?${new URLSearchParams(params)}`, {
    authenticated: true,
    signal,
  });
}
/** Ask a bounded server-side question. */
export function query(body, signal) {
  return http("/graph/query", {
    method: "POST",
    body,
    authenticated: true,
    signal,
  });
}
/** Create a reviewed persisted relationship. */
export function createEdge(body) {
  return http("/graph/edges", { method: "POST", body, authenticated: true });
}
/** Retire a version-fenced reviewed relationship. */
export function deleteEdge(id, version) {
  return http(`/graph/edges/${id}`, {
    method: "DELETE",
    body: { version },
    authenticated: true,
  });
}

/** Create typed contextual metadata using the same authenticated transport. */
export function createNode(body) {
  return http("/graph/nodes", { method: "POST", body, authenticated: true });
}
