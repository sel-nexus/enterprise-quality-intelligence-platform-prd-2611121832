/** Let Playwright own the live stack and its bounded teardown. */
import { defineConfig } from "@playwright/test";
import { e2eEnvironment, frontendDir } from "./scripts/start-e2e.js";
const env = e2eEnvironment();
export default defineConfig({
  testDir: "./e2e",
  timeout: 30000,
  use: {
    baseURL: env.E2E_BASE_URL,
    channel: "chromium",
    trace: "retain-on-failure",
  },
  workers: 1,
  webServer: {
    command: "node scripts/start-e2e.js",
    cwd: frontendDir,
    url: new URL("/api/ready", env.E2E_BASE_URL).href,
    env,
    reuseExistingServer: false,
    timeout: 180000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 15000 },
    stdout: "pipe",
    stderr: "pipe",
  },
});
