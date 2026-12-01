/** Mount authenticated demand reads and CSRF-protected lifecycle writes. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Reuse the opaque session boundary for every endpoint. */
export function demandRoutes() {
  const router = Router();
  router.get("/demands", requireAuth, handle("list"));
  router.get("/demand/summary", requireAuth, handle("summary"));
  router.get("/demands/:id", requireAuth, handle("detail"));
  router.post(
    "/demands",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("create"),
  );
  router.patch(
    "/demands/:id",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("patch"),
  );
  router.post(
    "/demands/:id/transition",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("transition"),
  );
  router.post(
    "/demands/:id/request-approval",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("requestApproval"),
  );
  return router;
}
