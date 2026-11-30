/** Mount protected procedure, review, waiver, risk and exception business workflows. */
import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { requireOrigin, requireCsrf } from "../../middleware/security";
import { handle, reviewers } from "./controller";
import { kinds } from "./schema";
/** Apply persisted sessions and mutation proofs to every governance action. */
export function governanceRoutes() {
  const router = Router();
  router.use(requireAuth);
  router.get("/governance/reviewers", reviewers);
  router.get("/governance/summary", handle("summary"));
  for (const kind of kinds) {
    router.get("/" + kind, handle("list", kind));
    router.get("/" + kind + "/:id", handle("detail", kind));
    router.post("/" + kind, requireOrigin, requireCsrf, handle("create", kind));
    router.patch(
      "/" + kind + "/:id",
      requireOrigin,
      requireCsrf,
      handle("patch", kind),
    );
    router.post(
      "/" + kind + "/:id/evidence",
      requireOrigin,
      requireCsrf,
      handle("evidence", kind),
    );
    if (kind !== "procedures")
      router.post(
        "/" + kind + "/:id/decision",
        requireOrigin,
        requireCsrf,
        handle("decide", kind),
      );
    if (["risk-acceptances", "policy-exceptions"].includes(kind))
      router.delete(
        "/" + kind + "/:id",
        requireOrigin,
        requireCsrf,
        handle("withdraw", kind),
      );
  }
  return router;
}
