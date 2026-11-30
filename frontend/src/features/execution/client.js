/** Use the real session-protected execution API for every business action. */
import { http } from "../../api/http";
/** Read cancellable execution inventory or summary. */
export function read(path, params = {}, signal) {
  return http(`${path}?${new URLSearchParams(params)}`, {
    authenticated: true,
    signal,
  });
}
/** Persist a validated action through the API, never browser storage. */
export function write(path, body, method = "POST") {
  return http(path, { authenticated: true, method, body });
}
