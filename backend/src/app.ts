import { reportingRoutes } from "./features/reporting/routes";
import { profileRoutes } from "./features/profile/routes";
import {adminRoutes} from "./features/admin/routes";
import {capacityRoutes} from "./features/capacity/routes";
import { demandRoutes } from "./features/demand/routes";
import { graphRoutes } from "./features/graph/routes";
import { agentsRoutes } from "./features/agents/routes";
import { intelligenceRoutes } from "./features/intelligence/routes";
import { captureUsage } from "./features/intelligence/service";
import { productionRoutes } from "./features/production/routes";
import { integrationsRoutes } from "./features/integrations/routes";
import { governanceRoutes } from "./features/governance/routes";
import { releasesRoutes } from "./features/releases/routes";
/** Compose the identity API with bounded input and safe errors. */
import { testdataRoutes } from "./features/testdata/routes";
import { environmentsRoutes } from "./features/environments/routes";
import { schedulingRoutes } from "./features/scheduling/routes";
import express from "express";
import { executionRoutes } from "./features/execution/routes";
import { sprintRoutes } from "./features/sprint/routes";
import { repositoryRoutes } from "./features/repository/routes";
import { assetsRoutes } from "./features/assets/routes";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { config } from "./config";
import { isAllowedOrigin } from "./middleware/security";
import { db } from "./db/client";
import { applicationsRoutes } from "./features/applications/routes";
import { identityRoutes } from "./features/identity/routes";
import { errorHandler, AppError } from "./middleware/errors";
/** Create a testable application without opening a network listener. */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // Backend is private and receives requests only from the single routing proxy.
  // Never trust arbitrary earlier entries in a client-supplied forwarding chain.
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader("X-Request-Id", req.requestId);
    next();
  });
  app.use(helmet());
  app.use(cors((req, callback) => callback(null, {
    origin: isAllowedOrigin(req as express.Request, req.headers.origin ?? ""),
    credentials: true,
  })));
  app.use(express.json({ limit: "16kb" }));
  app.use(cookieParser());
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });
  /** Readiness is separate from dependency-free liveness and exposes no worker identities. */
  app.get("/api/ready", async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      const worker = await db.workerHeartbeat.findFirst({
        where: {
          status: "Running",
          seenAt: { gte: new Date(Date.now() - Math.max(15000, config.WORKER_POLL_MS * 3)) },
        },
      });
      res.status(worker ? 200 : 503).json({ status: worker ? "ready" : "not-ready" });
    } catch {
      res.status(503).json({ status: "not-ready" });
    }
  });
  app.use(captureUsage);
  app.use("/api/v1", identityRoutes());
  app.use("/api/v1", reportingRoutes());
  app.use("/api/v1", profileRoutes());
  app.use("/api/v1", adminRoutes());
  app.use("/api/v1", intelligenceRoutes());
  app.use("/api/v1", applicationsRoutes());
  app.use("/api/v1", assetsRoutes());
  app.use("/api/v1", repositoryRoutes());
  app.use("/api/v1", sprintRoutes());
  app.use("/api/v1", executionRoutes());
  app.use("/api/v1", schedulingRoutes());
  app.use("/api/v1", environmentsRoutes());
  app.use("/api/v1", testdataRoutes());
  app.use("/api/v1", releasesRoutes());
  app.use("/api/v1", governanceRoutes());
  app.use("/api/v1", integrationsRoutes());
  app.use("/api/v1", productionRoutes());
  app.use("/api/v1", agentsRoutes());
  app.use("/api/v1", graphRoutes());
  app.use("/api/v1", demandRoutes());
  app.use("/api/v1", capacityRoutes());
  app.use((_req, _res, next) => {
    next(
      new AppError(404, "NOT_FOUND", "The requested endpoint does not exist."),
    );
  });
  app.use(errorHandler);
  return app;
}
