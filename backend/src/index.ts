/** Start the API after non-destructive migrations and optional synthetic seed. */
import { createApp } from "./app";
import { bootstrap } from "./db/bootstrap";
import { db } from "./db/client";
import { config } from "./config";
import { initializeProduction } from "./db/production-seed";
import {
  startupStage,
  reportStartupFailure,
} from "./platform/startup-diagnostics";
/** Initialize persisted state and release listener/pool on termination. */
export async function start(): Promise<void> {
  await bootstrap();
  if (config.initializeProduction)
    await startupStage("production-initialization", () =>
      initializeProduction(db, config),
    );
  if (config.seedOnStartup && config.NODE_ENV !== "production") {
    // Keep the separately owned seeder outside the production compiler root.
    const { execFileSync } = await import("node:child_process");
    await startupStage("development-seed", () =>
      execFileSync(
        process.execPath,
        ["node_modules/tsx/dist/cli.mjs", "prisma/seed.ts"],
        { stdio: "pipe" },
      ),
    );
  }
  const server = await startupStage(
    "listener",
    () =>
      new Promise<ReturnType<ReturnType<typeof createApp>["listen"]>>(
        (resolve, reject) => {
          const listener = createApp().listen(config.PORT, () => {
            listener.removeListener("error", reject);
            resolve(listener);
          });
          listener.once("error", reject);
        },
      ),
  );
  const stop = () => {
    server.close(() => {
      db.$disconnect()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
if (require.main === module)
  start().catch((error: unknown) => {
    reportStartupFailure(error, "api-startup");
    process.exitCode = 1;
  });
