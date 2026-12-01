/** Mount graph exploration and CSRF-protected reviewed relationship edits. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Reuse the server-managed session boundary for every graph operation. */
export function graphRoutes() {
  const router = Router();
  router.get("/graph", requireAuth, handle("list"));
  router.post(
    "/graph/query",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("query"),
  );
  router.post(
    "/graph/edges",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("create"),
  );
  router.post(
    "/graph/nodes",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("node"),
  );
  router.delete(
    "/graph/edges/:id",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("delete"),
  );
  return router;
}
