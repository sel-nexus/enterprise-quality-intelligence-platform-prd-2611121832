/** Translate validated production operations into HTTP responses. */
import { RequestHandler } from "express";
import * as service from "./service";
import { Kind } from "./schema";
/** Forward rejected promises to the standard error boundary. */
export function handle(
  k: Kind,
  op: "list" | "detail" | "create" | "patch" | "createTest",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const a = req.actor!;
      let result;
      if (op === "list") result = await service.list(a, k, req.query);
      else if (op === "detail")
        result = await service.detail(a, k, req.params.id);
      else if (op === "create")
        result = await service.create(a, k, req.body, req.requestId);
      else if (op === "patch")
        result = await service.patch(
          a,
          k,
          req.params.id,
          req.body,
          req.requestId,
        );
      else
        result = await service.createTest(
          a,
          req.params.id,
          req.body,
          req.requestId,
        );
      res.status(op === "create" ? 201 : 200).json(await service.response(a,result));
    } catch (e) {
      next(e);
    }
  };
}
