/** Start the API after non-destructive migrations and optional synthetic seed. */
import { createApp } from "./app";
import { bootstrap } from "./db/bootstrap";
import { db } from "./db/client";
import { config } from "./config";
/** Initialize persisted state and release listener/pool on termination. */
async function start(): Promise<void> {
  await bootstrap();
  if (config.seedOnStartup) {
    // Keep the separately owned seeder outside the production compiler root.
    const { execFileSync } = await import("node:child_process");
    execFileSync(
      process.execPath,
      ["node_modules/tsx/dist/cli.mjs", "prisma/seed.ts"],
      { stdio: "inherit" },
    );
  }
  const server = createApp().listen(config.PORT, () =>
    console.info("EQIP API listening"),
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
start().catch(() => {
  console.error(
    "API startup failed; verify runtime configuration and database availability.",
  );
  process.exitCode = 1;
});
