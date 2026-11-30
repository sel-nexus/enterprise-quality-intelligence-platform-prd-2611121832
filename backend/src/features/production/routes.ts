/** Mount protected production observation and feedback endpoints. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
import { Kind } from "./schema";
/** Reuse session, origin and CSRF guards for every unsafe operation. */
export function productionRoutes() {
  const router = Router();
  router.use(requireAuth);
  for (const [path, kind] of [
    ["deployments", "deployments"],
    ["production-events", "events"],
    ["lessons", "lessons"],
  ] as [string, Kind][]) {
    router.get(`/${path}`, handle(kind, "list"));
    router.get(`/${path}/:id`, handle(kind, "detail"));
    router.post(`/${path}`, requireOrigin, requireCsrf, handle(kind, "create"));
    router.patch(
      `/${path}/:id`,
      requireOrigin,
      requireCsrf,
      handle(kind, "patch"),
    );
  }
  router.post(
    "/lessons/:id/create-test",
    requireOrigin,
    requireCsrf,
    handle("lessons", "createTest"),
  );
  return router;
}
