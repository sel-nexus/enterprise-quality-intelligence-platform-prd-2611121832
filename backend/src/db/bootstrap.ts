/** Provision only the env-named database and apply committed Prisma migrations. */
import { Client } from "pg";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { config, databaseUrl } from "../config";
import {
  startupStage,
  reportStartupFailure,
} from "../platform/startup-diagnostics";
/** Ensure the target exists without resetting any database or schema. */
export async function bootstrap(name: string = config.DB_NAME): Promise<void> {
  if (!/^[a-z][a-z0-9_]{2,62}$/.test(name))
    throw new Error("Invalid database name");
  const client = new Client({ connectionString: config.DATABASE_URL });
  let failed = false;
  try {
    await startupStage("connection", () => client.connect());
    if (
      !(
        await startupStage("database-existence", () =>
          client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]),
        )
      ).rowCount
    ) {
      await startupStage("database-provisioning", async () => {
        try {
          await client.query(`CREATE DATABASE "${name}"`);
        } catch (error) {
          if (
            !(
              typeof error === "object" &&
              error !== null &&
              "code" in error &&
              error.code === "42P04"
            )
          )
            throw error;
        }
      });
    }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    // Cleanup must not replace the original connection/provisioning diagnostic.
    try {
      await startupStage("connection-close", () => client.end());
    } catch (error) {
      if (!failed) throw error;
    }
  }
  await startupStage("migrate-deploy", () =>
    execFileSync(
      process.execPath,
      ["node_modules/prisma/build/index.js", "migrate", "deploy"],
      {
        cwd: path.resolve(__dirname, "../.."),
        env: { ...process.env, DATABASE_URL: databaseUrl(name) },
        stdio: "pipe",
      },
    ),
  );
}
if (require.main === module)
  bootstrap().catch((error: unknown) => {
    reportStartupFailure(error, "database-bootstrap");
    process.exitCode = 1;
  });
