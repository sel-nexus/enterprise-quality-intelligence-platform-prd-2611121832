/** Dispatch repository transport and forward all failures to safe error middleware. */
import { RequestHandler } from "express";
import * as service from "./service";
/** Bind a typed operation to authenticated request inputs. */
export function handle(
  kind: "tests" | "suites",
  operation:
    | "list"
    | "detail"
    | "create"
    | "patch"
    | "versions"
    | "import"
    | "clone"
    | "approve"
    | "retire",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = req.actor!;
      const id = req.params.id;
      if (operation === "list")
        res.json(await service.list(actor, kind, req.query));
      else if (operation === "detail")
        res.json(await service.detail(actor, kind, id));
      else if (operation === "versions")
        res.json(await service.versions(actor, id));
      else if (operation === "import")
        res
          .status(201)
          .json(await service.importTests(actor, req.body, req.requestId));
      else if (operation === "create" || operation === "patch")
        res
          .status(operation === "create" ? 201 : 200)
          .json(
            kind === "tests"
              ? operation === "create"
                ? await service.createTest(actor, req.body, req.requestId)
                : await service.patchTest(actor, id, req.body, req.requestId)
              : await service.writeSuite(
                  actor,
                  req.body,
                  req.requestId,
                  operation === "patch" ? id : undefined,
                ),
          );
      else
        res.json(
          await service.action(actor, id, operation, req.body, req.requestId),
        );
    } catch (error) {
      next(error);
    }
  };
}
