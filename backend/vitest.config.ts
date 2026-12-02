/** Run database-backed identity tests sequentially with an isolated schema per file. */
import { defineConfig } from "vitest/config";
import dotenv from "dotenv";
dotenv.config();
process.env.NODE_ENV = "test";
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    fileParallelism: false,
    isolate: true,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
