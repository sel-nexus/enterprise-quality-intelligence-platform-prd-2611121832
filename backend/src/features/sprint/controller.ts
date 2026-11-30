/** Adapt authenticated sprint requests to validated services. */
import { RequestHandler } from "express";
import * as service from "./service";
import { Kind } from "./schema";
/** Bind an allowlisted operation and forward safe failures. */
export function handle(
  kind: Kind,
  operation: "list" | "detail" | "write" | "quality",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (operation === "quality")
        res.json(await service.quality(actor, req.query));
      else if (operation === "list")
        res.json(await service.list(actor, kind, req.query));
      else if (operation === "detail")
        res.json(await service.detail(actor, kind, req.params.id));
      else
        res
          .status(req.method === "POST" ? 201 : 200)
          .json(
            await service.write(
              actor,
              kind,
              req.body,
              req.requestId,
              req.params.id,
            ),
          );
    } catch (error) {
      next(error);
    }
  };
}
