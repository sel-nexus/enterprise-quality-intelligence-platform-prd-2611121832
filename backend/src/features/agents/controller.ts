/** Translate agents operations through the standard HTTP error boundary. */
import { RequestHandler } from "express";
import * as service from "./service";
export type Operation =
  | "agents"
  | "prompts"
  | "runs"
  | "recommendations"
  | "detail"
  | "create"
  | "patch"
  | "createPrompt"
  | "submit"
  | "runDetail"
  | "review";
/** Forward rejected validation and policy promises without leaking session material. */
export function handle(op: Operation): RequestHandler {
  return async (req, res, next) => {
    try {
      const a = req.actor!;
      let result;
      if (["agents", "prompts", "runs", "recommendations"].includes(op))
        result = await service.list(
          a,
          op as "agents" | "prompts" | "runs" | "recommendations",
          req.query,
        );
      else if (op === "detail") result = await service.detail(a, req.params.id);
      else if (op === "create")
        result = await service.create(a, req.body, req.requestId);
      else if (op === "patch")
        result = await service.patch(a, req.params.id, req.body, req.requestId);
      else if (op === "createPrompt")
        result = await service.createPrompt(a, req.body, req.requestId);
      else if (op === "submit")
        result = await service.submit(a, req.body, req.requestId);
      else if (op === "runDetail")
        result = await service.runDetail(a, req.params.id);
      else
        result = await service.review(
          a,
          req.params.id,
          req.body,
          req.requestId,
        );
      res
        .status(
          op === "submit"
            ? 202
            : ["create", "createPrompt"].includes(op)
              ? 201
              : 200,
        )
        .json(result);
    } catch (e) {
      next(e);
    }
  };
}
