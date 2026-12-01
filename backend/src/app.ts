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
import { applicationsRoutes } from "./features/applications/routes";
import { identityRoutes } from "./features/identity/routes";
import { errorHandler, AppError } from "./middleware/errors";
/** Create a testable application without opening a network listener. */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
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
  app.use(cors({ origin: config.origins, credentials: true }));
  app.use(express.json({ limit: "16kb" }));
  app.use(cookieParser());
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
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
