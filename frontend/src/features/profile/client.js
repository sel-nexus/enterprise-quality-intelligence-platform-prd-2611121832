/** Use the credentialed backend for all personal workspace state. */
import { http } from "../../api/http";
export const profile = () => http("/profile", { authenticated: true });
export const preferences = () => http("/preferences", { authenticated: true });
export const bookmarks = (query = {}) =>
  http("/bookmarks?" + new URLSearchParams(query), { authenticated: true });
export const saveProfile = (body) =>
  http("/profile", { method: "PATCH", body, authenticated: true });
export const savePreferences = (body) =>
  http("/preferences", { method: "PATCH", body, authenticated: true });
export const addBookmark = (body) =>
  http("/bookmarks", { method: "POST", body, authenticated: true });
/** Accept the documented empty delete response without weakening JSON checks elsewhere. */
export const removeBookmark = (id, version) =>
  http("/bookmarks/" + encodeURIComponent(id), {
    method: "DELETE",
    body: { version },
    authenticated: true,
  });
