/** Connect sprint views to real credentialed API persistence. */
import { http } from "../../api/http";
/** Read filtered sprint metrics with cancellation. */
export function quality(params = {}, signal) {
  return http(`/sprints/quality?${new URLSearchParams(params)}`, {
    authenticated: true,
    signal,
  });
}
/** Read scoped traceability inventory. */
export function list(kind, params = {}, signal) {
  return http(`/${kind}?${new URLSearchParams(params)}`, {
    authenticated: true,
    signal,
  });
}
/** Read the current optimistic resource version. */
export function detail(kind, id, signal) {
  return http(`/${kind}/${id}`, { authenticated: true, signal });
}
/** Persist creation or a versioned edit. */
export function save(kind, body, id) {
  return http(`/${kind}${id ? `/${id}` : ""}`, {
    authenticated: true,
    method: id ? "PATCH" : "POST",
    body,
  });
}
