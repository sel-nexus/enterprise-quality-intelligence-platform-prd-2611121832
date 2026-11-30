/** Mount sprint maintenance behind real session, origin and CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Register explicit quality and traceability endpoints. */
export function sprintRoutes() {
  const router = Router();
  router.get("/sprints/quality", requireAuth, handle("stories", "quality"));
  for (const kind of ["requirements", "stories", "defects"] as const) {
    router.get(`/${kind}`, requireAuth, handle(kind, "list"));
    router.get(`/${kind}/:id`, requireAuth, handle(kind, "detail"));
    router.post(
      `/${kind}`,
      requireAuth,
      requireOrigin,
      requireCsrf,
      handle(kind, "write"),
    );
    router.patch(
      `/${kind}/:id`,
      requireAuth,
      requireOrigin,
      requireCsrf,
      handle(kind, "write"),
    );
  }
  return router;
}
