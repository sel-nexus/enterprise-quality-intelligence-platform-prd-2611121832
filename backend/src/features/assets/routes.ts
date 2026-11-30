/** Mount kind-discriminated asset CRUD using existing session, origin and CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Protect all asset writes without changing identity policy. */
export function assetsRoutes() {
  const router = Router();
  const path = "/application-assets/:kind";
  router.get(path, requireAuth, handle("list"));
  router.get(`${path}/:id`, requireAuth, handle("detail"));
  router.post(path, requireAuth, requireOrigin, requireCsrf, handle("create"));
  router.patch(
    `${path}/:id`,
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("patch"),
  );
  router.delete(
    `${path}/:id`,
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("delete"),
  );
  return router;
}
