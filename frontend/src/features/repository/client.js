/** Connect repository views to the authenticated versioned API. */
import { http } from "../../api/http";
/** Read a scoped page with cancellable filters. */
export function list(kind, params = {}, signal) {
  return http(`/${kind}?${new URLSearchParams(params)}`, {
    authenticated: true,
    signal,
  });
}
/** Read current scoped resource detail. */
export function detail(kind, id, signal) {
  return http(`/${kind}/${id}`, { authenticated: true, signal });
}
/** Submit create or optimistic partial edit. */
export function save(kind, body, id) {
  return http(`/${kind}${id ? `/${id}` : ""}`, {
    method: id ? "PATCH" : "POST",
    body,
    authenticated: true,
  });
}
/** Apply a versioned repository action. */
export function action(id, operation, body) {
  return http(`/tests/${id}/${operation}`, {
    method: "POST",
    body,
    authenticated: true,
  });
}
/** Import all validated rows atomically. */
export function importTests(items) {
  return http("/tests/import", {
    method: "POST",
    body: { items },
    authenticated: true,
  });
}
/** Read immutable test snapshots. */
export function versions(id) {
  return http(`/tests/${id}/versions`, { authenticated: true });
}
