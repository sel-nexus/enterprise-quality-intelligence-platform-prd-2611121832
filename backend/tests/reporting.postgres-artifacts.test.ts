/** Exercise the production storage branch against isolated real PostgreSQL fixtures. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { db } from "../src/db/client";
import { config } from "../src/config";
import { login, resolveSession } from "../src/features/identity/service";
import * as service from "../src/features/reporting/service";
import * as repository from "../src/features/reporting/repository";
import { Actor } from "../src/types/contracts";

const originalEnv = config.NODE_ENV,
  originalDir = config.EXPORT_STORAGE_DIR;
let actor: Actor, appId: string, directory: string;
async function signIn(email = "admin@eqip.example") {
  const auth = await login(
    { email, password: config.DEV_PASSWORD },
    undefined,
    randomUUID(),
  );
  return (await resolveSession(auth.token)).actor;
}
beforeEach(async () => {
  actor = await signIn();
  const segment = await db.segment.findUniqueOrThrow({
    where: { name: "Insurance" },
  });
  appId = (
    await db.application.create({
      data: {
        code: "Artifact " + randomUUID(),
        name: "Private narrative excluded",
        segmentId: segment.id,
      },
    })
  ).id;
  directory = await mkdtemp(path.join(tmpdir(), "eqip-pg-artifacts-"));
  // The singleton DB was constructed by setup in the isolated test schema. Only switch the storage branch.
  config.NODE_ENV = "production";
  config.EXPORT_STORAGE_DIR = directory;
});
afterEach(async () => {
  config.NODE_ENV = originalEnv;
  config.EXPORT_STORAGE_DIR = originalDir;
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});
async function queue(
  format: "csv" | "xlsx" | "pdf" | "pptx" | "powerbi" = "csv",
) {
  return service.submit(actor, {
    category: "application",
    format,
    filters: { applicationId: appId },
  });
}
async function complete() {
  const q = await queue();
  await service.tick("postgres-worker");
  expect((await service.status(actor, q.id)).status).toBe("Completed");
  return q;
}

describe("production PostgreSQL private artifacts", () => {
  it.each(["csv", "xlsx", "pdf", "pptx", "powerbi"] as const)(
    "persists %s across filesystem loss and pool reconnection",
    async (format) => {
      const q = await queue(format);
      // No writable directory is available even during generation.
      await rm(directory, { recursive: true });
      await writeFile(directory, "not a directory");
      await service.tick("postgres-worker");
      const metadata = await service.status(actor, q.id);
      expect(metadata.status).toBe("Completed");
      const stored = await db.reportExportArtifact.findUniqueOrThrow({
        where: { exportId: q.id },
      });
      await rm(directory);
      await db.$disconnect();
      const file = await service.download(actor, q.id);
      expect(file.bytes).toEqual(Buffer.from(stored.bytes));
      expect(file.bytes.length).toBe(metadata.byteLength);
      expect(createHash("sha256").update(file.bytes).digest("hex")).toBe(
        metadata.checksum,
      );
      expect(JSON.stringify(metadata)).not.toMatch(/"bytes"|storage|prepared/);
      expect(
        await db.reportExportHistory.count({ where: { exportId: q.id } }),
      ).toBe(3);
      expect(
        await db.auditEvent.count({
          where: { entityId: q.id, action: "ExportCompleted" },
        }),
      ).toBe(1);
      expect(
        await db.auditEvent.count({
          where: { entityId: q.id, action: "ExportDownloaded" },
        }),
      ).toBe(1);
    },
  );

  it("denies another authenticated owner without recording a download", async () => {
    const q = await complete();
    const other = await signIn("reviewer@eqip.example");
    await expect(service.download(other, q.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.status(other, q.id)).rejects.toMatchObject({
      status: 404,
    });
    expect(
      await db.auditEvent.count({
        where: { entityId: q.id, action: "ExportDownloaded" },
      }),
    ).toBe(0);
  });

  it.each(["checksum", "length", "missing"])(
    "fails closed for %s tampering",
    async (kind) => {
      const q = await complete();
      const artifact = await db.reportExportArtifact.findUniqueOrThrow({
        where: { exportId: q.id },
      });
      if (kind === "missing")
        await db.reportExportArtifact.delete({ where: { exportId: q.id } });
      else {
        const bytes = Buffer.from(artifact.bytes);
        bytes[0] ^= 1;
        await db.reportExportArtifact.update({
          where: { exportId: q.id },
          data: {
            bytes: kind === "length" ? bytes.subarray(1) : bytes,
          },
        });
      }
      await expect(service.download(actor, q.id)).rejects.toMatchObject({
        code: "FILE_UNAVAILABLE",
      });
      expect(
        await db.auditEvent.count({
          where: { entityId: q.id, action: "ExportDownloaded" },
        }),
      ).toBe(0);
    },
  );

  it("revalidates the current session and grants before serving persisted bytes", async () => {
    const q = await complete();
    const user = await db.user.findUniqueOrThrow({
      where: { id: actor.userId },
    });
    const key = {
      roleId: user.roleId,
      resource: "reporting",
      permission: "Export",
    };
    const grant = await db.rolePermission.findUniqueOrThrow({
      where: { roleId_resource_permission: key },
    });
    await db.rolePermission.delete({
      where: { roleId_resource_permission: key },
    });
    try {
      await expect(service.download(actor, q.id)).rejects.toMatchObject({
        code: "GRANT_REVOKED",
      });
    } finally {
      await db.rolePermission.create({ data: grant });
    }
    await db.session.update({
      where: { id: actor.sessionId },
      data: { revokedAt: new Date() },
    });
    await expect(service.download(actor, q.id)).rejects.toMatchObject({
      code: "SESSION_REQUIRED",
    });
  });

  it("prevents a stale reclaimed lease from publishing, and publishes once for its successor", async () => {
    const q = await queue();
    const first = (await service.claim("stale"))!;
    await db.reportExport.update({
      where: { id: q.id },
      data: { leaseUntil: new Date(0) },
    });
    const second = (await service.claim("successor"))!;
    await expect(service.run(first)).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    expect(
      await db.reportExportArtifact.count({ where: { exportId: q.id } }),
    ).toBe(0);
    await service.run(second);
    await expect(service.run(second)).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    expect(
      await db.reportExportArtifact.count({ where: { exportId: q.id } }),
    ).toBe(1);
    expect(
      await db.reportExportHistory.count({
        where: { exportId: q.id, action: "ExportCompleted" },
      }),
    ).toBe(1);
  });

  it("rolls back rendering when its real lease expires before publication", async () => {
    const q = await queue();
    const job = (await service.claim("expires-during-render"))!;
    await db.reportExport.update({
      where: { id: q.id },
      data: { leaseUntil: new Date(Date.now() + 500) },
    });
    const source = repository.source;
    vi.spyOn(repository, "source").mockImplementationOnce(async (...args) => {
      const rows = await source(...args);
      await args[0].$executeRaw`SELECT pg_sleep(0.7)`;
      return rows;
    });
    await expect(service.run(job)).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    expect(
      await db.reportExportArtifact.count({ where: { exportId: q.id } }),
    ).toBe(0);
    expect(
      (await db.reportExport.findUniqueOrThrow({ where: { id: q.id } }))
        .checksum,
    ).toBeNull();
    expect(
      await db.auditEvent.count({
        where: { entityId: q.id, action: "ExportCompleted" },
      }),
    ).toBe(0);
  });

  it("rejects oversized output without publishing bytes", async () => {
    const q = await queue();
    const job = (await service.claim("oversized"))!;
    const source = repository.source;
    vi.spyOn(repository, "source").mockImplementation(async (...args) => {
      const rows = await source(...args);
      return rows.map((row) => ({
        ...row,
        code: " ".repeat(21 * 1024 * 1024),
      }));
    });
    await service.run(job);
    const row = await db.reportExport.findUniqueOrThrow({
      where: { id: q.id },
    });
    expect(row.status).toBe("Failed");
    expect(row.checksum).toBeNull();
    expect(
      await db.reportExportArtifact.count({ where: { exportId: q.id } }),
    ).toBe(0);
    expect(
      await db.auditEvent.count({
        where: { entityId: q.id, action: "ExportCompleted" },
      }),
    ).toBe(0);
  });

  it("rolls back artifact, completion and audit together on a real history conflict", async () => {
    const q = await queue();
    const job = (await service.claim("conflicting-history"))!;
    await db.reportExportHistory.create({
      data: {
        exportId: q.id,
        version: job.version + 1,
        action: "ConflictingEvidence",
      },
    });
    await expect(service.run(job)).rejects.toThrow();
    const row = await db.reportExport.findUniqueOrThrow({
      where: { id: q.id },
    });
    expect(row.status).toBe("Running");
    expect(row.checksum).toBeNull();
    expect(
      await db.reportExportArtifact.count({ where: { exportId: q.id } }),
    ).toBe(0);
    expect(
      await db.auditEvent.count({
        where: { entityId: q.id, action: "ExportCompleted" },
      }),
    ).toBe(0);
  });
});
