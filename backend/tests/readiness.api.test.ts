/** Readiness uses real PostgreSQL state; only dependency failure is injected. */
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { WorkerHeartbeat } from "@prisma/client";
import { createApp } from "../src/app";
import { db } from "../src/db/client";
import { config } from "../src/config";

const app = createApp();
let previous: WorkerHeartbeat[] = [];
beforeEach(async () => {
  previous = await db.workerHeartbeat.findMany();
  await db.workerHeartbeat.deleteMany();
});
afterEach(async () => {
  await db.workerHeartbeat.deleteMany();
  if (previous.length) await db.workerHeartbeat.createMany({ data: previous });
});

async function readiness(status: number, value: string) {
  const response = await request(app).get("/api/ready");
  expect(response.status).toBe(status);
  expect(response.body).toEqual({ status: value });
  expect(response.headers["cache-control"]).toBe("no-store");
}

describe("public readiness API", () => {
  it("returns exactly ready with a fresh Running PostgreSQL heartbeat", async () => {
    await db.workerHeartbeat.create({
      data: {
        id: "private-worker-" + randomUUID(),
        seenAt: new Date(),
        status: "Running",
      },
    });
    await readiness(200, "ready");
  });
  it("returns exactly not-ready when PostgreSQL has no worker", async () => {
    await readiness(503, "not-ready");
  });
  it("returns exactly not-ready for a stale Running worker", async () => {
    await db.workerHeartbeat.create({
      data: {
        id: "private-worker-" + randomUUID(),
        seenAt: new Date(
          Date.now() - Math.max(15000, config.WORKER_POLL_MS * 3) - 60000,
        ),
        status: "Running",
      },
    });
    await readiness(503, "not-ready");
  });
  it("returns exactly not-ready for a fresh stopped worker", async () => {
    await db.workerHeartbeat.create({
      data: {
        id: "private-worker-" + randomUUID(),
        seenAt: new Date(),
        status: "Stopped",
      },
    });
    await readiness(503, "not-ready");
  });
  it("contains a database probe failure without leaking details or breaking liveness", async () => {
    await db.workerHeartbeat.create({
      data: {
        id: "private-worker-" + randomUUID(),
        seenAt: new Date(),
        status: "Running",
      },
    });
    // Authorized trust-boundary fault injection, never a fabricated DB success.
    const originalProbe = db.$queryRaw;
    const probe = vi
      .spyOn(db, "$queryRaw")
      .mockRejectedValueOnce(
        new Error("private connection credential and SELECT details"),
      );
    try {
      await readiness(503, "not-ready");
      const live = await request(app).get("/api/health");
      expect(live.status).toBe(200);
      expect(live.body).toEqual({ status: "ok" });
    } finally {
      probe.mockRestore();
      // Prisma's client proxy caches method bindings; explicitly restore the real probe.
      db.$queryRaw = originalProbe;
    }
    await readiness(200, "ready");
  });
});
