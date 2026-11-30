/** Enforce scoped procedure policy, human routing, expiry and atomic audited transitions. */
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import * as s from "./schema";
import * as r from "./repository";
/** Require explicit view plus a distinct business grant. */
export function authorize(actor: Actor, permission: string, row: r.Scope) {
  if (
    !can(
      actor,
      "governance",
      "View",
      row.segmentId,
      row.applicationId ?? undefined,
    ) ||
    !can(
      actor,
      "governance",
      permission,
      row.segmentId,
      row.applicationId ?? undefined,
    )
  )
    throw new AppError(403, "FORBIDDEN", "Governance permission denied.");
}
/** Treat elapsed approvals as expired without rewriting immutable decision history. */
export function effective(
  row: { status: string; expiresAt?: Date },
  now = new Date(),
) {
  return row.expiresAt &&
    row.expiresAt <= now &&
    ["Pending", "Approved"].includes(row.status)
    ? "Expired"
    : row.status;
}
/** Reject stale writes before any mutation. */
function version(row: { version: number }, expected: number) {
  if (row.version !== expected)
    throw new AppError(
      409,
      "VERSION_CONFLICT",
      "Governance record changed. Reload first.",
    );
}
/** Resolve only authorized detail and full immutable history. */
async function find(tx: r.Transaction, actor: Actor, kind: s.Kind, id: string) {
  s.uuid.parse(id);
  const row = await r.find(tx, kind, { AND: [{ id }, r.scope(actor)] });
  if (!row)
    throw new AppError(404, "NOT_FOUND", "Governance record not found.");
  return row;
}
/** Validate current active scope, procedure applicability and reviewer authority. */
async function validate(
  tx: r.Transaction,
  actor: Actor,
  kind: s.Kind,
  data: Record<string, unknown>,
) {
  const scoped = data as r.Scope & {
    procedureId?: string | null;
    gateId?: string;
  };

  const ref = await r.references(tx, scoped);
  if (
    !ref.segment ||
    (scoped.applicationId &&
      (!ref.app ||
        ref.app.segmentId !== scoped.segmentId ||
        ref.app.lifecycleStatus !== "Active")) ||
    (scoped.releaseId &&
      (!ref.release ||
        ref.release.applicationId !== scoped.applicationId ||
        ref.release.segmentId !== scoped.segmentId))
  )
    throw new AppError(
      422,
      "INVALID_SCOPE",
      "Use an active matching application and release.",
    );
  if (
    scoped.procedureId &&
    (!ref.procedure ||
      ref.procedure.status !== "Active" ||
      ref.procedure.segmentId !== scoped.segmentId ||
      (ref.procedure.applicationId &&
        ref.procedure.applicationId !== scoped.applicationId) ||
      (ref.procedure.releaseId &&
        ref.procedure.releaseId !== scoped.releaseId) ||
      (ref.release &&
        ref.procedure.applicableReleaseTypes.length &&
        !ref.procedure.applicableReleaseTypes.includes(
          ref.release.releaseType,
        )))
  )
    throw new AppError(
      422,
      "INVALID_PROCEDURE",
      "Procedure is inactive or outside request applicability.",
    );
  if (kind === "procedures") {
    const owner = await r.currentActor(tx, String(data.ownerId));
    authorize(owner, "View", scoped);
    return;
  }
  if (
    new Date(String((data as Record<string, unknown>).expiresAt)) <= new Date()
  )
    throw new AppError(422, "EXPIRED", "Future expiry is required.");
  if (data.reviewerId === actor.userId)
    throw new AppError(
      403,
      "SELF_APPROVAL",
      "A distinct reviewer is required.",
    );
  const reviewer = await r.currentActor(tx, String(data.reviewerId));
  authorize(reviewer, kind === "waivers" ? "Waive" : "Approve", scoped);
  if (
    kind === "waivers" &&
    (!scoped.releaseId ||
      !ref.gate ||
      ref.gate.releaseId !== scoped.releaseId ||
      ref.gate.version !== data.gateVersion ||
      !ref.gate.waiverEligible)
  )
    throw new AppError(
      422,
      "INVALID_GATE",
      "Use the current eligible gate in this release.",
    );
}
/** Attach only validated artifacts within authoritative execution scope. */
async function attach(tx: r.Transaction, kind: s.Kind, row: r.Row, id: string) {
  const e = await r.artifact(tx, id);
  if (
    !e ||
    !e.validated ||
    e.execution.segmentId !== row.segmentId ||
    (row.applicationId && e.execution.applicationId !== row.applicationId) ||
    (row.releaseId && e.execution.releaseId !== row.releaseId)
  )
    throw new AppError(
      422,
      "INVALID_EVIDENCE",
      "Validated same-scope evidence is required.",
    );
  await r.attach(tx, kind, row.id, id);
}
/** Return safe state, effective expiry and complete audited history. */
export function detail(actor: Actor, kind: s.Kind, id: string) {
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    const row = await find(tx, current, kind, id);
    return {
      ...row,
      effectiveStatus: effective(row),
      history: await r.histories(tx, kind, id),
    };
  }, actor);
}
/** Create complete procedures or pending review requests; never fabricate decisions. */
export function create(
  actor: Actor,
  kind: s.Kind,
  raw: unknown,
  requestId: string,
) {
  const parsed = s.fields(kind).parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    authorize(current, "Create", parsed);
    await validate(tx, current, kind, parsed);
    const { evidenceIds = [], ...data } = parsed as typeof parsed & {
      evidenceIds?: string[];
    };
    if (kind === "procedures") authorize(current, "Configure", data);
    const row = await r.insert(tx, kind, {
      ...data,
      ...(kind === "approvals"
        ? {
            procedureVersion:
              "procedureId" in data && data.procedureId
                ? (await r.references(tx, data)).procedure?.configVersion
                : null,
          }
        : {}),
      ...(kind === "procedures"
        ? {}
        : {
            requesterId: current.userId,
            expiresAt: new Date(
              String((data as Record<string, unknown>).expiresAt),
            ),
          }),
    });
    for (const id of evidenceIds) await attach(tx, kind, row as r.Row, id);
    await r.history(
      tx,
      kind,
      row,
      current.userId,
      "Created",
      kind === "procedures"
        ? "Procedure configured"
        : String((data as Record<string, unknown>).justification),
    );
    await audit(tx, "GovernanceCreated", requestId, current.userId, row.id);
    await r.invalidate(tx, row);
    return { ...row, effectiveStatus: effective(row) };
  }, actor);
}
/** Edit only pending requests or procedure configuration; keep scope and responsibility immutable. */
export function patch(
  actor: Actor,
  kind: s.Kind,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const schema = s
    .fields(kind)
    .partial()
    .extend({ version: s.decision.shape.version })
    .strict();
  const input = schema.parse(raw);
  if (Object.keys(input).length < 2)
    throw new AppError(422, "NO_CHANGE", "Provide an edit.");
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    const row = await find(tx, current, kind, id);
    authorize(current, "Edit", row);
    if (kind === "procedures") authorize(current, "Configure", row);
    version(row, input.version);
    if (kind === "procedures") authorize(current, "Configure", row);
    else if (
      row.status !== "Pending" ||
      ("requesterId" in row && row.requesterId !== current.userId)
    )
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Only the requester may edit a pending request.",
      );
    const data = s.fields(kind).parse({
      ...Object.fromEntries(
        Object.keys(s.fields(kind).shape)
          .filter((k) => k in row)
          .map((k) => [
            k,
            row[k as keyof typeof row] instanceof Date
              ? (row[k as keyof typeof row] as Date).toISOString()
              : row[k as keyof typeof row],
          ]),
      ),
      ...Object.fromEntries(
        Object.entries(input).filter(([k]) => k !== "version"),
      ),
    });
    for (const key of [
      "segmentId",
      "applicationId",
      "releaseId",
      "procedureId",
      "reviewerId",
      "gateId",
      "gateVersion",
    ])
      if (
        key in input &&
        input[key as keyof typeof input] !== row[key as keyof typeof row]
      )
        throw new AppError(
          409,
          "HISTORY_RETAINED",
          "Scope, routing and target are immutable.",
        );
    await validate(tx, current, kind, data);
    const { evidenceIds = [], ...values } = data as typeof data & {
      evidenceIds?: string[];
    };
    const saved = await r.save(tx, kind, id, input.version, {
      ...values,

      ...(kind === "procedures"
        ? {}
        : {
            expiresAt: new Date(
              String((values as Record<string, unknown>).expiresAt),
            ),
          }),
    });
    for (const evidenceId of evidenceIds)
      await attach(tx, kind, saved as r.Row, evidenceId);
    await r.history(
      tx,
      kind,
      saved,
      current.userId,
      "Edited",
      "Explicit pending/configuration edit",
    );
    await audit(tx, "GovernanceEdited", requestId, current.userId, id);
    await r.invalidate(tx, saved);
    return saved;
  }, actor);
}
/** Decide only routed unexpired pending requests, revalidating actual grants and scope atomically. */
export function decide(
  actor: Actor,
  kind: s.Kind,
  id: string,
  raw: unknown,
  requestId: string,
) {
  if (kind === "procedures")
    throw new AppError(
      422,
      "INVALID_WORKFLOW",
      "Procedures are configured, not decided.",
    );
  const input = s.decision.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    const row = await find(tx, current, kind, id);
    if (!("requesterId" in row))
      throw new AppError(422, "INVALID_WORKFLOW", "Review request required.");
    authorize(current, kind === "waivers" ? "Waive" : "Approve", row);
    version(row, input.version);
    if (row.requesterId === current.userId)
      throw new AppError(403, "SELF_APPROVAL", "Self approval is forbidden.");
    if (row.reviewerId !== current.userId)
      throw new AppError(
        403,
        "ROUTING_DENIED",
        "Only the routed reviewer may decide.",
      );
    if (effective(row) !== "Pending")
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Only unexpired pending requests may be decided.",
      );
    if (kind === "approvals" && "procedureVersion" in row && row.procedureId) {
      const procedure = (await r.references(tx, row)).procedure;
      if (!procedure || row.procedureVersion !== procedure.configVersion)
        throw new AppError(
          409,
          "PROCEDURE_CHANGED",
          "Request a review of the current procedure configuration.",
        );
    }
    const requester = await r.currentActor(tx, row.requesterId);
    await validate(tx, requester, kind, {
      ...row,
      expiresAt: row.expiresAt.toISOString(),
    });
    const saved = await r.save(tx, kind, id, input.version, {
      status: input.decision,
      decisionReason: input.reason,
      decidedAt: new Date(),
    });
    await r.history(
      tx,
      kind,
      saved,
      current.userId,
      input.decision,
      input.reason,
    );
    await audit(tx, "GovernanceDecided", requestId, current.userId, id);
    await r.invalidate(tx, saved);
    return saved;
  }, actor);
}
/** Withdraw pending risk/exception requests rather than destroying retained history. */
export function withdraw(
  actor: Actor,
  kind: s.Kind,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.decision.pick({ version: true, reason: true }).parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    const row = await find(tx, current, kind, id);
    authorize(current, "Edit", row);
    if (kind === "procedures") authorize(current, "Configure", row);
    version(row, input.version);
    if (
      !("requesterId" in row) ||
      row.requesterId !== current.userId ||
      row.status !== "Pending"
    )
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Only your pending request can be withdrawn.",
      );
    const saved = await r.save(tx, kind, id, input.version, {
      status: "Withdrawn",
    });
    await r.history(tx, kind, saved, current.userId, "Withdrawn", input.reason);
    await audit(tx, "GovernanceWithdrawn", requestId, current.userId, id);
    await r.invalidate(tx, saved);
  }, actor);
}
/** Attach evidence as a versioned auditable business action. */
export function evidence(
  actor: Actor,
  kind: s.Kind,
  id: string,
  raw: unknown,
  requestId: string,
) {
  const input = s.evidence.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    const row = await find(tx, current, kind, id);
    authorize(current, "Edit", row);
    if (kind === "procedures") authorize(current, "Configure", row);
    version(row, input.version);
    if (
      "requesterId" in row &&
      (row.status !== "Pending" || row.requesterId !== current.userId)
    )
      throw new AppError(
        409,
        "INVALID_TRANSITION",
        "Attach before review, as requester.",
      );
    await attach(tx, kind, row, input.evidenceId);
    const saved = await r.save(tx, kind, id, input.version, {});
    await r.history(
      tx,
      kind,
      saved,
      current.userId,
      "EvidenceAttached",
      input.reason,
    );
    await audit(
      tx,
      "GovernanceEvidenceAttached",
      requestId,
      current.userId,
      id,
    );
    await r.invalidate(tx, saved);
    return saved;
  }, actor);
}
/** Apply every inventory filter before totals and pagination. */
export function list(actor: Actor, kind: s.Kind, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    let rows = await filtered(tx, current, kind, q);
    rows.sort(
      (a, b) =>
        String(a[q.sort]).localeCompare(String(b[q.sort])) *
          (q.direction === "asc" ? 1 : -1) || a.id.localeCompare(b.id),
    );
    return {
      items: rows
        .slice((q.page - 1) * q.pageSize, q.page * q.pageSize)
        .map((row) => ({ ...row, effectiveStatus: effective(row) })),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  }, actor);
}
/** Filter authorized SQL rows before aggregation, including effective expiry and responsible owner. */
async function filtered(
  tx: r.Transaction,
  actor: Actor,
  kind: s.Kind,
  q: ReturnType<typeof s.filters.parse>,
) {
  const rows = await r.rows(tx, kind, {
    AND: [
      r.scope(actor),
      {
        ...(q.segmentId ? { segmentId: q.segmentId } : {}),
        ...(q.applicationId ? { applicationId: q.applicationId } : {}),
        ...(q.releaseId ? { releaseId: q.releaseId } : {}),
        ...(q.q ? { name: { contains: q.q, mode: "insensitive" } } : {}),
      },
    ],
  });
  return rows.filter(
    (row) =>
      (!q.status || effective(row) === q.status) &&
      (!q.ownerId ||
        ("ownerId" in row ? row.ownerId : row.requesterId) === q.ownerId) &&
      (!q.procedureId ||
        (kind === "procedures"
          ? row.id
          : "procedureId" in row
            ? row.procedureId
            : null) === q.procedureId),
  );
}
/** Calculate measured compliance and leave absent measurement providers unavailable. */
export function summary(actor: Actor, raw: unknown) {
  const q = s.filters.parse(raw);
  return r.transaction(async (tx) => {
    const current = await r.sessionActor(tx, actor);
    const records = await Promise.all(
      s.kinds.map((kind) =>
        filtered(
          tx,
          current,
          kind,
          kind === "procedures"
            ? { ...q, applicationId: undefined, releaseId: undefined }
            : q,
        ),
      ),
    );
    const [procedures, approvals, waivers, risks, exceptions] = records;
    const ratio = (n: number, d: number, source: string) => ({
      value: d ? (100 * n) / d : null,
      numerator: d ? n : null,
      denominator: d || null,
      availability: d ? "Measured" : "Unavailable",
      source,
    });
    const pending = records
      .flat()
      .filter((row) => effective(row) === "Pending");
    const now = new Date();
    const validApprovals = await Promise.all(
      approvals.map((a) => r.currentReview(tx, a, now)),
    );
    const approvalCompliance = ratio(
      validApprovals.filter(Boolean).length,
      approvals.length,
      "Current authorized unexpired routed approvals bound to procedure configVersion",
    );
    const checks = await Promise.all(
      procedures.map(async (p) => {
        if (
          !("requiredEvidence" in p) ||
          p.status !== "Active" ||
          !p.requiredApplicability
        )
          return [];
        const cohort = await r.cohorts(tx, current, p, q);
        const policy = s.policy(p.complianceRule, p.requiredApproval);
        const links = await r.find(tx, "procedures", { id: p.id });
        return Promise.all(
          cohort.map(async (target) => {
            const inputs = await r.policyInputs(tx, target);
            if (
              p.applicableTestTypes.length &&
              !inputs.tests.some((x) =>
                p.applicableTestTypes.includes(x.testingType),
              ) &&
              !inputs.executions.some((x) =>
                p.applicableTestTypes.includes(x.testingType),
              )
            )
              return null;
            const artifacts: NonNullable<typeof links>["evidence"] = [];
            for (const link of links?.evidence ?? []) {
              const e = await r.artifact(tx, link.evidenceId);
              if (
                e?.validated &&
                e.execution.applicationId === target.applicationId &&
                (!target.releaseId ||
                  e.execution.releaseId === target.releaseId)
              )
                artifacts.push(link);
            }
            const required = policy.evidence ? p.requiredEvidence.length : 0;
            const attached = policy.evidence
              ? p.requiredEvidence.filter((key) =>
                  artifacts.some((x) => x.evidence.requirement === key),
                ).length
              : 0;
            const matchedApprovals = approvals.filter(
              (a, i) =>
                "procedureId" in a &&
                a.procedureId === p.id &&
                a.applicationId === target.applicationId &&
                a.releaseId === target.releaseId &&
                validApprovals[i],
            );
            const approved = !policy.approval || matchedApprovals.length > 0;
            const tests = inputs.tests.filter(
              (x) =>
                !p.applicableTestTypes.length ||
                p.applicableTestTypes.includes(x.testingType),
            );
            const frameworkRequired = policy.framework ? tests.length : 0;
            const frameworkPassed = policy.framework
              ? tests.filter((x) => p.frameworks.includes(x.framework)).length
              : 0;
            const components = [
              ...(policy.evidence && required
                ? [
                    {
                      component: "evidence",
                      value: (100 * attached) / required,
                    },
                  ]
                : []),
              ...(policy.approval
                ? [{ component: "approval", value: approved ? 100 : 0 }]
                : []),
              ...(policy.framework
                ? [
                    {
                      component: "framework",
                      value: frameworkRequired
                        ? (100 * frameworkPassed) / frameworkRequired
                        : null,
                    },
                  ]
                : []),
              ...(policy.tool ? [{ component: "tool", value: null }] : []),
            ];
            return {
              id: p.id,
              name: p.name,
              ...target,
              ownerId: p.ownerId,
              configVersion: p.configVersion,
              weight: p.weight,
              component: p.component,
              compliant:
                attached === required &&
                approved &&
                (!policy.framework ||
                  (frameworkRequired > 0 &&
                    frameworkPassed === frameworkRequired)) &&
                !policy.tool,
              required,
              attached,
              frameworkRequired,
              frameworkPassed,
              toolUnavailable: policy.tool,
              updatedAt: p.updatedAt,
              score: components.length
                ? components.some((c) => c.value === null)
                  ? null
                  : components.reduce((n, c) => n + c.value!, 0) /
                    components.length
                : 100,
              provenance: {
                policy: p.complianceRule,
                configuredWeight: p.weight,
                configuredComponent: p.component,
                policySource: p.provenance,
                components,
                evidenceIds: artifacts.map((x) => x.evidenceId),
                testIds: tests.map((x) => x.id),
                approvalIds: matchedApprovals.map((a) => a.id),
              },
            };
          }),
        );
      }),
    );
    const procedureChecks = checks
      .flat()
      .filter((x): x is NonNullable<typeof x> => !!x);
    const totalWeight = procedureChecks.reduce((n, x) => n + x.weight, 0);
    const eqe = {
      value:
        totalWeight && procedureChecks.every((x) => x.score !== null)
          ? procedureChecks.reduce((n, x) => n + x.weight * x.score!, 0) /
            totalWeight
          : null,
      availability:
        totalWeight && procedureChecks.every((x) => x.score !== null)
          ? "Measured"
          : "Unavailable",
      numerator:
        totalWeight && procedureChecks.every((x) => x.score !== null)
          ? procedureChecks.reduce((n, x) => n + x.weight * x.score!, 0)
          : null,
      denominator: totalWeight || null,
      source:
        "Configured procedure weight per applicability obligation; equal mean of enabled policy components; unavailable component propagates null",
      provenance: procedureChecks.map((x) => ({
        procedureId: x.id,
        applicationId: x.applicationId,
        releaseId: x.releaseId,
        configVersion: x.configVersion,
        ...x.provenance,
      })),
    };
    const adherence = ratio(
      procedureChecks.filter((x) => x.compliant).length,
      procedureChecks.length,
      "Required active procedure × authorized active application, or matching release when release-targeted/type-filtered; test-type matches persisted scoped tests/executions",
    );
    const artifact = ratio(
      procedureChecks.reduce((n, x) => n + (x.attached ?? 0), 0),
      procedureChecks.reduce((n, x) => n + (x.required ?? 0), 0),
      "Exact validated procedure evidence requirements",
    );
    const missing = {
      value: null,
      availability: "Unavailable",
      numerator: null,
      denominator: null,
      source:
        "No authoritative persisted tool identifier or governance team assignment; execution squad is not procedure ownership",
    };
    const releases = await r.complianceReleases(tx, current, q);
    const gateResults = (
      await Promise.all(releases.map((row) => r.liveGateChecks(tx, row, now)))
    ).flat();
    const gateCompliance = ratio(
      gateResults.filter((g) => ["Pass", "Waived"].includes(g.status)).length,
      gateResults.length,
      "Hybrid: approval and waiver authority live; other gate inputs explicitly persisted snapshots, never live certification",
    );
    const noncompliant = procedureChecks.filter((x) => !x.compliant);
    const gateFailures = gateResults.filter((g) =>
      ["Fail", "Warning", "Unavailable"].includes(g.status),
    );

    return {
      eqeComplianceScore: eqe,
      procedureAdherence: adherence,
      requiredArtifactCompletion: artifact,
      auditEvidenceCompletion: artifact,
      approvalCompliance,
      qualityGateCompliance: gateCompliance,
      frameworkCompliance: ratio(
        procedureChecks.reduce((n, x) => n + x.frameworkPassed, 0),
        procedureChecks.reduce((n, x) => n + x.frameworkRequired, 0),
        "Non-retired scoped test framework exact membership in procedure frameworks; test IDs in nonCompliance provenance",
      ),
      toolCompliance: missing,
      waiverCount: waivers.length,
      riskAcceptanceCount: risks.length,
      policyExceptionCount: exceptions.length,
      agingGovernanceItems: [
        ...pending.map((row) => ({
          id: row.id,
          name: row.name,
          createdAt: row.createdAt,
        })),
        ...noncompliant.map((row) => ({
          id: row.id,
          name: row.name,
          createdAt: row.updatedAt,
        })),
      ].map((row) => ({
        id: row.id,
        name: row.name,
        ageDays: Math.floor((Date.now() - row.createdAt.getTime()) / 86400000),
      })),
      nonCompliantApplications: new Set([
        ...noncompliant.map((x) => x.applicationId).filter(Boolean),
        ...gateFailures.map((x) => x.applicationId),
      ]).size,
      nonCompliantReleases: new Set([
        ...noncompliant.map((x) => x.releaseId).filter(Boolean),
        ...gateFailures.map((x) => x.releaseId),
      ]).size,
      nonCompliantTeams: missing,
      nonCompliance: noncompliant,
      gateNonCompliance: gateFailures,
      gateMeasurements: gateResults,
      applicabilityCohort: procedureChecks,
      records: records.map((items, i) => ({
        kind: s.kinds[i],
        count: items.length,
      })),
      asOf: new Date(),
    };
  }, actor);
}
