/** Translate validated identity operations into safe HTTP responses. */
import { RequestHandler } from "express";
import { config } from "../../config";
import { cookieOptions } from "../../middleware/security";
import { AppError } from "../../middleware/errors";
import * as service from "./service";
/** Issue an HttpOnly cookie and public session projection. */
export const login: RequestHandler = async (req, res, next) => {
  try {
    const previous: unknown = req.cookies?.eqip_session;
    const result = await service.login(
      req.body,
      typeof previous === "string" ? previous : undefined,
      req.requestId,
    );
    res.cookie("eqip_session", result.token, {
      ...cookieOptions,
      maxAge: config.SESSION_TTL_SECONDS * 1000,
    });
    res.status(200).json(result.dto);
  } catch (error) {
    next(error);
  }
};
/** Return fresh current identity without exposing stored session or credential hashes. */
export const me: RequestHandler = async (req, res, next) => {
  try {
    res.status(200).json((await service.resolveSession(req.sessionToken)).dto);
  } catch (error) {
    next(error);
  }
};
/** Revoke the authenticated session before clearing the browser cookie. */
export const logout: RequestHandler = async (req, res, next) => {
  try {
    if (!req.actor)
      throw new AppError(401, "SESSION_REQUIRED", "Sign in to continue.");
    await service.logout(req.actor, req.requestId);
    res.clearCookie("eqip_session", cookieOptions);
    res.status(200).json({ status: "LoggedOut" });
  } catch (error) {
    next(error);
  }
};
/** Accept pending access intake without granting privileges. */
export const requestAccess: RequestHandler = async (req, res, next) => {
  try {
    res.status(201).json(await service.requestAccess(req.body, req.requestId));
  } catch (error) {
    next(error);
  }
};
