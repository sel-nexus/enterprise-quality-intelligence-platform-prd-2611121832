/** Mount own-user profile settings with the existing session, origin and CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Compose the seven personal workspace operations. */
export function profileRoutes() {
  const r = Router();
  r.use(requireAuth);
  r.get("/profile", handle("profile"));
  r.patch("/profile", requireOrigin, requireCsrf, handle("patchProfile"));
  r.get("/preferences", handle("preferences"));
  r.patch(
    "/preferences",
    requireOrigin,
    requireCsrf,
    handle("patchPreferences"),
  );
  r.get("/bookmarks", handle("bookmarks"));
  r.post("/bookmarks", requireOrigin, requireCsrf, handle("createBookmark"));
  r.delete(
    "/bookmarks/:id",
    requireOrigin,
    requireCsrf,
    handle("deleteBookmark"),
  );
  return r;
}
