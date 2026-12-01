/** Translate validated graph HTTP requests to safe service operations. */
import { RequestHandler } from "express";
import { z } from "zod";
import * as service from "./service";
/** Forward all async errors to the common error envelope. */
export function handle(
  action: "list" | "query" | "create" | "delete" | "node",
): RequestHandler {
  return async (req, res, next) => {
    try {
      if (action === "list")
        res.json(
          await service.query(req.actor!, { ...req.query, mode: "search" }),
        );
      else if (action === "query")
        res.json(await service.query(req.actor!, req.body));
      else if (action === "node")
        res
          .status(201)
          .json(await service.createNode(req.actor!, req.body, req.requestId));
      else if (action === "create")
        res
          .status(201)
          .json(await service.createEdge(req.actor!, req.body, req.requestId));
      else {
        await service.deleteEdge(
          req.actor!,
          z.string().uuid().parse(req.params.id),
          req.body,
          req.requestId,
        );
        res.status(204).end();
      }
    } catch (error) {
      next(error);
    }
  };
}
