/** Use the credentialed backend for all personal workspace state. */
import { http } from "../../api/http";
export const profile = (signal) =>
  http("/profile", { authenticated: true, signal });
export const preferences = (signal) =>
  http("/preferences", { authenticated: true, signal });
export const bookmarks = (query = {}, signal) =>
  http("/bookmarks?" + new URLSearchParams(query), {
    authenticated: true,
    signal,
  });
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
