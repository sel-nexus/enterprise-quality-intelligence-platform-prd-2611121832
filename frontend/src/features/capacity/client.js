/** Use the credentialed API for capacity actuals and saved simulations. */
import { http } from "../../api/http";
/** Serialize allowlisted filters without empty values. */
export const query = (q = {}) =>
  new URLSearchParams(
    Object.entries(q).filter(([, v]) => v !== "" && v != null),
  ).toString();
/** Read scoped actuals. */
export const snapshots = (q) =>
  http(`/capacity/snapshots?${query(q)}`, { authenticated: true });
/** Read measured capacity summary. */
export const summary = (q) =>
  http(`/capacity/summary?${query(q)}`, { authenticated: true });
/** Read labeled simulated forecast. */
export const forecast = (q) =>
  http(`/capacity/forecast?${query(q)}`, { authenticated: true });
/** Read persisted scenarios. */
export const scenarios = (q) =>
  http(`/capacity/scenarios?${query(q)}`, { authenticated: true });
/** Read a saved scenario without list pagination or filters. */
export const scenarioDetail = (id) =>
  http(`/capacity/scenarios/${encodeURIComponent(id)}`, {
    authenticated: true,
  });
/** Save a transfer proposal only. */
export const createScenario = (body) =>
  http("/capacity/scenarios", { method: "POST", body, authenticated: true });
/** Evaluate with optimistic concurrency. */
export const evaluate = (id, version) =>
  http(`/capacity/scenarios/${id}/evaluate`, {
    method: "POST",
    body: { version },
    authenticated: true,
  });

/** Submit actual capacity and its conserved assignment ledger atomically. */
export const createSnapshot = (body) =>
  http("/capacity/snapshots", { method: "POST", body, authenticated: true });
