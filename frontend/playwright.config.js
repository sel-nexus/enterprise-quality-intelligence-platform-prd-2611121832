/** Leave live tier startup with the parent while enforcing the exact Chromium runner. */
import { defineConfig } from "@playwright/test";
import { loadEnv } from "vite";
const env = loadEnv("development", process.cwd(), "");
export default defineConfig({
  testDir: "./e2e",
  timeout: 30000,
  use: {
    baseURL: env.E2E_BASE_URL,
    channel: "chromium",
    trace: "retain-on-failure",
  },
  workers: 1,
});
