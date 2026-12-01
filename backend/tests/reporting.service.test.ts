/** Verify real PostgreSQL jobs and parse actual generated formats, including masking and failure states. */
import { beforeEach, describe, it, expect } from "vitest";
import { db } from "../src/db/client";
import { login, resolveSession } from "../src/features/identity/service";
import { config } from "../src/config";
import * as service from "../src/features/reporting/service";
import { Actor } from "../src/types/contracts";
import { randomUUID, createHash } from "node:crypto";
let actor: Actor, appId: string;
beforeEach(async () => {
  await db.reportExport.updateMany({
    where: { status: { in: ["Queued", "Running"] } },
    data: { status: "Failed", leaseUntil: null, workerId: null },
  });
  actor = (
    await resolveSession(
      (
        await login(
          { email: "admin@eqip.example", password: config.DEV_PASSWORD },
          undefined,
          randomUUID(),
        )
      ).token,
    )
  ).actor;
  const segment = await db.segment.findUniqueOrThrow({
    where: { name: "Insurance" },
  });
  appId = (
    await db.application.create({
      data: {
        code:
          "=SUM(1,2) SSN 123-45-6789 email test@example.com " + randomUUID(),
        name: "Unrestricted clinical narrative excluded",
        segmentId: segment.id,
      },
    })
  ).id;
});
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import { readFile, writeFile, unlink, symlink } from "node:fs/promises";
import path from "node:path";
import { categories } from "../src/features/reporting/schema";
describe("reporting service", () => {
  it.each(categories)(
    "reads finite persisted category %s with provenance",
    async (c) => {
      const report = await service.read(actor, c, {});
      expect(report.category).toBe(c);
      expect(report.pageSize).toBe(20);
      expect(report.provenance).toContain(
        "Financial benefits are not inferred",
      );
      expect(report.items.length).toBeLessThanOrEqual(20);
    },
  );
  it.each(["xlsx", "csv", "pdf", "pptx", "powerbi"] as const)(
    "generates, parses and downloads actual %s bytes",
    async (format) => {
      const queued = await service.submit(actor, {
        category: "application",
        format,
        filters: { applicationId: appId },
      });
      expect(queued.status).toBe("Queued");
      expect(await service.tick("test-worker")).toBe(true);
      const status = await service.status(actor, queued.id);
      expect(status.status).toBe("Completed");
      const file = await service.download(actor, queued.id);
      expect(createHash("sha256").update(file.bytes).digest("hex")).toBe(
        status.checksum,
      );
      expect(file.bytes.length).toBe(status.byteLength);
      expect(file.bytes.toString()).not.toContain(
        "Unrestricted clinical narrative excluded",
      );
      if (format === "xlsx") {
        const book = new ExcelJS.Workbook();
        await book.xlsx.load(file.bytes);
        const sheet = book.worksheets[0];
        expect(sheet.getCell("A1").text).toContain("Confidential");
        expect(sheet.headerFooter.oddHeader).toContain("MASKED EXPORT");
        expect(JSON.stringify(sheet.getSheetValues())).toContain(
          "[MASKED SSN]",
        );
        expect(JSON.stringify(sheet.getSheetValues())).not.toContain(
          "123-45-6789",
        );
      }
      if (format === "csv") {
        const text = file.bytes.toString();
        expect(text).toContain(service.watermark);
        expect(text).toContain("\"'=SUM(1,2)");
        expect(text).toContain("[MASKED EMAIL]");
        expect(text).not.toContain("test@example.com");
      }
      if (format === "pdf") {
        expect(file.bytes.subarray(0, 5).toString()).toBe("%PDF-");
        const pdf = await PDFDocument.load(file.bytes);
        expect(pdf.getPageCount()).toBeGreaterThan(0);
        expect(pdf.getSubject()).toContain("Confidential");
        const { execFileSync } = await import("node:child_process");
        const extracted = execFileSync("pdftotext", ["-", "-"], {
          input: file.bytes,
        }).toString();
        expect(extracted).toContain(service.watermark);
        expect(extracted).toContain("[MASKED SSN]");
        expect(extracted).not.toContain("123-45-6789");
      }
      if (format === "pptx") {
        const zip = await JSZip.loadAsync(file.bytes);
        const slides = Object.keys(zip.files).filter((x) =>
          /^ppt\/slides\/slide\d+\.xml$/.test(x),
        );
        expect(slides.length).toBeGreaterThan(0);
        const xml = (
          await Promise.all(slides.map((x) => zip.file(x)!.async("string")))
        ).join(" ");
        const text = [...xml.matchAll(/<a:t>(.*?)<\/a:t>/gs)]
          .map((x) => x[1])
          .join("");
        expect(text).toContain("MASKED EXPORT");
        expect(text).not.toContain("123-45-6789");
        expect(text).toContain("[MASKED SSN]");
      }
      if (format === "powerbi") {
        const handoff = JSON.parse(file.bytes.toString());
        expect(handoff.simulated).toBe(true);
        expect(handoff.handoff).toContain("no live exchange");
        expect(JSON.stringify(handoff)).not.toContain("123-45-6789");
      }
      expect(
        await db.reportExportHistory.count({ where: { exportId: queued.id } }),
      ).toBe(3);
      await expect(
        db.reportExport.update({
          where: { id: queued.id },
          data: { checksum: "a".repeat(64) },
        }),
      ).rejects.toThrow();
    },
  );
  it.each(["=1", " +SUM(1)", "\t@cmd", "-1", "\r=cmd"])(
    "neutralizes formula %s",
    (value) => expect(service.csvCell(value)).toContain("'"),
  );
  it("masks government and account identifiers and preserves non-sensitive text", () => {
    expect(service.mask("123-45-6789 1EG4TE5MK73 123456789012")).not.toMatch(
      /123-45|1EG4|123456789012/,
    );
    expect(service.mask("Synthetic Claims")).toBe("Synthetic Claims");
  });
  it("rolls back queue and history when its transaction fails", async () => {
    const before = await db.reportExport.count();
    await expect(
      db.$transaction(async (tx) => {
        await tx.reportExport.create({
          data: {
            ownerId: actor.userId,
            category: "application",
            format: "csv",
            filters: {},
            cohort: [],
          },
        });
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await db.reportExport.count()).toBe(before);
  });
  it("rejects stale application scope and records permanent generation failure", async () => {
    const queued = await service.submit(actor, {
      category: "application",
      format: "csv",
      filters: { applicationId: appId },
    });
    await db.application.update({
      where: { id: appId },
      data: { version: { increment: 1 } },
    });
    await service.tick("worker");
    expect(
      (await db.reportExport.findUniqueOrThrow({ where: { id: queued.id } }))
        .status,
    ).toBe("Failed");
    await expect(service.status(actor, queued.id)).rejects.toMatchObject({
      status: 409,
    });
  });
  it("fences stale claims and retries file collision without deleting someone else's file", async () => {
    const queued = await service.submit(actor, {
      category: "application",
      format: "csv",
      filters: { applicationId: appId },
    });
    const claim = await service.claim("worker");
    expect(claim!.id).toBe(queued.id);
    await expect(service.run({ ...claim!, version: 0 })).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    const target = path.join(
      path.resolve(config.EXPORT_STORAGE_DIR),
      queued.filename,
    );
    await import("node:fs/promises").then((fs) =>
      fs.mkdir(path.dirname(target), { recursive: true }),
    );
    await writeFile(target, "collision");
    await service.run(claim!);
    expect(
      (await db.reportExport.findUniqueOrThrow({ where: { id: queued.id } }))
        .status,
    ).toBe("Queued");
    expect(await readFile(target, "utf8")).toBe("collision");
    await unlink(target);
    await db.reportExport.update({
      where: { id: queued.id },
      data: { availableAt: new Date(0) },
    });
    await service.tick("retry");
    expect((await service.status(actor, queued.id)).status).toBe("Completed");
  });
  it("rejects corrupted files and symlinks", async () => {
    const queued = await service.submit(actor, {
      category: "application",
      format: "csv",
      filters: { applicationId: appId },
    });
    await service.tick("worker");
    const target = path.join(
      path.resolve(config.EXPORT_STORAGE_DIR),
      queued.filename,
    );
    await writeFile(target, "tampered");
    await expect(service.download(actor, queued.id)).rejects.toMatchObject({
      code: "FILE_UNAVAILABLE",
    });
    await unlink(target);
    await symlink("/etc/passwd", target);
    await expect(service.download(actor, queued.id)).rejects.toMatchObject({
      code: "FILE_UNAVAILABLE",
    });
    await unlink(target);
  });
});

it("reconciles crash after synced private file before completion using committed checksum", async () => {
  const queued = await service.submit(actor, {
    category: "application",
    format: "csv",
    filters: { applicationId: appId },
  });
  const first = await service.claim("crashed");
  const bytes = Buffer.from(
    service.watermark +
      "\n" +
      service.sensitivity +
      "\nprivate prepared content",
  );
  await db.reportExport.update({
    where: { id: queued.id },
    data: {
      preparedChecksum: createHash("sha256").update(bytes).digest("hex"),
      preparedLength: bytes.length,
      preparedAt: new Date(),
      leaseUntil: new Date(0),
    },
  });
  const target = path.join(
    path.resolve(config.EXPORT_STORAGE_DIR),
    queued.filename,
  );
  await import("node:fs/promises").then((fs) =>
    fs.mkdir(path.dirname(target), { recursive: true }),
  );
  await writeFile(target, bytes, { mode: 0o600 });
  const second = await service.claim("recovery");
  expect(second!.version).toBeGreaterThan(first!.version);
  await expect(service.run(first!)).rejects.toMatchObject({
    code: "LEASE_LOST",
  });
  await service.run(second!);
  expect((await service.status(actor, queued.id)).status).toBe("Completed");
  expect((await service.download(actor, queued.id)).bytes).toEqual(bytes);
  await service.run(second!).catch((e) => expect(e.code).toBe("LEASE_LOST"));
  expect(await readFile(target)).toEqual(bytes);
});
it("claims one queued export once under concurrent worker leases", async () => {
  const q = await service.submit(actor, {
    category: "application",
    format: "csv",
    filters: { applicationId: appId },
  });
  const claims = await Promise.allSettled([
    service.claim("one"),
    service.claim("two"),
  ]);
  const jobs = claims.flatMap((x) =>
    x.status === "fulfilled" && x.value ? [x.value] : [],
  );
  expect(jobs.filter((x) => x.id === q.id)).toHaveLength(1);
  await service.run(jobs[0]);
  expect((await service.status(actor, q.id)).status).toBe("Completed");
});
it("composes real automation ratio and measured provenance from populated PostgreSQL inputs", async () => {
  await db.testCase.create({
    data: {
      type: "ManualTestCase",
      testingType: "Regression",
      createdById: actor.userId,
      priority: "Medium",
      framework: "Playwright",
      coverageArea: "Claims",
      portfolio: "Insurance",
      project: "Reporting",
      tags: [],
      evidenceRequirements: [],
      applicationId: appId,
      name: "Private narrative",
      code: randomUUID(),
      status: "Active",
      automationStatus: "Automated",
      ownerId: actor.userId,
    },
  });
  await db.testCase.create({
    data: {
      type: "ManualTestCase",
      testingType: "Regression",
      createdById: actor.userId,
      priority: "Medium",
      framework: "Playwright",
      coverageArea: "Claims",
      portfolio: "Insurance",
      project: "Reporting",
      tags: [],
      evidenceRequirements: [],
      applicationId: appId,
      name: "Another narrative",
      code: randomUUID(),
      status: "Active",
      automationStatus: "Manual",
      ownerId: actor.userId,
    },
  });
  const report = await service.read(actor, "automation", {
    applicationId: appId,
  });
  const metric = report.metrics!.find(
    (x) => x.metric === "automation_coverage",
  );
  expect(Number(metric!.value)).toBe(50);
  expect(metric!.formula).toBeTruthy();
  expect(metric!.provenance).toContain("denominator");
  expect(report.items).toHaveLength(2);
  expect(JSON.stringify(report)).not.toContain("Private narrative");
});

it("paginates metrics beyond fifty applications with explicit incomplete export coverage", async () => {
  const segment = await db.segment.create({
    data: { name: "Metric cohort " + randomUUID() },
  });
  const ids = Array.from({ length: 51 }, () => randomUUID()).sort();
  await db.application.createMany({
    data: ids.map((id, i) => ({
      id,
      code: "COHORT-" + id,
      name: "Private cohort " + i,
      segmentId: segment.id,
      qualityScore: i === 50 ? 99 : 20,
    })),
  });
  const first = await service.read(actor, "application", {
    segmentId: segment.id,
  });
  const last = await service.read(actor, "application", {
    segmentId: segment.id,
    metricPage: 11,
  });
  expect(first.metricCoverage).toMatchObject({
    totalApplications: 51,
    computedApplications: 5,
    complete: false,
  });
  expect(last.metricCoverage).toMatchObject({
    totalApplications: 51,
    computedApplications: 1,
    complete: false,
  });
  expect(new Set(last.metrics!.map((m) => m.applicationId))).toEqual(
    new Set([ids[50]]),
  );
  expect(first.metrics!.some((m) => m.applicationId === ids[50])).toBe(false);
  const queued = await service.submit(actor, {
    category: "application",
    format: "powerbi",
    filters: { segmentId: segment.id, metricPage: 11 },
  });
  await service.tick("large-cohort");
  const file = JSON.parse(
    (await service.download(actor, queued.id)).bytes.toString(),
  );
  expect(file.items).toHaveLength(51);
  expect(file.metricCoverage.complete).toBe(false);
  expect(file.metricCoverage.totalApplications).toBe(51);
  expect(
    new Set(
      file.metrics.map((m: { applicationId: string }) => m.applicationId),
    ),
  ).toEqual(new Set([ids[50]]));
});

it.each(["partial", "mismatched"])(
  "quarantines an identified owned %s orphan under a renewed lease",
  async (kind) => {
    const queued = await service.submit(actor, {
      category: "application",
      format: "csv",
      filters: { applicationId: appId },
    });
    const first = await service.claim("interrupted");
    const target = path.join(
      path.resolve(config.EXPORT_STORAGE_DIR),
      queued.filename,
    );
    const expected = Buffer.from("prepared complete content");
    const orphan =
      kind === "partial"
        ? expected.subarray(0, 8)
        : Buffer.from("changed prepared content");
    await writeFile(target, orphan, { mode: 0o600 });
    const stat = await import("node:fs/promises").then((fs) => fs.stat(target));
    const checksum = createHash("sha256").update(expected).digest("hex");
    await db.reportExport.update({
      where: { id: queued.id },
      data: {
        preparedChecksum: checksum,
        preparedLength: expected.length,
        preparedAt: new Date(),
        preparedDevice: String(stat.dev),
        preparedInode: String(stat.ino),
        leaseUntil: new Date(0),
      },
    });
    const second = await service.claim("recovered");
    await expect(service.run(first!)).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    expect(await readFile(target)).toEqual(orphan);
    await service.run(second!);
    expect((await service.status(actor, queued.id)).status).toBe("Completed");
    expect(
      await readFile(`${target}.quarantine-${checksum}-${stat.ino}`),
    ).toEqual(orphan);
    expect(
      (await service.download(actor, queued.id)).bytes.toString(),
    ).toContain("MASKED EXPORT");
  },
);

it("does not quarantine unknown mismatched preparation or a quarantine collision", async () => {
  const queued = await service.submit(actor, {
    category: "application",
    format: "csv",
    filters: { applicationId: appId },
  });
  const first = await service.claim("unknown");
  const target = path.join(
    path.resolve(config.EXPORT_STORAGE_DIR),
    queued.filename,
  );
  await writeFile(target, "unknown bytes");
  await db.reportExport.update({
    where: { id: queued.id },
    data: {
      preparedChecksum: "a".repeat(64),
      preparedLength: 30,
      preparedAt: new Date(),
      leaseUntil: new Date(0),
    },
  });
  await service.run((await service.claim("renewed"))!);
  expect((await service.status(actor, queued.id)).status).toBe("Failed");
  expect(await readFile(target, "utf8")).toBe("unknown bytes");
  const q = await service.submit(actor, {
    category: "application",
    format: "csv",
    filters: { applicationId: appId },
  });
  await service.claim("collision");
  const owned = path.join(path.resolve(config.EXPORT_STORAGE_DIR), q.filename);
  await writeFile(owned, "partial");
  const st = await import("node:fs/promises").then((fs) => fs.stat(owned));
  await db.reportExport.update({
    where: { id: q.id },
    data: {
      preparedChecksum: "b".repeat(64),
      preparedLength: 30,
      preparedAt: new Date(),
      preparedDevice: String(st.dev),
      preparedInode: String(st.ino),
      leaseUntil: new Date(0),
    },
  });
  const quarantine = `${owned}.quarantine-${"b".repeat(64)}-${st.ino}`;
  await writeFile(quarantine, "unrelated");
  await service.run((await service.claim("reconcile"))!);
  expect(await readFile(quarantine, "utf8")).toBe("unrelated");
  expect(await readFile(owned, "utf8")).toBe("partial");
  expect((await service.status(actor, q.id)).status).not.toBe("Completed");
});

it("fails queued generation explicitly when persisted owner sessions expire", async () => {
  const q = await service.submit(actor, {
    category: "application",
    format: "csv",
    filters: { applicationId: appId },
  });
  await db.session.updateMany({
    where: { userId: actor.userId },
    data: {
      createdAt: new Date(Date.now() - 60000),
      expiresAt: new Date(Date.now() - 1000),
    },
  });
  await service.tick("expired-owner");
  const row = await db.reportExport.findUniqueOrThrow({ where: { id: q.id } });
  expect(row.status).toBe("Failed");
  expect(row.lastError).toBe("Owner session expired; request a new export.");
  expect(row.preparedChecksum).toBeNull();
});

it("searches actual names without exporting them and keeps suite category semantics", async () => {
  const appSearch = await service.read(actor, "application", {
    applicationId: appId,
    q: "clinical narrative",
  });
  expect(appSearch.items).toHaveLength(1);
  expect(JSON.stringify(appSearch)).not.toContain(
    "Unrestricted clinical narrative",
  );
  const suite = await db.testSuite.create({
    data: {
      code: randomUUID(),
      name: "Name-only suite needle",
      type: "RegressionSuite",
      applicationId: appId,
      ownerId: actor.userId,
      executionFrequency: "Daily",
      environmentRequirements: [],
      testDataRequirements: [],
      linkedReleaseIds: [],
    },
  });
  const report = await service.read(actor, "test-repository", {
    applicationId: appId,
    inventoryKind: "suites",
    q: "suite needle",
  });
  expect(report.category).toBe("test-repository");
  expect(report.inventoryKind).toBe("suites");
  expect(report.items.map((x) => x.id)).toEqual([suite.id]);
  expect(report.items[0].type).toBe("RegressionSuite");
  expect(JSON.stringify(report)).not.toContain("Name-only");
  const q = await service.submit(actor, {
    category: "test-repository",
    format: "powerbi",
    filters: {
      applicationId: appId,
      inventoryKind: "suites",
      q: "suite needle",
    },
  });
  await service.tick("suites");
  const file = JSON.parse(
    (await service.download(actor, q.id)).bytes.toString(),
  );
  expect(file.category).toBe("test-repository");
  expect(file.items.map((x: { id: string }) => x.id)).toEqual([suite.id]);
  await expect(
    service.read(actor, "test-repository", {
      inventoryKind: "suites",
      status: "Active",
    }),
  ).rejects.toMatchObject({ code: "UNSUPPORTED_FILTER" });
  await expect(
    service.submit(actor, {
      category: "application",
      format: "csv",
      filters: { status: "Active" },
    }),
  ).rejects.toMatchObject({ code: "UNSUPPORTED_FILTER" });
});

it("reads populated release/governance/production/capacity/AI sources with explicit windows and safe projections", async () => {
  const application = await db.application.findUniqueOrThrow({
    where: { id: appId },
  });
  const release = await db.release.create({
    data: {
      code: randomUUID(),
      name: "private release narrative",
      applicationId: appId,
      segmentId: application.segmentId,
      ownerId: actor.userId,
      qeOwnerId: actor.userId,
      releaseDate: new Date("2026-02-05Z"),
      overallReadinessScore: 70,
    },
  });
  await db.procedure.create({
    data: {
      code: randomUUID(),
      name: "private procedure",
      description: "excluded PHI narrative",
      segmentId: application.segmentId,
      applicationId: appId,
      ownerId: actor.userId,
      requiredEvidence: [],
      applicableTestTypes: [],
      applicableReleaseTypes: [],
      complianceRule: "Evidence",
    },
  });
  const deployment = await db.deployment.create({
    data: {
      code: randomUUID(),
      applicationId: appId,
      releaseId: release.id,
      deployedAt: new Date("2026-02-05Z"),
      status: "Succeeded",
      productionHealth: "Healthy",
      validationStatus: "Passed",
      availability: 99,
    },
  });
  await db.postDeploymentEvent.create({
    data: {
      code: randomUUID(),
      deploymentId: deployment.id,
      applicationId: appId,
      releaseId: release.id,
      kind: "Validation",
      summary: "Private validation narrative",
      severity: "Low",
      occurredAt: new Date("2026-02-05Z"),
      detectedAt: new Date("2026-02-05Z"),
      validationStatus: "Passed",
    },
  });
  const team = await db.demandTeam.findFirstOrThrow({
    where: { portfolio: { segmentId: application.segmentId } },
  });
  await db.capacitySnapshot.create({
    data: {
      segmentId: application.segmentId,
      applicationId: appId,
      portfolioId: team.portfolioId,
      squadId: team.id,
      skill: "QE",
      sourceKey: randomUUID(),
      availableFte: 4,
      committedFte: 2,
      periodStart: new Date("2026-02-01Z"),
      periodEnd: new Date("2026-03-01Z"),
      provenance: "private capacity narrative",
    },
  });
  const agent = await db.agent.create({
    data: {
      code: randomUUID(),
      name: "Reporting fixture",
      type: "Quality",
      purpose: "Reporting fixture",
      applicationId: appId,
    },
  });
  const prompt = await db.promptVersion.create({
    data: {
      agentId: agent.id,
      version: 1,
      content: "Private prompt fixture",
      reason: "Reporting fixture",
      actorId: actor.userId,
    },
  });
  const run = await db.agentRun.create({
    data: {
      agentId: prompt.agentId,
      promptVersionId: prompt.id,
      applicationId: appId,
      actorId: actor.userId,
      agentVersion: 1,
      applicationVersion: 1,
      policyVersion: 1,
      confidenceThreshold: 0.7,
      capability: "Reporting fixture",
      input: "private AI payload",
      status: "Running",
      simulated: true,
      createdAt: new Date("2026-02-05Z"),
    },
  });
  await db.agentCriticRun.create({
    data: {
      id: randomUUID(),
      runId: run.id,
      policyVersion: 1,
      result: { label: "SIMULATED", blocking: false },
    },
  });
  await db.agentRun.update({
    where: { id: run.id },
    data: { status: "Completed" },
  });
  const from = "2026-02-01T00:00:00Z",
    to = "2026-03-01T00:00:00Z";
  for (const category of [
    "release",
    "governance",
    "post-deployment",
    "demand-capacity",
    "ai-impact",
  ] as const) {
    const report = await service.read(actor, category, {
      applicationId: appId,
      ...(category === "governance" ? {} : { from, to }),
    });
    expect(report.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toMatch(
      /private (release|procedure|rule|capacity|AI)|excluded PHI/,
    );
    if (category === "ai-impact")
      expect(
        report.metrics!.every((m) =>
          m.from.includes("report dates unsupported"),
        ),
      ).toBe(true);
    if (category !== "governance")
      expect(
        (
          await service.read(actor, category, {
            applicationId: appId,
            to: "2000-01-01T00:00:00Z",
          })
        ).items,
      ).toEqual([]);
  }
  await db.demand.create({
    data: {
      code: randomUUID(),
      initiativeName: "Name-only demand needle",
      requestType: "Test Automation Request",
      requestorId: actor.userId,
      segmentId: application.segmentId,
      portfolioId: team.portfolioId,
      applicationId: appId,
      businessPriority: "High",
      riskLevel: "Low",
      requestedDate: new Date(to),
      targetGoLiveDate: new Date("2027-01-01Z"),
      estimatedFte: 3,
      expectedValue: "private value",
    },
  });
  const demand = await service.read(actor, "demand-capacity", {
    applicationId: appId,
    inventoryKind: "demand",
    q: "demand needle",
    from,
    to,
  });
  expect(demand.items).toHaveLength(1);
  expect(demand.items[0]).toMatchObject({ kind: "Demand", estimatedFte: "3" });
  expect(JSON.stringify(demand)).not.toContain("Name-only");
  const production = await service.read(actor, "post-deployment", {
    applicationId: appId,
    from,
    to,
  });
  expect(
    Number(
      production.metrics!.find(
        (m) => m.metric === "production_validation_success_rate",
      )!.value,
    ),
  ).toBe(100);
  const capacity = await service.read(actor, "demand-capacity", {
    applicationId: appId,
    inventoryKind: "capacity",
    from,
    to,
  });
  expect(capacity.items).toHaveLength(1);
  expect(capacity.items[0]).toMatchObject({
    kind: "Capacity",
    availableFte: "4",
    committedFte: "2",
  });
});

it("rejects independent source revocation on populated release metrics and generation", async () => {
  const q = await service.submit(actor, {
    category: "release",
    format: "csv",
    filters: { applicationId: appId },
  });
  const user = await db.user.findUniqueOrThrow({ where: { id: actor.userId } });
  const key = { roleId: user.roleId, resource: "releases", permission: "View" };
  const grant = await db.rolePermission.findUniqueOrThrow({
    where: { roleId_resource_permission: key },
  });
  await db.rolePermission.delete({
    where: { roleId_resource_permission: key },
  });
  try {
    await expect(
      service.read(actor, "release", { applicationId: appId }),
    ).rejects.toMatchObject({ status: 403 });
    await service.tick("revoked-source");
    expect(
      (await db.reportExport.findUniqueOrThrow({ where: { id: q.id } })).status,
    ).toBe("Failed");
  } finally {
    await db.rolePermission.create({ data: grant });
  }
});

it("rolls back real completion and history together on immutable history conflict", async () => {
  const q = await service.submit(actor, {
    category: "application",
    format: "csv",
    filters: { applicationId: appId },
  });
  const job = (await service.claim("rollback"))!;
  // A persisted conflicting transition prevents completion commit, not a mocked DB failure.
  await db.reportExportHistory.create({
    data: {
      exportId: q.id,
      version: job.version + 1,
      action: "ConflictingEvidence",
    },
  });
  await expect(service.run(job)).rejects.toThrow();
  const row = await db.reportExport.findUniqueOrThrow({ where: { id: q.id } });
  expect(row.status).toBe("Running");
  expect(row.checksum).toBeNull();
  expect(
    await db.auditEvent.count({
      where: { entityId: q.id, action: "ExportCompleted" },
    }),
  ).toBe(0);
  expect(
    await db.reportExportHistory.count({
      where: { exportId: q.id, action: "ExportCompleted" },
    }),
  ).toBe(0);
});
