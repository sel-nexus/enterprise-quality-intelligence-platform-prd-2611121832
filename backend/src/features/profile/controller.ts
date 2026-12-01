/** Adapt authenticated HTTP requests to the personal workspace service. */
import { RequestHandler } from "express";
import * as service from "./service";
import { z } from "zod";
import { bookmarkQuery } from "./schema";
/** Forward all validation and transaction errors to the standard error boundary. */
export function handle(
  action:
    | "profile"
    | "patchProfile"
    | "preferences"
    | "patchPreferences"
    | "bookmarks"
    | "createBookmark"
    | "deleteBookmark",
): RequestHandler {
  return async (req, res, next) => {
    try {
      if (action !== "bookmarks") z.object({}).strict().parse(req.query);
      const a = req.actor!;
      let result;
      switch (action) {
        case "profile":
          result = await service.getProfile(a);
          break;
        case "patchProfile":
          result = await service.patchProfile(a, req.body, req.requestId);
          break;
        case "preferences":
          result = await service.getPreferences(a);
          break;
        case "patchPreferences":
          result = await service.patchPreferences(a, req.body, req.requestId);
          break;
        case "bookmarks":
          result = await service.getBookmarks(a, bookmarkQuery.parse(req.query));
          break;
        case "createBookmark":
          result = await service.createBookmark(a, req.body, req.requestId);
          break;
        case "deleteBookmark":
          z.object({ version: z.number().int().positive() })
            .strict()
            .parse(req.body);
          await service.deleteBookmark(
            a,
            req.params.id,
            req.body,
            req.requestId,
          );
          res.status(204).end();
          return;
      }
      res.status(action === "createBookmark" ? 201 : 200).json(result);
    } catch (e) {
      next(e);
    }
  };
}
