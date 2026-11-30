/** Send kind-specific asset requests through the existing credentialed HTTP boundary. */
import { http } from "../../api/http";
/** Read a scoped page with cancellation. */
export function listAssets(kind, query = {}, signal) {
  return http(`/application-assets/${kind}?${new URLSearchParams(query)}`, {
    authenticated: true,
    signal,
  });
}
/** Fetch an authorized selection independently of the current inventory page. */
export function getAsset(kind, id, signal) {
  return http(`/application-assets/${kind}/${id}`, { authenticated: true, signal });
}
/** Create a complete discriminated asset. */
export function createAsset(kind, body) {
  return http(`/application-assets/${kind}`, {
    method: "POST",
    body,
    authenticated: true,
  });
}
/** Edit only a versioned persisted asset. */
export function patchAsset(kind, id, body) {
  return http(`/application-assets/${kind}/${id}`, {
    method: "PATCH",
    body,
    authenticated: true,
  });
}
/** Delete a versioned asset using the session's CSRF proof and exact empty response.
 * Raises: Error on network failure, scope denial, conflict or unexpected success status.
 */
export async function deleteAsset(kind, id, version, csrfToken) {
  let response;
  try {
    response = await fetch(
      `${import.meta.env.VITE_API_BASE ?? "/api/v1"}/application-assets/${kind}/${id}`,
      {
        method: "DELETE",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ version }),
      },
    );
  } catch {
    throw new Error("Cannot reach EQIP. Check your connection and try again.");
  }
  if (response.status === 204) return;
  const data = await response.json().catch(() => null);
  if (response.status === 401)
    window.dispatchEvent(new Event("eqip:session-expired"));
  const error = new Error(
    data?.error?.message ?? "Deletion could not be completed.",
  );
  error.status = response.status;
  error.fields = data?.error?.fields ?? {};
  throw error;
}
