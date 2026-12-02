/** Implement only the approved identity HTTP contract. */
import { http } from "../../api/http";
/** Authenticate using explicit synthetic credentials, never a client persona. */
export const login = (body) => http("/auth/login", { method: "POST", body });
/** Restore a cookie session and its current server-resolved scope. */
export const me = (notifyExpiry = true, signal) =>
  http("/auth/me", { authenticated: notifyExpiry, signal });
/** Revoke the current session with its CSRF proof. */
export const logout = () =>
  http("/auth/logout", {
    method: "POST",
    authenticated: true,
    notifyExpiry: false,
  });
/** Submit pending intake that cannot grant privileges. */
export const requestAccess = (body) =>
  http("/access-requests", { method: "POST", body, authenticated: true });
