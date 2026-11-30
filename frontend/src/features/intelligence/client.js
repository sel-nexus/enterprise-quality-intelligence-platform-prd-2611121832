/** Access intelligence only through real cookie-authenticated APIs. */
import { http } from "../../api/http";
/** Preserve scope and date filters in the request contract. */
export function dashboard(view, filters, signal) {
  const query = new URLSearchParams(
    Object.entries(filters).filter(([, value]) => value),
  );
  return http(`/intelligence/${view}?${query}`, {
    authenticated: true,
    signal,
  });
}
/** Retrieve the configured formula context. */
export function definitions(signal) {
  return http("/metrics/definitions", { authenticated: true, signal });
}
/** Persist a version-fenced configuration change. */
export function configure(id, body) {
  return http(`/metrics/definitions/${id}`, {
    method: "PATCH",
    body,
    authenticated: true,
  });
}
/** Persist attributable observations without inventing benefits. */
export function observe(body) {
  return http("/metrics/observations", {
    method: "POST",
    body,
    authenticated: true,
  });
}

/** Keep composite configuration within the backend component registry. */
export const allowedComponents = [
  "test_execution_pass_rate",
  "quality_gate_pass_rate",
  "deployment_success_rate",
];
/** Retrieve all authorized selector pages without treating a preview as a cohort. */
async function pages(path, filters, signal) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const query = new URLSearchParams(
      Object.entries({ ...filters, page, pageSize: 100 }).filter(
        ([, value]) => value,
      ),
    );
    const result = await http(`${path}?${query}`, {
      authenticated: true,
      signal,
    });
    items.push(...result.items);
    if (items.length >= result.total || result.items.length < 100) return items;
  }
}
/** Load independently authorized scope choices and retain source-denied reasons. */
export async function selectors(filters, signal) {
  const scope = Object.fromEntries(
    Object.entries(filters).filter(([, value]) => value),
  );
  const names = ["applications", "segments", "releases", "environments"];
  const results = await Promise.allSettled(
    names.map((name) =>
      pages(`/${name}`, name === "segments" ? {} : scope, signal),
    ),
  );
  const output = { errors: [] };
  results.forEach((result, index) => {
    output[names[index]] = result.status === "fulfilled" ? result.value : [];
    if (result.status === "rejected" && result.reason.name !== "AbortError")
      output.errors.push(`${names[index]}: ${result.reason.message}`);
  });
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  return output;
}
