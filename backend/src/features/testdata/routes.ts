/** Protect every metadata workflow using existing session, origin and CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Mount inventory, details and explicit audited actions. */
export function testdataRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/datasets", handle("list"));
  router.get("/datasets/:id", handle("detail"));
  router.post("/datasets", requireOrigin, requireCsrf, handle("create"));
  router.patch("/datasets/:id", requireOrigin, requireCsrf, handle("patch"));
  for (const action of ["provision", "refresh", "mask", "retire"] as const)
    router.post(
      `/datasets/:id/${action}`,
      requireOrigin,
      requireCsrf,
      handle(action),
    );
  router.get("/data-requests", handle("requests"));
  router.get("/data-requests/:id", handle("requestDetail"));
  router.post(
    "/data-requests",
    requireOrigin,
    requireCsrf,
    handle("requestCreate"),
  );
  router.post(
    "/data-requests/:id/action",
    requireOrigin,
    requireCsrf,
    handle("requestAction"),
  );
  return router;
}
