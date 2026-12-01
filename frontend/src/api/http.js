/** Send credentialed requests and keep only the non-secret CSRF proof in memory. */
let proof = null;
/** Replace the session mutation proof after login, restoration, or logout. */
export function setCsrfToken(value) {
  proof = value;
}
/** Fetch safe API JSON and surface transport errors without raw server payloads.
 * Args: path: Version-relative endpoint. options: Request and session behavior.
 * Returns: Parsed response body.
 * Raises: Error: HTTP or network request failed.
 */
export async function http(
  path,
  { method = "GET", body, authenticated = false, signal } = {},
) {
  let response;
  try {
    response = await fetch(
      `${import.meta.env.VITE_API_BASE ?? "/api/v1"}${path}`,
      {
        method,
        credentials: "include",
        signal,
        headers: {
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(authenticated && method !== "GET" && proof
            ? { "X-CSRF-Token": proof }
            : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
  } catch (cause) {
    if (cause.name === "AbortError") throw cause;
    throw new Error("Cannot reach EQIP. Check your connection and try again.");
  }
  if (response.status === 204 && response.ok) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && authenticated) {
      proof = null;
      window.dispatchEvent(new Event("eqip:session-expired"));
    }
    const error = new Error(
      data?.error?.message ?? "The request could not be completed.",
    );
    error.status = response.status;
    error.fields = data?.error?.fields ?? {};
    throw error;
  }
  if (!data) throw new Error("EQIP returned an unreadable response.");
  return data;
}
