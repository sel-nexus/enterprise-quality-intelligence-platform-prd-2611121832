/** Generate protected real files from masked DTOs and fenced durable PostgreSQL work. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, unlink, lstat, link } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import PptxGenJS from "pptxgenjs";
import { ReportExport } from "@prisma/client";
import { config } from "../../config";
import { Actor } from "../../types/contracts";
import { AppError } from "../../middleware/errors";
import * as s from "./schema";
import * as r from "./repository";
import { dashboard } from "../intelligence/service";
import { can } from "../identity/service";
export const sensitivity = "Confidential - Humana Internal Use Only";
export const watermark = "Humana Internal Use Only - MASKED EXPORT";
/** Mask identifiers in selected text; omit all unstructured PHI, names, contacts and raw payloads at projection. */
export function mask(value: unknown): string {
  if (value === null || value === undefined) return "Unavailable";
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(text)
  )
    return text;
  return text
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[MASKED SSN]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[MASKED EMAIL]")
    .replace(
      /\b[1-9][AC-HJ-NP-RT-Y][0-9AC-HJ-NP-RT-Y][0-9][AC-HJ-NP-RT-Y][0-9AC-HJ-NP-RT-Y][0-9][AC-HJ-NP-RT-Y]{2}[0-9]{2}\b/gi,
      "[MASKED MBI]",
    )
    .replace(/\b\d{8,}\b/g, "[MASKED IDENTIFIER]")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
}
/** Quote CSV cells and neutralize formulas including whitespace-prefixed control characters. */
export function csvCell(value: string) {
  return (
    '"' +
    (/^[\s\uFEFF]*[=+@-]/.test(value) ? "'" + value : value).replace(
      /"/g,
      '""',
    ) +
    '"'
  );
}
/** Build a safe finite report; distinguish inventory-time filtering from historical metric assertions. */
export async function report(
  tx: r.Tx,
  a: Actor,
  c: s.Category,
  q: s.Filters,
  co?: s.Cohort,
): Promise<s.Report> {
  const cohort = co ?? (await r.cohort(tx, a, c, q));
  const rows = await r.source(tx, c, cohort, q, a);
  const applications = cohort
    .filter((x) => x.applicationId)
    .sort((x, y) => x.applicationId!.localeCompare(y.applicationId!));
  const selected = applications.slice((q.metricPage - 1) * 5, q.metricPage * 5);
  const metrics = await computed(tx, a, c, q, selected);
  const unsupported = !!(
    q.q ||
    q.status ||
    q.automationStatus ||
    q.inventoryKind
  );
  const computedApplications = unsupported
    ? 0
    : selected.filter((x) =>
        can(a, "intelligence", "View", x.segmentId, x.applicationId!),
      ).length;
  const metricCoverage = {
    page: q.metricPage,
    pageSize: 5,
    totalApplications: applications.length,
    selectedApplications: selected.length,
    computedApplications,
    complete:
      !unsupported &&
      computedApplications === applications.length &&
      !cohort.some((x) => !x.applicationId),
    reason: unsupported
      ? "Provider does not support inventory filters/source selection"
      : computedApplications < selected.length
        ? "Intelligence View missing for selected applications"
        : applications.length > selected.length
          ? "Paginated per-application metrics; not a complete cohort aggregate"
          : cohort.some((x) => !x.applicationId)
            ? "Per-application metrics exclude segment-only sources; no complete segment aggregate asserted"
            : "Complete selected cohort",
  };
  const projected = rows
    .slice((q.page - 1) * q.pageSize, q.page * q.pageSize)
    .map((row) =>
      Object.fromEntries(Object.entries(row).map(([k, v]) => [k, mask(v)])),
    );
  s.responseCategory.parse({ category: c, items: projected });
  return {
    category: c,
    inventoryKind: q.inventoryKind,
    metricCoverage,
    metrics,
    items: projected,
    total: rows.length,
    page: q.page,
    pageSize: q.pageSize,
    sensitivity,
    watermark,
    provenance:
      "Persisted EQIP source records; synthetic/simulated indicators retained. Date filters select source timestamps (capacity uses overlap), not historical mutable-state reconstruction. Financial benefits are not inferred. PHI/free-text payloads and person/contact fields excluded.",
    generatedAt: new Date().toISOString(),
    canExport: cohort.every((x) =>
      r.allowed(a, c, x.segmentId, x.applicationId, true),
    ),
  };
}
/** Compose established scoped metric formulas, comparable trends and scorecards, excluding narrative provenance. */
async function computed(
  tx: r.Tx,
  a: Actor,
  c: s.Category,
  q: s.Filters,
  co: s.Cohort,
) {
  const categories: Record<s.Category, string[]> = {
    executive: [
      "Executive",
      "Context",
      "Testing",
      "Release",
      "Governance",
      "Production",
      "Adoption",
      "Demand",
    ],
    segment: ["Context", "Executive"],
    application: ["Context", "Testing", "Release"],
    release: ["Release"],
    "test-repository": ["Testing"],
    execution: ["Testing"],
    automation: ["Automation"],
    defect: ["Testing"],
    governance: ["Governance"],
    "post-deployment": ["Production"],
    adoption: ["Adoption"],
    "ai-impact": [],
    "demand-capacity": ["Demand"],
  };
  const out: Record<string, string>[] = [];
  if (q.q || q.status || q.automationStatus || q.inventoryKind)
    return [
      {
        metric: "Filtered inventory metrics",
        value: "Unavailable",
        status: "Unavailable",
        source:
          "Provider does not support these inventory filters; no broader aggregate asserted",
      },
    ];
  for (const x of co.filter((x) => x.applicationId)) {
    if (!can(a, "intelligence", "View", x.segmentId, x.applicationId!))
      continue;
    const result = await dashboard(
      a,
      "executive",
      {
        segmentId: x.segmentId,
        applicationId: x.applicationId,
        ...(q.from ? { startDate: q.from } : {}),
        ...(q.to ? { endDate: q.to } : {}),
      },
      tx,
    );
    for (const m of result.metrics.filter((m) =>
      categories[c].includes(m.category),
    )) {
      out.push(
        Object.fromEntries(
          Object.entries({
            applicationId: x.applicationId,
            metric: m.key,
            value: m.value,
            unit: m.unit,
            status: m.status,
            formula: m.formulaId,
            configVersion: m.configVersion,
            freshness: m.freshness,
            source: m.source,
            scorecard: m.thresholdRisk,
            previous: m.trend.previous,
            delta: m.trend.delta,
            from: result.startDate,
            to: result.endDate,
            provenance: JSON.stringify(
              m.provenance.map((p) => ({
                source: p.source,
                configVersion: p.configVersion,
                numerator: p.numerator,
                denominator: p.denominator,
                unit: p.unit,
                synthetic: p.synthetic,
                observedAt: p.observedAt,
              })),
            ),
          }).map(([k, v]) => [k, mask(v)]),
        ),
      );
    }
    if (c === "ai-impact") {
      const v = result.agentMetrics;
      for (const [metric, value] of Object.entries({
        executionsWeekly: v.executionsWeekly,
        tasksCompletedToday: v.tasksCompletedToday,
        humanAcceptance: v.accuracy.value,
        previousAcceptance: v.trend.previous,
        acceptanceDelta: v.trend.delta,
      }))
        out.push({
          applicationId: x.applicationId!,
          metric,
          value: mask(value),
          status: value === null ? "Unavailable" : "Available",
          source: "SIMULATED persisted agent runs and human review",
          formula:
            "Human acceptance is uncalibrated; not model correctness or realized savings",
          from: "Current UTC seven-day/today provider window; report dates unsupported",
          to: new Date().toISOString(),
        });
    }
  }
  return out;
}
/** Authenticate report reads again inside the authorization transaction. */
export async function read(a: Actor, c: unknown, q: unknown) {
  const category = s.category.parse(c),
    filters = s.filters.parse(q);
  return r.readTransaction(
    (tx, current) => report(tx, current, category, filters),
    a,
  );
}
/** Queue a durable export and its immutable history atomically. */
export async function submit(a: Actor, input: unknown) {
  const data = s.submission.parse(input);
  r.validateFilters(data.category, data.filters);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a);
    const cohort = await r.cohort(
      tx,
      current,
      data.category,
      data.filters,
      true,
    );
    if (data.category === "adoption")
      await r.usageGrants(tx, current, cohort, data.filters);
    const row = await tx.reportExport.create({
      data: {
        ownerId: a.userId,
        category: data.category,
        format: data.format,
        filters: data.filters,
        cohort,
        maxAttempts: config.JOB_MAX_ATTEMPTS,
      },
    });
    await r.history(tx, row, "ExportQueued");
    return dto(row);
  }, a);
}
/** Project only immutable public metadata, never private storage locations or public URLs. */
export function dto(row: ReportExport) {
  return {
    id: row.id,
    jobId: row.id,
    category: row.category,
    format: row.format,
    status: row.status,
    version: row.version,
    attempts: row.attempts,
    lastError: row.lastError,
    checksum: row.checksum,
    byteLength: row.byteLength,
    createdAt: row.createdAt.toISOString(),
    generatedAt: row.generatedAt?.toISOString() ?? null,
    sensitivity,
    watermark,
    simulated: row.format === "powerbi",
    filename: filename(row),
  };
}
/** Derive a portable filename from server-controlled vocabulary and validated UUID only. */
export function filename(
  row: Pick<ReportExport, "id" | "category" | "format">,
) {
  s.id.parse(row.id);
  s.category.parse(row.category);
  s.format.parse(row.format);
  return `eqip-${row.category}-${row.id}.${row.format === "powerbi" ? "json" : row.format}`;
}
/** Resolve an owned export and recheck the entire saved grant cohort. */
export async function owned(tx: r.Tx, a: Actor, id: string) {
  const row = await tx.reportExport.findFirst({
    where: { id: s.id.parse(id), ownerId: a.userId },
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Export not found.");
  await r.revalidate(
    tx,
    a,
    s.category.parse(row.category),
    row.cohort as s.Cohort,
  );
  if (row.category === "adoption")
    await r.usageGrants(
      tx,
      a,
      row.cohort as s.Cohort,
      s.filters.parse(row.filters),
    );
  return row;
}
/** Return status only after ownership and current authority validation. */
export async function status(a: Actor, id: string) {
  return r.transaction(
    async (tx) => dto(await owned(tx, await r.sessionActor(tx, a), id)),
    a,
  );
}
/** Generate complete bytes with labels and watermarks in every supported format. */
export async function generate(
  report: s.Report,
  format: s.Format,
): Promise<Buffer> {
  const exported: Record<string, string>[] = [
    ...(report.metrics ?? []).map((x) => ({ section: "Metric", ...x })),
    ...report.items,
  ];
  const columns = [...new Set(exported.flatMap((x) => Object.keys(x)))];
  const matrix = [
    columns,
    ...exported.map((x) => columns.map((c) => x[c] ?? "")),
  ];
  const context = [
    sensitivity,
    watermark,
    report.category,
    report.provenance,
    report.generatedAt,
    JSON.stringify(
      report.metricCoverage ?? {
        complete: false,
        reason: "Coverage unavailable",
      },
    ),
    `Source selection: ${report.inventoryKind ?? "category default"}`,
  ];
  if (format === "csv")
    return Buffer.from(
      [
        ...context.map((x) => csvCell(x)),
        ...matrix.map((row) => row.map(csvCell).join(",")),
      ].join("\r\n"),
      "utf8",
    );
  if (format === "powerbi")
    return Buffer.from(
      JSON.stringify(
        {
          handoff: "SIMULATED Power BI handoff - no live exchange",
          simulated: true,
          ...report,
        },
        null,
        2,
      ),
    );
  if (format === "xlsx") {
    const book = new ExcelJS.Workbook();
    book.creator = "EQIP";
    book.subject = sensitivity;
    const sheet = book.addWorksheet("Report");
    context.forEach((x) => sheet.addRow([x]));
    matrix.forEach((x) => sheet.addRow(x));
    sheet.views = [{ state: "frozen", ySplit: 6 }];
    sheet.headerFooter = { oddHeader: watermark, oddFooter: sensitivity };
    sheet.columns.forEach((c) => (c.width = 28));
    sheet.getRow(1).font = { bold: true };
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  if (format === "pdf") {
    const pdf = await PDFDocument.create();
    pdf.setSubject(sensitivity);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const lines = [...context, ...matrix.map((x) => x.join(" | "))].flatMap(
      (x) => {
        const safe = x.replace(/[^\x20-\x7e]/g, "?");
        return safe.match(/.{1,100}/g) ?? [""];
      },
    );
    for (let i = 0; i < lines.length; i += 40) {
      const page = pdf.addPage([842, 595]);
      page.drawText(watermark, {
        x: 40,
        y: 570,
        size: 10,
        font,
        color: rgb(0.15, 0.3, 0.2),
      });
      lines
        .slice(i, i + 40)
        .forEach((x, j) =>
          page.drawText(x, { x: 40, y: 545 - j * 12, size: 9, font }),
        );
      page.drawText(sensitivity, { x: 40, y: 20, size: 9, font });
    }
    return Buffer.from(await pdf.save());
  }
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.subject = sensitivity;
  deck.author = "EQIP";
  const lines = [...context, ...matrix.map((x) => x.join(" | "))].flatMap(
    (x) => x.match(/.{1,100}(?:\s|$)|\S+/g) ?? [""],
  );
  for (let i = 0; i < lines.length; i += 14) {
    const slide = deck.addSlide();
    slide.addText(watermark, { x: 0.4, y: 0.2, w: 12.5, h: 0.4, fontSize: 12 });
    slide.addText(lines.slice(i, i + 14).join("\n"), {
      x: 0.4,
      y: 0.8,
      w: 12.5,
      h: 5.8,
      fontSize: 12,
      breakLine: false,
    });
    slide.addText(sensitivity, { x: 0.4, y: 7, w: 12.5, h: 0.3, fontSize: 10 });
  }
  return Buffer.from(
    (await deck.write({ outputType: "nodebuffer" })) as Buffer,
  );
}
/** Read private bytes without following symlinks, and validate immutable checksum before delivery. */
export async function download(a: Actor, id: string) {
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, a),
      row = await owned(tx, current, id);
    if (row.status !== "Completed")
      throw new AppError(409, "NOT_READY", "Export is not completed.");
    const target = path.join(
      path.resolve(config.EXPORT_STORAGE_DIR),
      filename(row),
    );
    let file;
    try {
      let bytes: Buffer;
      if (config.NODE_ENV === "production") {
        const artifact = await tx.reportExportArtifact.findUnique({
          where: { exportId: row.id },
        });
        if (!artifact) throw new Error("Integrity");
        bytes = Buffer.from(artifact.bytes);
        if (!bytes.length || bytes.length > 20 * 1024 * 1024)
          throw new Error("Integrity");
      } else {
        file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
        const st = await file.stat();
        if (!st.isFile() || st.size !== row.byteLength)
          throw new Error("Integrity");
        bytes = await file.readFile();
      }
      if (
        bytes.length !== row.byteLength ||
        createHash("sha256").update(bytes).digest("hex") !== row.checksum
      )
        throw new Error("Integrity");
      await tx.auditEvent.create({
        data: {
          action: "ExportDownloaded",
          actorId: a.userId,
          entityId: row.id,
          requestId: row.id,
          category: "Data",
        },
      });
      return {
        bytes,
        filename: filename(row),
        format: s.format.parse(row.format),
        checksum: row.checksum,
      };
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(
        409,
        "FILE_UNAVAILABLE",
        "Export file is unavailable or failed integrity verification.",
      );
    } finally {
      await file?.close();
    }
  }, a);
}
/** Claim persisted work with a lease and a monotonic version fence, including expired claims. */
export async function claim(worker: string) {
  return r.transaction(async (tx) => {
    const ids = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM report_exports WHERE (status='Queued' AND available_at<=now()) OR (status='Running' AND lease_until<now()) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!ids.length) return null;
    const old = await tx.reportExport.findUniqueOrThrow({
      where: { id: ids[0].id },
    });
    const exhausted = old.attempts >= old.maxAttempts;
    const row = await tx.reportExport.update({
      where: { id: old.id, version: old.version },
      data: {
        status: exhausted ? "Failed" : "Running",
        version: { increment: 1 },
        ...(!exhausted
          ? {
              attempts: { increment: 1 },
              workerId: worker,
              leaseUntil: new Date(Date.now() + config.JOB_LEASE_MS),
            }
          : {
              lastError: "Worker attempts exhausted",
              leaseUntil: null,
              workerId: null,
            }),
      },
    });
    await r.history(tx, row, exhausted ? "ExportFailed" : "ExportClaimed");
    return exhausted ? null : row;
  });
}
/** Reuse the bounded, masked report payload for both private storage paths. */
async function renderExport(tx: r.Tx, row: ReportExport, actor: Actor) {
  const filters = s.filters.parse(row.filters),
    category = s.category.parse(row.category);
  const all = await report(
    tx,
    actor,
    category,
    { ...filters, page: 1, pageSize: 100 },
    row.cohort as s.Cohort,
  );
  all.items = (
    await r.source(tx, category, row.cohort as s.Cohort, filters, actor)
  ).map((x) =>
    Object.fromEntries(Object.entries(x).map(([k, v]) => [k, mask(v)])),
  );
  return {
    bytes: await generate(all, s.format.parse(row.format)),
    generatedAt: new Date(all.generatedAt),
  };
}
/** Publish PostgreSQL artifacts atomically in production; retain fenced filesystem recovery elsewhere. */
export async function run(job: ReportExport) {
  let prepared: ReportExport | undefined;
  let bytes: Buffer | undefined;
  const fence = async (tx: r.Tx) => {
    await tx.$queryRaw`SELECT id FROM report_exports WHERE id=${job.id}::uuid FOR UPDATE`;
    const row = await tx.reportExport.findUniqueOrThrow({
      where: { id: job.id },
    });
    if (
      row.status !== "Running" ||
      row.version !== job.version ||
      row.workerId !== job.workerId ||
      !row.leaseUntil ||
      row.leaseUntil <= new Date()
    )
      throw new AppError(409, "LEASE_LOST", "Worker lease lost.");
    const activeSession = await tx.session.findFirst({
      where: {
        userId: row.ownerId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!activeSession)
      throw new AppError(
        401,
        "SESSION_REQUIRED",
        "Owner session expired; request a new export.",
      );
    const actor = {
      ...(await r.currentActor(tx, row.ownerId)),
      sessionId: activeSession.id,
      csrfHash: activeSession.csrfHash,
    };
    await r.revalidate(
      tx,
      actor,
      s.category.parse(row.category),
      row.cohort as s.Cohort,
    );
    if (row.category === "adoption")
      await r.usageGrants(
        tx,
        actor,
        row.cohort as s.Cohort,
        s.filters.parse(row.filters),
      );
    return { row, actor };
  };
  try {
    if (config.NODE_ENV === "production") {
      await r.transaction(async (tx) => {
        const { row, actor } = await fence(tx);
        const rendered = await renderExport(tx, row, actor);
        if (!rendered.bytes.length || rendered.bytes.length > 20 * 1024 * 1024)
          throw new AppError(
            422,
            "REPORT_LIMIT",
            "Narrow filters; export exceeds the private artifact size limit.",
          );
        // Rendering can outlive the lease/session. Recheck both before publishing any bytes.
        await fence(tx);
        await r.sessionActor(tx, actor);
        const checksum = createHash("sha256")
          .update(rendered.bytes)
          .digest("hex");
        await tx.reportExportArtifact.create({
          data: { exportId: row.id, bytes: new Uint8Array(rendered.bytes) },
        });
        const done = await tx.reportExport.update({
          where: {
            id: row.id,
            version: job.version,
            status: "Running",
            workerId: job.workerId,
            leaseUntil: { gt: new Date() },
          },
          data: {
            status: "Completed",
            version: { increment: 1 },
            checksum,
            byteLength: rendered.bytes.length,
            generatedAt: rendered.generatedAt,
            workerId: null,
            leaseUntil: null,
            lastError: null,
          },
        });
        await r.history(tx, done, "ExportCompleted");
        await r.sessionActor(tx, actor);
      });
      return;
    }
    await mkdir(path.resolve(config.EXPORT_STORAGE_DIR), {
      recursive: true,
      mode: 0o700,
    });
    prepared = await r.transaction(async (tx) => {
      const { row, actor } = await fence(tx);
      const target = path.join(
        path.resolve(config.EXPORT_STORAGE_DIR),
        filename(row),
      );
      if (row.preparedChecksum && row.preparedLength) {
        let file;
        try {
          file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
          const stat = await file.stat();
          const existing = await file.readFile();
          if (
            !stat.isFile() ||
            stat.size !== row.preparedLength ||
            createHash("sha256").update(existing).digest("hex") !==
              row.preparedChecksum
          ) {
            if (
              !stat.isFile() ||
              String(stat.dev) !== row.preparedDevice ||
              String(stat.ino) !== row.preparedInode
            )
              throw new AppError(
                409,
                "FILE_COLLISION",
                "Unknown private file; not overwritten or removed.",
              );
            await quarantine(target, stat.dev, stat.ino, row.preparedChecksum);
          } else {
            bytes = existing;
            return row;
          }
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        } finally {
          await file?.close();
        }
      }
      const rendered = await renderExport(tx, row, actor);
      bytes = rendered.bytes;
      return tx.reportExport.update({
        where: { id: row.id, version: row.version },
        data: {
          preparedChecksum: createHash("sha256").update(bytes).digest("hex"),
          preparedLength: bytes.length,
          preparedAt: rendered.generatedAt,
          preparedDevice: null,
          preparedInode: null,
        },
      });
    });
    const target = path.join(
      path.resolve(config.EXPORT_STORAGE_DIR),
      filename(prepared),
    );
    // Exclusive creation never replaces an unknown file. A valid existing artifact is a recovery path.
    let file;
    try {
      file = await open(target, "wx", 0o600);
      const identity = await file.stat();
      await r.transaction(async (tx) => {
        const { row } = await fence(tx);
        if (row.preparedChecksum !== prepared!.preparedChecksum)
          throw new AppError(
            409,
            "PREPARATION_CHANGED",
            "Preparation changed.",
          );
        await tx.reportExport.update({
          where: { id: row.id, version: row.version },
          data: {
            preparedDevice: String(identity.dev),
            preparedInode: String(identity.ino),
          },
        });
      });
      await file.writeFile(bytes!);
      await file.sync();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const existing = await open(
        target,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        const stat = await existing.stat(),
          content = await existing.readFile();
        if (
          !stat.isFile() ||
          stat.size !== prepared.preparedLength ||
          createHash("sha256").update(content).digest("hex") !==
            prepared.preparedChecksum
        )
          throw new Error("Unowned collision");
      } finally {
        await existing.close();
      }
    } finally {
      await file?.close();
    }
    await r.transaction(async (tx) => {
      const { row } = await fence(tx);
      const final = await open(
        target,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      try {
        const stat = await final.stat(),
          content = await final.readFile();
        if (
          !stat.isFile() ||
          stat.size !== row.preparedLength ||
          createHash("sha256").update(content).digest("hex") !==
            row.preparedChecksum
        )
          throw new AppError(
            409,
            "FILE_INTEGRITY",
            "Prepared file integrity changed.",
          );
      } finally {
        await final.close();
      }
      const done = await tx.reportExport.update({
        where: { id: row.id, version: row.version },
        data: {
          status: "Completed",
          version: { increment: 1 },
          checksum: prepared!.preparedChecksum,
          byteLength: prepared!.preparedLength,
          generatedAt: prepared!.preparedAt,
          workerId: null,
          leaseUntil: null,
          lastError: null,
        },
      });
      await r.history(tx, done, "ExportCompleted");
    });
  } catch (error) {
    // Preserve attempt artifacts for fenced recovery; never unlink after losing the lease.
    if (error instanceof AppError && error.code === "LEASE_LOST") throw error;
    await r.transaction(async (tx) => {
      const row = await tx.reportExport.findUniqueOrThrow({
        where: { id: job.id },
      });
      if (row.status !== "Running" || row.version !== job.version) return;
      const retry =
        !(error instanceof AppError) && row.attempts < row.maxAttempts;
      const failed = await tx.reportExport.update({
        where: { id: row.id, version: row.version },
        data: {
          status: retry ? "Queued" : "Failed",
          version: { increment: 1 },
          workerId: null,
          leaseUntil: null,
          availableAt: new Date(
            Date.now() + config.JOB_RETRY_MS * row.attempts,
          ),
          lastError:
            error instanceof AppError
              ? error.message
              : "File generation failed; retry scheduled or attempts exhausted.",
        },
      });
      await r.history(tx, failed, retry ? "ExportRetryQueued" : "ExportFailed");
    });
  }
}
/** Quarantine an identified owned inode without replacing any quarantine destination.
 * Notes: private storage must exclude untrusted writers; identity is rechecked before unlink.
 */
async function quarantine(
  target: string,
  device: number,
  inode: number,
  checksum: string,
) {
  const current = await lstat(target);
  if (!current.isFile() || current.dev !== device || current.ino !== inode)
    throw new AppError(
      409,
      "FILE_COLLISION",
      "File identity changed; untouched.",
    );
  const destination = `${target}.quarantine-${checksum}-${inode}`;
  await link(target, destination);
  const linked = await lstat(destination),
    latest = await lstat(target);
  if (
    linked.dev !== device ||
    linked.ino !== inode ||
    latest.dev !== device ||
    latest.ino !== inode
  )
    throw new AppError(
      409,
      "FILE_COLLISION",
      "File identity changed; retained for review.",
    );
  await unlink(target);
}
/** Process one real queued export in the shared worker loop. */
export async function tick(worker: string) {
  const job = await claim(worker);
  if (!job) return false;
  await run(job);
  return true;
}
