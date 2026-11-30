/** Forward transport failures to the shared safe error middleware. */
import { RequestHandler } from "express";
import * as service from "./service";
/** Dispatch authenticated asset operations and preserve REST success statuses. */
export function handle(
  operation: "list" | "detail" | "create" | "patch" | "delete",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const { kind, id } = req.params;
      const actor = req.actor!;
      if (operation === "list")
        res.json(await service.listAssets(actor, kind, req.query));
      else if (operation === "detail")
        res.json(await service.getAsset(actor, kind, id));
      else if (operation === "create")
        res
          .status(201)
          .json(
            await service.createAsset(actor, kind, req.body, req.requestId),
          );
      else if (operation === "patch")
        res.json(
          await service.patchAsset(actor, kind, id, req.body, req.requestId),
        );
      else {
        await service.deleteAsset(actor, kind, id, req.body, req.requestId);
        res.status(204).end();
      }
    } catch (error) {
      next(error);
    }
  };
}
