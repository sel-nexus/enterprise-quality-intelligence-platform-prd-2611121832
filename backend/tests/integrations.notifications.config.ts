/** Run only notification regression cases with minimal isolated PostgreSQL fixtures. */
import { defineConfig } from "vitest/config";
import dotenv from "dotenv";
dotenv.config();
process.env.NODE_ENV = "test";
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/integrations.notifications.api.test.ts"],
    setupFiles: ["tests/integrations.notifications.setup.ts"],
    fileParallelism: false,
    isolate: true,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
