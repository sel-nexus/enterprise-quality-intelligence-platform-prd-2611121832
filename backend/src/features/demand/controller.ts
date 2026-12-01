/** Translate demand HTTP requests without persistence or business policy. */
import { RequestHandler } from "express";
import * as service from "./service";
/** Forward errors to the standard envelope. */
export function handle(
  action:
    | "list"
    | "create"
    | "detail"
    | "patch"
    | "transition"
    | "requestApproval"
    | "summary",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const a = req.actor!;
      let result;
      if (action === "list" || action === "summary")
        result = await service[action](a, req.query);
      else if (action === "create")
        result = await service.create(a, req.body, req.requestId);
      else if (action === "detail")
        result = await service.detail(a, req.params.id);
      else
        result = await service[action](
          a,
          req.params.id,
          req.body,
          req.requestId,
        );
      res.status(action === "create" ? 201 : 200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
