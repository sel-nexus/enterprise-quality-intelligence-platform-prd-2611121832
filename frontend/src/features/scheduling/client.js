/** Send scheduling requests through the existing credentialed CSRF client. */
import { http } from "../../api/http";
/** Read scoped schedules, suites or automation data with cancellation. */
export function read(path, filters = {}, signal) {
  const query = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v),
  );
  return http(`${path}${query.size ? `?${query}` : ""}`, {
    authenticated: true,
    signal,
  });
}
/** Persist schedule CRUD and actions, handling the documented bodyless delete. */
export async function write(path, body, method = "POST") {
  if (method !== "DELETE")
    return http(path, { authenticated: true, body, method });
  const session = await http("/auth/me", { authenticated: true });
  let response;
  try {
    response = await fetch(`${import.meta.env.VITE_API_BASE ?? "/api/v1"}${path}`, {
      method: "DELETE", credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach EQIP. Check your connection and try again.");
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  const error = new Error(data?.error?.message ?? "Schedule deletion failed.");
  error.status = response.status;
  if (response.status === 401) window.dispatchEvent(new Event("eqip:session-expired"));
  throw error;
}
