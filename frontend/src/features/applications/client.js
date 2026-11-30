/** Connect inventory views to authenticated server filtering and persistence. */
import { http } from "../../api/http";
/** Fetch an authorized page with cancellable, URL-backed filters. */
export function listApplications(params, signal) {
  return http(`/applications?${new URLSearchParams(params)}`, {
    authenticated: true,
    signal,
  });
}
/** Fetch authorized segment metadata for selectors. */
export function listSegments(params = {}, signal) {
  return http(`/segments?${new URLSearchParams(params)}`, {
    authenticated: true,
    signal,
  });
}
/** Fetch current detail before showing edit fields and versions. */
export function getApplication(id, signal) {
  return http(`/applications/${id}`, { authenticated: true, signal });
}
/** Persist complete records through the protected create endpoint. */
export function createApplication(body) {
  return http("/applications", { method: "POST", body, authenticated: true });
}
/** Submit an expected version so concurrent edits cannot overwrite one another. */
export function patchApplication(id, body) {
  return http(`/applications/${id}`, {
    method: "PATCH",
    body,
    authenticated: true,
  });
}
