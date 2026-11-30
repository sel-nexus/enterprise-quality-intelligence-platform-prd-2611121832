/** Dispatch declared governance workflows and forward safe errors. */
import { RequestHandler } from "express";
import * as service from "./service";
import { Kind } from "./schema";
/** Keep HTTP transport free of approval policy. */
export function handle(
  operation:
    | "list"
    | "detail"
    | "create"
    | "patch"
    | "decide"
    | "withdraw"
    | "evidence"
    | "summary",
  kind: Kind = "procedures",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = req.actor!;
      let result;
      switch (operation) {
        case "summary":
          result = await service.summary(actor, req.query);
          break;
        case "list":
          result = await service.list(actor, kind, req.query);
          break;
        case "detail":
          result = await service.detail(actor, kind, req.params.id);
          break;
        case "create":
          result = await service.create(actor, kind, req.body, req.requestId);
          break;
        default:
          result = await service[operation](
            actor,
            kind,
            req.params.id,
            req.body,
            req.requestId,
          );
      }
      res
        .status(
          operation === "create" ? 201 : operation === "withdraw" ? 204 : 200,
        )
        .json(result);
    } catch (error) {
      next(error);
    }
  };
}

/** Serve scope-authorized safe reviewer choices without exposing the identity directory. */
export const reviewers: RequestHandler = async (req, res, next) => {
  try {
    const { reviewerChoices } = await import("./repository");
    res.json(await reviewerChoices(req.actor!, req.query));
  } catch (error) {
    next(error);
  }
};
