/** Mount scoped repository actions behind session, origin and CSRF guards. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle } from "./controller";
/** Declare specific import paths before resource identifiers. */
export function repositoryRoutes() {
  const router = Router();
  router.post(
    "/tests/import",
    requireAuth,
    requireOrigin,
    requireCsrf,
    handle("tests", "import"),
  );
  for (const kind of ["tests", "suites"] as const) {
    router.get(`/${kind}`, requireAuth, handle(kind, "list"));
    router.get(`/${kind}/:id`, requireAuth, handle(kind, "detail"));
    router.post(
      `/${kind}`,
      requireAuth,
      requireOrigin,
      requireCsrf,
      handle(kind, "create"),
    );
    router.patch(
      `/${kind}/:id`,
      requireAuth,
      requireOrigin,
      requireCsrf,
      handle(kind, "patch"),
    );
  }
  router.get("/tests/:id/versions", requireAuth, handle("tests", "versions"));
  for (const operation of ["clone", "approve", "retire"] as const)
    router.post(
      `/tests/:id/${operation}`,
      requireAuth,
      requireOrigin,
      requireCsrf,
      handle("tests", operation),
    );
  return router;
}
