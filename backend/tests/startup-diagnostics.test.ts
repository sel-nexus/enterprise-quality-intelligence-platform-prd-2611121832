/** Fault injection proves startup diagnostics never serialize private error contents. */
import { afterEach, expect, it, vi } from "vitest";
import { Client } from "pg";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import * as bootstrapModule from "../src/db/bootstrap";
import * as production from "../src/db/production-seed";
import * as app from "../src/app";
import * as jobs from "../src/platform/jobs";
import { config } from "../src/config";
import { start } from "../src/index";
import { boot } from "../src/worker";
import {
  safeStartupDetails,
  StartupStageError,
  startupStage,
  reportStartupFailure,
} from "../src/platform/startup-diagnostics";

const hostile =
  "postgresql://operator:secret-password@private.invalid/db SELECT private_credentials";
const fault = (extra: object = {}) =>
  Object.assign(new Error(hostile), {
    stdout: hostile,
    stderr: hostile,
    ...extra,
  });
afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

it.each(["P1000", "P1001", "P1010", "P3009", "P3018"])(
  "extracts only migration code %s from nested private stderr",
  (code) => {
    const error = {
      cause: {
        cause: fault({
          stderr: Buffer.from(`${hostile}\nError: ${code}\n${hostile}`),
          status: 1,
        }),
      },
    };
    expect(safeStartupDetails(error, "migrate-deploy")).toEqual({
      codes: [code],
      migrationExitStatus: 1,
    });
    expect(safeStartupDetails(error, "connection")).toEqual({ codes: [] });
  },
);

it("allows exact SQLSTATE/Prisma/network codes, rejecting arbitrary or partial values", () => {
  expect(
    safeStartupDetails(
      {
        errors: [
          fault({ code: "28P01" }),
          fault({ code: "42501" }),
          fault({ errorCode: "P1001" }),
          fault({ code: "ECONNREFUSED" }),
          fault({ code: "secret" }),
          fault({ code: "28P01x" }),
          fault({ code: "P10000" }),
          fault({ code: "ABCDE" }),
        ],
      },
      "connection",
    ),
  ).toEqual({ codes: ["28P01", "42501", "ECONNREFUSED", "P1001"] });
  expect(
    safeStartupDetails(
      fault({
        stderr: `${hostile} Error: P3018 Database error code: 42501`,
        status: 2,
      }),
      "migrate-deploy",
    ),
  ).toEqual({ codes: ["42501", "P3018"], migrationExitStatus: 2 });
  for (const status of [null, "1", -1, 1.5, 256]) {
    expect(
      safeStartupDetails(
        { status, stderr: "XP1000 P10000 P1000x" },
        "migrate-deploy",
      ),
    ).toEqual({ codes: [] });
  }
});

it("emits fixed milestones and a generic unknown error without retaining the raw cause", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await startupStage("connection", async () => undefined);
  let caught: unknown;
  try {
    await startupStage("production-initialization", async () => {
      throw fault();
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(StartupStageError);
  expect(caught).not.toHaveProperty("cause");
  reportStartupFailure(caught, "api-startup");
  expect(log.mock.calls).toEqual([
    [
      JSON.stringify({
        event: "startup",
        stage: "production-initialization",
        status: "failed",
        code: "UNKNOWN",
        codes: [],
      }),
    ],
  ]);
  expect(info.mock.calls.map(([entry]) => JSON.parse(entry).status)).toEqual([
    "started",
    "completed",
    "started",
  ]);
  const output = JSON.stringify([
    ...info.mock.calls,
    ...log.mock.calls,
    caught,
  ]);
  for (const secret of [
    hostile,
    "secret-password",
    "SELECT",
    "private.invalid",
  ])
    expect(output).not.toContain(secret);
});

it("preserves nested migration stage/code through an outer API catch", async () => {
  vi.spyOn(bootstrapModule, "bootstrap").mockImplementation(() =>
    startupStage("migrate-deploy", () => {
      throw { cause: fault({ stderr: `${hostile} P3009`, status: 1 }) };
    }),
  );
  vi.spyOn(console, "info").mockImplementation(() => {});
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await start().catch((error) => reportStartupFailure(error, "api-startup"));
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
    stage: "migrate-deploy",
    codes: ["P3009"],
    migrationExitStatus: 1,
  });
  expect(JSON.stringify(log.mock.calls)).not.toContain(hostile);
});

it("tags API production initialization failures without printing credentials", async () => {
  vi.spyOn(bootstrapModule, "bootstrap").mockResolvedValue();
  vi.spyOn(production, "initializeProduction").mockRejectedValue(
    fault({ code: "P1010" }),
  );
  vi.spyOn(console, "info").mockImplementation(() => {});
  const original = config.initializeProduction;
  config.initializeProduction = true;
  try {
    await expect(start()).rejects.toMatchObject({
      stage: "production-initialization",
      details: { codes: ["P1010"] },
    });
  } finally {
    config.initializeProduction = original;
  }
});

it("tags asynchronous API listener errors", async () => {
  vi.spyOn(bootstrapModule, "bootstrap").mockResolvedValue();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(app, "createApp").mockReturnValue({
    listen: () => ({
      once: (_event: string, reject: (error: unknown) => void) =>
        queueMicrotask(() => reject(fault({ code: "EADDRINUSE" }))),
    }),
  } as unknown as ReturnType<typeof app.createApp>);
  const original = config.seedOnStartup;
  config.seedOnStartup = false;
  try {
    await expect(start()).rejects.toMatchObject({
      stage: "listener",
      details: { codes: ["EADDRINUSE"] },
    });
  } finally {
    config.seedOnStartup = original;
  }
});

it("tags worker initialization failure before entering the polling loop", async () => {
  vi.spyOn(bootstrapModule, "bootstrap").mockResolvedValue();
  vi.spyOn(jobs, "heartbeat").mockRejectedValue(fault({ code: "P1001" }));
  vi.spyOn(console, "info").mockImplementation(() => {});
  await expect(boot()).rejects.toMatchObject({
    stage: "worker-initialization",
    details: { codes: ["P1001"] },
  });
});

it("bootstrap wraps connection failures and does not replace them with cleanup errors", async () => {
  vi.spyOn(Client.prototype, "connect").mockRejectedValue(
    fault({ code: "28P01" }) as never,
  );
  vi.spyOn(Client.prototype, "end").mockRejectedValue(
    fault({ code: "ECONNRESET" }),
  );
  vi.spyOn(console, "info").mockImplementation(() => {});
  await expect(bootstrapModule.bootstrap()).rejects.toMatchObject({
    stage: "connection",
    details: { codes: ["28P01"] },
  });
});

it("bootstrap wraps actual migration subprocess failures without raw output", async () => {
  vi.spyOn(Client.prototype, "connect").mockResolvedValue(undefined as never);
  vi.spyOn(Client.prototype, "query").mockResolvedValue({
    rowCount: 1,
  } as never);
  vi.spyOn(Client.prototype, "end").mockResolvedValue();
  vi.spyOn(childProcess, "execFileSync").mockImplementation(() => {
    throw fault({ stderr: `${hostile} P3018`, status: 1 });
  });
  syncBuiltinESMExports();
  vi.spyOn(console, "info").mockImplementation(() => {});
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await bootstrapModule
    .bootstrap()
    .catch((error) => reportStartupFailure(error, "database-bootstrap"));
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
    stage: "migrate-deploy",
    codes: ["P3018"],
    migrationExitStatus: 1,
  });
  expect(JSON.stringify(log.mock.calls)).not.toContain(hostile);
});
