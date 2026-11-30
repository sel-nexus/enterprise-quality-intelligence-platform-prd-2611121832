/** Use the existing cookie and CSRF transport for persisted resources. */
import { http } from "../../api/http";
/** Read scoped resources with cancellation and one-based filters. */
export function read(path, filters = {}, signal) {
  const query = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v !== "" && v != null),
  );
  return http(`${path}${query.size ? `?${query}` : ""}`, {
    authenticated: true,
    signal,
  });
}
/** Persist an action; leave HTTP validation and conflicts visible to the caller. */
export function write(path, body, method = "POST") {
  return http(path, { authenticated: true, method, body });
}
