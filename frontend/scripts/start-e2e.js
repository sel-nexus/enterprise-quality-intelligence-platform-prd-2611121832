/** Start only runner-owned API, worker and Vite processes; never kill existing listeners. */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { tmpdir } from "node:os";
import { accessSync, constants, statSync } from "node:fs";
import { loadEnv } from "vite";
export const frontendDir = fileURLToPath(new URL("../", import.meta.url));
const backendDir = path.resolve(frontendDir, "../backend");

/** Load tier configuration with exported environment taking precedence over .env files. */
export function e2eEnvironment() {
  const env = {
    ...loadEnv("development", backendDir, ""),
    ...loadEnv("development", frontendDir, ""),
    ...process.env,
  };
  // Keep child IPC paths short in Linux guests; never change the parent's environment.
  // Honor an explicitly supplied TMPDIR. Other platforms retain their native temp contract.
  if (!env.TMPDIR && process.platform === "linux") {
    try {
      accessSync("/tmp", constants.W_OK | constants.X_OK);
      env.TMPDIR = statSync("/tmp").isDirectory() ? "/tmp" : tmpdir();
    } catch {
      env.TMPDIR = tmpdir();
    }
  }
  const base = new URL(env.E2E_BASE_URL);
  const api = new URL(env.API_PROXY_TARGET);
  for (const url of [base, api]) {
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    ) {
      throw new Error("Runner-owned startup requires local HTTP URLs.");
    }
  }
  if (
    Number(base.port || 80) !== Number(env.FRONTEND_PORT) ||
    Number(api.port || 80) !== Number(env.PORT)
  ) {
    throw new Error(
      "E2E_BASE_URL / FRONTEND_PORT and API_PROXY_TARGET / PORT must agree.",
    );
  }
  if (env.NODE_ENV === "production")
    throw new Error("Do not run E2E startup against production.");
  env.CORS_ORIGINS = [
    ...new Set([
      ...(env.CORS_ORIGINS ?? "").split(",").filter(Boolean),
      base.origin,
    ]),
  ].join(",");
  return env;
}

/** Reserve/check a listener briefly; occupied ports are a blocker, not a cleanup target. */
async function checkPort(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(port), "0.0.0.0", resolve);
  });
  await new Promise((resolve) => server.close(resolve));
}

/** Return a teardown handle after actual API, worker heartbeat and frontend proxy readiness. */
export async function startStack() {
  const env = e2eEnvironment();
  const owned = new Set();
  let stopping = false;
  let failure;
  const handlers = {};
  const groupSignal = (child, signal) => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null)
      return;
    try {
      if (process.platform === "win32") child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH")
        console.error("Owned-process shutdown failed:", error.message);
    }
  };
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    for (const [signal, handler] of Object.entries(handlers))
      process.removeListener(signal, handler);
    const children = [...owned];
    const exited = Promise.all(
      children.map((child) =>
        child.exitCode !== null || child.signalCode !== null
          ? Promise.resolve()
          : new Promise((resolve) => child.once("close", resolve)),
      ),
    );
    for (const child of children) groupSignal(child, "SIGTERM");
    let timer;
    await Promise.race([
      exited,
      new Promise((resolve) => {
        timer = setTimeout(resolve, 10000);
      }),
    ]);
    clearTimeout(timer);
    for (const child of children) groupSignal(child, "SIGKILL");
    await exited;
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    handlers[signal] = () => {
      void stop().then(() => process.exit(0));
    };
    process.once(signal, handlers[signal]);
  }
  const launch = (label, args, cwd) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      stdio: "inherit",
      detached: process.platform !== "win32",
    });
    owned.add(child);
    child.once("error", (error) => {
      owned.delete(child);
      failure = new Error(`${label}: ${error.message}`);
    });
    child.once("exit", (code, signal) => {
      owned.delete(child);
      if (!stopping) {
        failure = new Error(`${label} exited (${code ?? signal})`);
        void stop().then(() => {
          console.error(failure.message);
          process.exit(1);
        });
      }
    });
    return child;
  };
  const ready = async (url) => {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      if (failure) throw failure;
      if (stopping) throw new Error("Startup interrupted");
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(2000),
        });
        if (response.ok) return;
      } catch (error) {
        if (!["TimeoutError", "AbortError", "TypeError"].includes(error.name))
          throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`Readiness timed out: ${url}`);
  };
  try {
    await checkPort(env.PORT);
    await checkPort(env.FRONTEND_PORT);
    // Parent builds backend first; use its real production entry points, no watchers or shell descendants.
    launch("API", ["dist/index.js"], backendDir);
    await ready(new URL("/api/health", env.API_PROXY_TARGET).href);
    launch("worker", ["dist/worker.js"], backendDir);
    await ready(new URL("/api/ready", env.API_PROXY_TARGET).href);
    launch(
      "frontend",
      [
        "node_modules/vite/bin/vite.js",
        "--host",
        "0.0.0.0",
        "--port",
        env.FRONTEND_PORT,
        "--strictPort",
      ],
      frontendDir,
    );
    await ready(new URL("/api/ready", env.E2E_BASE_URL).href);
    await ready(env.E2E_BASE_URL);
    console.info("Runner-owned EQIP API, worker and frontend ready.");
    return { env, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  startStack().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
