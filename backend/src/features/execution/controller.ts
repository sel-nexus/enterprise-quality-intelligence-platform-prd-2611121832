/** Bind authenticated execution transport to validated service operations. */
import { RequestHandler } from "express";
import * as service from "./service";
/** Forward all failures through standardized safe API errors. */
export function handle(
  operation:
    | "create"
    | "list"
    | "detail"
    | "rerun"
    | "analysis"
    | "evidence"
    | "evidenceList"
    | "summary"
    | "favorite",
): RequestHandler {
  return async (req, res, next) => {
    try {
      const actor = req.actor!;
      let data;
      switch (operation) {
        case "create":
          data = await service.create(actor, req.body, req.requestId);
          break;
        case "list":
          data = await service.list(actor, req.query);
          break;
        case "detail":
          data = await service.detail(actor, req.params.id);
          break;
        case "rerun":
          data = await service.rerun(
            actor,
            req.params.id,
            req.body,
            req.requestId,
          );
          break;
        case "analysis":
          data = await service.analysis(
            actor,
            req.params.id,
            req.params.resultId,
            req.body,
            req.requestId,
          );
          break;
        case "evidence":
          data = await service.evidence(actor, req.body, req.requestId);
          break;
        case "evidenceList":
          data = await service.evidenceList(actor, req.query);
          break;
        case "summary":
          data = await service.summary(actor, req.query);
          break;
        case "favorite":
          data = await service.favorite(
            actor,
            req.params.id,
            req.body,
            req.requestId,
          );
      }
      res
        .status(
          operation === "create" || operation === "rerun"
            ? 202
            : operation === "evidence"
              ? 201
              : 200,
        )
        .json(data);
    } catch (error) {
      next(error);
    }
  };
}
