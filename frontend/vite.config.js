/** Configure independent browser builds, same-origin proxying, and component tests. */
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react()],
    server: {
      host: "0.0.0.0",
      port: Number(env.FRONTEND_PORT),
      strictPort: true,
      proxy: { "/api": { target: env.API_PROXY_TARGET, changeOrigin: false } },
    },
    test: {
      environment: "jsdom",
      setupFiles: ["tests/setup.js"],
      include: ["src/**/*.test.jsx"],
    },
  };
});
