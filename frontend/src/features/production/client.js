/** Use the existing credentialed boundary for production records. */
import { http } from "../../api/http";
const paths = {
  deployments: "deployments",
  events: "production-events",
  lessons: "lessons",
};
/** Read scoped inventory with shareable filters. */
export function list(kind, query = {}, signal) {
  return http(`/${paths[kind]}?${new URLSearchParams(query)}`, {
    authenticated: true,
    signal,
  });
}
/** Read a full scoped record. */
export function detail(kind, id, signal) {
  return http(`/${paths[kind]}/${id}`, { authenticated: true, signal });
}
/** Persist a create or version-fenced edit. */
export function save(kind, body, id) {
  return http(`/${paths[kind]}${id ? `/${id}` : ""}`, {
    method: id ? "PATCH" : "POST",
    body,
    authenticated: true,
  });
}
/** Create or replay one feedback test with retained provenance. */
export function createTest(id, body) {
  return http(`/lessons/${id}/create-test`, {
    method: "POST",
    body,
    authenticated: true,
  });
}
