/** Own named PostgreSQL governance reads, writes, references and immutable audit snapshots. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import { Kind } from "./schema";
export type Transaction = Prisma.TransactionClient;
export type Scope = {
  segmentId: string;
  applicationId: string | null;
  releaseId: string | null;
};
/** Scope all reads before count and pagination. */
export function scope(actor: Actor): Prisma.ProcedureWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "governance" && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((s) =>
      can(
        actor,
        "governance",
        "View",
        s.segmentId,
        s.applicationId ?? undefined,
      ),
    )
    .map((s) => ({
      segmentId: s.segmentId,
      ...(s.applicationId ? { applicationId: s.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Commit state and audit together under the shared mapping lock. */
export async function transaction<T>(
  work: (tx: Transaction) => Promise<T>,
  actor?: Actor,
) {
  try {
    return await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
        const result = await work(tx);
        if (actor) await sessionActor(tx, actor);
        return result;
      },
      { isolationLevel: "Serializable", timeout: 15000 },
    );
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2025", "P2034"].includes(e.code)
    )
      throw new AppError(
        409,
        "CONFLICT",
        "Related or concurrent change. Reload first.",
      );
    throw e;
  }
}
const person = { select: { id: true, name: true } };
const reviewInclude = {
  requester: person,
  reviewer: person,
  evidence: { include: { evidence: true } },
};
/** Resolve a named workflow with safe responsible-party projections. */
export async function find(
  tx: Transaction,
  kind: Kind,
  where: Prisma.ProcedureWhereInput,
) {
  switch (kind) {
    case "procedures":
      return tx.procedure.findFirst({
        where,
        include: { owner: person, evidence: { include: { evidence: true } } },
      });
    case "approvals":
      return tx.approval.findFirst({
        where: where as Prisma.ApprovalWhereInput,
        include: reviewInclude,
      });
    case "waivers":
      return tx.waiver.findFirst({
        where: where as Prisma.WaiverWhereInput,
        include: reviewInclude,
      });
    case "risk-acceptances":
      return tx.riskAcceptance.findFirst({
        where: where as Prisma.RiskAcceptanceWhereInput,
        include: reviewInclude,
      });
    case "policy-exceptions":
      return tx.policyException.findFirst({
        where: where as Prisma.PolicyExceptionWhereInput,
        include: reviewInclude,
      });
  }
}
export type Row = NonNullable<Awaited<ReturnType<typeof find>>>;
/** Read complete authorized records; caller applies business filters before aggregating. */
export async function rows(
  tx: Transaction,
  kind: Kind,
  where: Prisma.ProcedureWhereInput,
) {
  switch (kind) {
    case "procedures":
      return tx.procedure.findMany({ where });
    case "approvals":
      return tx.approval.findMany({
        where: where as Prisma.ApprovalWhereInput,
      });
    case "waivers":
      return tx.waiver.findMany({ where: where as Prisma.WaiverWhereInput });
    case "risk-acceptances":
      return tx.riskAcceptance.findMany({
        where: where as Prisma.RiskAcceptanceWhereInput,
      });
    case "policy-exceptions":
      return tx.policyException.findMany({
        where: where as Prisma.PolicyExceptionWhereInput,
      });
  }
}
/** Insert only a validated named record, never a dynamic model delegate. */
export function insert(
  tx: Transaction,
  kind: Kind,
  data: Record<string, unknown>,
) {
  switch (kind) {
    case "procedures":
      return tx.procedure.create({
        data: data as Prisma.ProcedureUncheckedCreateInput,
      });
    case "approvals":
      return tx.approval.create({
        data: data as Prisma.ApprovalUncheckedCreateInput,
      });
    case "waivers":
      return tx.waiver.create({
        data: data as Prisma.WaiverUncheckedCreateInput,
      });
    case "risk-acceptances":
      return tx.riskAcceptance.create({
        data: data as Prisma.RiskAcceptanceUncheckedCreateInput,
      });
    case "policy-exceptions":
      return tx.policyException.create({
        data: data as Prisma.PolicyExceptionUncheckedCreateInput,
      });
  }
}
/** Advance expected versions for explicit editing, withdrawal, evidence or decision workflows. */
export function save(
  tx: Transaction,
  kind: Kind,
  id: string,
  version: number,
  data: Record<string, unknown>,
) {
  const update = { ...data, version: { increment: 1 } };
  switch (kind) {
    case "procedures":
      return tx.procedure.update({
        where: { id, version },
        data: update as Prisma.ProcedureUncheckedUpdateInput,
      });
    case "approvals":
      return tx.approval.update({
        where: { id, version },
        data: update as Prisma.ApprovalUncheckedUpdateInput,
      });
    case "waivers":
      return tx.waiver.update({
        where: { id, version },
        data: update as Prisma.WaiverUncheckedUpdateInput,
      });
    case "risk-acceptances":
      return tx.riskAcceptance.update({
        where: { id, version },
        data: update as Prisma.RiskAcceptanceUncheckedUpdateInput,
      });
    case "policy-exceptions":
      return tx.policyException.update({
        where: { id, version },
        data: update as Prisma.PolicyExceptionUncheckedUpdateInput,
      });
  }
}
/** Resolve current user grants and assignments inside the business transaction. */
export async function currentActor(
  tx: Transaction,
  id: string,
): Promise<Actor> {
  const user = await tx.user.findUnique({
    where: { id },
    include: {
      role: { include: { permissions: true } },
      scopes: {
        include: {
          role: { include: { permissions: true } },
          segment: true,
          application: true,
        },
      },
    },
  });
  if (!user || user.status !== "Active")
    throw new AppError(403, "FORBIDDEN", "Active responsible party required.");
  return {
    userId: id,
    sessionId: "",
    csrfHash: "",
    platformAdmin: user.role.name === "Platform Administrator",
    permissions: user.role.permissions,
    scopes: user.scopes
      .filter((s) => !s.application || s.application.segmentId === s.segmentId)
      .map((s) => ({
        id: s.id,
        segmentId: s.segmentId,
        segmentName: s.segment.name,
        applicationId: s.applicationId,
        applicationName: s.application?.name ?? null,
        role: s.role.name,
        permissions: s.role.permissions.filter(
          (p) =>
            (!["Read Only User", "Auditor"].includes(s.role.name) ||
              p.permission === "View") &&
            s.role.name !== "Vendor Partner",
        ),
      })),
  };
}
/** Reload the presented session inside the transaction; reference users need no session. */
export async function sessionActor(
  tx: Transaction,
  actor: Actor,
): Promise<Actor> {
  // Serialize revocation against the authenticated operation, not against an HTTP snapshot.
  await tx.$queryRaw`SELECT id FROM sessions WHERE id=${actor.sessionId}::uuid FOR UPDATE`;
  const session = await tx.session.findUnique({
    where: { id: actor.sessionId },
  });
  if (
    !session ||
    session.userId !== actor.userId ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    session.csrfHash !== actor.csrfHash
  )
    throw new AppError(401, "SESSION_REQUIRED", "Sign in to continue.");
  return {
    ...(await currentActor(tx, actor.userId)),
    sessionId: session.id,
    csrfHash: session.csrfHash,
  };
}
/** Revalidate a saved approval using the same authority policy as release evaluation. */
export async function currentReview(
  tx: Transaction,
  row: { id: string },
  now = new Date(),
) {
  const saved = await tx.approval.findUnique({
    where: { id: row.id },
    include: {
      procedure: true,
      reviewer: {
        include: {
          role: { include: { permissions: true } },
          scopes: { include: { role: { include: { permissions: true } } } },
        },
      },
    },
  });
  return (
    !!saved &&
    validReview(saved, "Approve", now) &&
    (!saved.procedureId ||
      (!!saved.procedure &&
        saved.procedure.status === "Active" &&
        saved.procedureVersion === saved.procedure.configVersion))
  );
}
/** Read persisted test frameworks and execution testing types within the exact procedure scope. */
export async function policyInputs(tx: Transaction, row: Scope) {
  return {
    tests: await tx.testCase.findMany({
      where: {
        application: { segmentId: row.segmentId },
        ...(row.applicationId ? { applicationId: row.applicationId } : {}),
        ...(row.releaseId
          ? {
              OR: [
                { linkedReleaseId: row.releaseId },
                {
                  memberships: {
                    some: {
                      suite: {
                        releases: { some: { releaseId: row.releaseId } },
                      },
                    },
                  },
                },
              ],
            }
          : {}),
        status: { not: "Retired" },
      },
    }),
    executions: await tx.execution.findMany({
      where: {
        segmentId: row.segmentId,
        ...(row.applicationId ? { applicationId: row.applicationId } : {}),
        ...(row.releaseId ? { releaseId: row.releaseId } : {}),
      },
    }),
  };
}
/** Persist full snapshots and retain responsible actor and reason. */
export async function history(
  tx: Transaction,
  kind: Kind,
  row: { id: string; version: number },
  actorId: string,
  action: string,
  reason: string,
) {
  await tx.governanceHistory.create({
    data: {
      kind,
      entityId: row.id,
      version: row.version,
      actorId,
      action,
      reason,
      snapshot: JSON.parse(JSON.stringify(row)),
    },
  });
}
/** Attach existing validated evidence with actual foreign keys. */
export function attach(
  tx: Transaction,
  kind: Kind,
  id: string,
  evidenceId: string,
) {
  const field = {
    procedures: "procedureId",
    approvals: "approvalId",
    waivers: "waiverId",
    "risk-acceptances": "riskAcceptanceId",
    "policy-exceptions": "policyExceptionId",
  }[kind];
  return tx.governanceEvidence.create({ data: { [field]: id, evidenceId } });
}
/** Resolve all reference state used for governance policy. */
export async function references(
  tx: Transaction,
  data: Scope & { procedureId?: string | null; gateId?: string },
) {
  return {
    app: data.applicationId
      ? await tx.application.findUnique({ where: { id: data.applicationId } })
      : null,
    release: data.releaseId
      ? await tx.release.findUnique({ where: { id: data.releaseId } })
      : null,
    procedure: data.procedureId
      ? await tx.procedure.findUnique({ where: { id: data.procedureId } })
      : null,
    gate: data.gateId
      ? await tx.gateDefinition.findUnique({ where: { id: data.gateId } })
      : null,
    segment: await tx.segment.findUnique({ where: { id: data.segmentId } }),
  };
}
/** Read immutable history for a single authorized entity. */
export function histories(tx: Transaction, kind: Kind, id: string) {
  return tx.governanceHistory.findMany({
    where: { kind, entityId: id },
    orderBy: { version: "desc" },
  });
}
/** Resolve inert artifact metadata and its authoritative execution scope. */
export function artifact(tx: Transaction, id: string) {
  return tx.evidence.findUnique({
    where: { id },
    include: { execution: true },
  });
}
/** Collect current release-scoped human approvals and gate-version waivers. */
export async function releaseReviews(
  tx: Transaction,
  row: { id: string; applicationId: string; segmentId: string },
) {
  const where = {
    releaseId: row.id,
    applicationId: row.applicationId,
    segmentId: row.segmentId,
  };
  return {
    approvals: await tx.approval.findMany({
      where,
      include: {
        reviewer: {
          include: {
            role: { include: { permissions: true } },
            scopes: { include: { role: { include: { permissions: true } } } },
          },
        },
      },
    }),
    waivers: await tx.waiver.findMany({
      where,
      include: {
        reviewer: {
          include: {
            role: { include: { permissions: true } },
            scopes: { include: { role: { include: { permissions: true } } } },
          },
        },
      },
    }),
  };
}
/** Invalidate release caches when governance changes; reevaluation restores measurements. */
export async function invalidate(tx: Transaction, row: Scope) {
  if (row.releaseId) {
    await tx.$executeRaw`SELECT clear_release_summary(${row.releaseId}::uuid)`;
    await tx.release.update({
      where: { id: row.releaseId },
      data: { version: { increment: 1 } },
    });
  }
}
/** Determine whether a saved decision still has active scoped reviewer authority. */
export function validReview(
  row: Omit<
    Awaited<ReturnType<typeof releaseReviews>>["approvals"][number],
    "procedureVersion" | "demandId" | "demandVersion"
  >,
  permission = "Approve",
  now = new Date(),
) {
  if (
    row.status !== "Approved" ||
    row.expiresAt <= now ||
    !row.decidedAt ||
    !row.decisionReason?.trim() ||
    row.requesterId === row.reviewerId ||
    row.reviewer.status !== "Active"
  )
    return false;
  const grants = (permissions: { resource: string; permission: string }[]) =>
    permissions.some(
      (p) => p.resource === "governance" && p.permission === permission,
    ) &&
    permissions.some(
      (p) => p.resource === "governance" && p.permission === "View",
    );
  return (
    (row.reviewer.role.name === "Platform Administrator" &&
      grants(row.reviewer.role.permissions)) ||
    row.reviewer.scopes.some(
      (s) =>
        s.segmentId === row.segmentId &&
        (!s.applicationId || s.applicationId === row.applicationId) &&
        !["Read Only User", "Auditor", "Vendor Partner"].includes(
          s.role.name,
        ) &&
        grants(s.role.permissions),
    )
  );
}
/** Collect only authorized current release snapshots for compliance aggregation. */
export function complianceReleases(
  tx: Transaction,
  actor: Actor,
  filters: { segmentId?: string; applicationId?: string; releaseId?: string },
) {
  return tx.release.findMany({
    where: {
      AND: [
        scope(actor) as Prisma.ReleaseWhereInput,
        {
          ...(filters.segmentId ? { segmentId: filters.segmentId } : {}),
          ...(filters.applicationId
            ? { applicationId: filters.applicationId }
            : {}),
          ...(filters.releaseId ? { id: filters.releaseId } : {}),
        },
      ],
    },
    include: {
      gates: true,
      evaluations: {
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { results: true },
      },
    },
  });
}

/** Expand required procedure policy into authorized active application or release obligations. */
export async function cohorts(
  tx: Transaction,
  actor: Actor,
  p: Scope & { applicableReleaseTypes: string[] },
  q: { applicationId?: string; releaseId?: string },
) {
  if (p.applicationId && q.applicationId && p.applicationId !== q.applicationId)
    return [];
  if (p.releaseId && q.releaseId && p.releaseId !== q.releaseId) return [];
  const applications = await tx.application.findMany({
    where: {
      segmentId: p.segmentId,
      lifecycleStatus: "Active",
      ...(p.applicationId ? { id: p.applicationId } : {}),
      ...(q.applicationId ? { id: q.applicationId } : {}),
    },
  });
  const authorized = applications.filter((a) =>
    can(actor, "governance", "View", a.segmentId, a.id),
  );
  if (p.releaseId || p.applicableReleaseTypes.length || q.releaseId) {
    return tx.release
      .findMany({
        where: {
          segmentId: p.segmentId,
          applicationId: { in: authorized.map((a) => a.id) },
          ...(p.releaseId ? { id: p.releaseId } : {}),
          ...(q.releaseId ? { id: q.releaseId } : {}),
          ...(p.applicableReleaseTypes.length
            ? { releaseType: { in: p.applicableReleaseTypes } }
            : {}),
        },
      })
      .then((rows) =>
        rows.map((a) => ({
          segmentId: a.segmentId,
          applicationId: a.applicationId,
          releaseId: a.id,
        })),
      );
  }
  return authorized.map((a) => ({
    segmentId: a.segmentId,
    applicationId: a.id,
    releaseId: null,
  }));
}
/** Remeasure only governance gate authority; explicitly retain other inputs as snapshots. */
export async function liveGateChecks(
  tx: Transaction,
  row: Awaited<ReturnType<typeof complianceReleases>>[number],
  now: Date,
) {
  const reviews = await releaseReviews(tx, row);
  const count = new Set(
    reviews.approvals
      .filter((a) => !a.procedureId && validReview(a, "Approve", now))
      .map((a) => a.reviewerId),
  ).size;
  const evaluation = row.evaluations[0];
  const fresh = evaluation?.sourceVersion === row.version - 1;
  return row.gates
    .filter((g) => g.applicable)
    .map((g) => {
      const snapshot = fresh
        ? evaluation.results.find(
            (x) => x.gateId === g.id && x.gateVersion === g.version,
          )
        : undefined;
      const waiver = reviews.waivers.find(
        (w) =>
          w.gateId === g.id &&
          w.gateVersion === g.version &&
          validReview(w, "Waive", now),
      );
      const live = g.rule === "approvals";
      const value = live
        ? row.requiredApprovals
          ? (100 * Math.min(count, row.requiredApprovals)) /
            row.requiredApprovals
          : 100
        : (snapshot?.value ?? null);
      const status =
        waiver && g.waiverEligible
          ? "Waived"
          : live
            ? value! >= g.passThreshold
              ? "Pass"
              : value! >= g.warningThreshold
                ? "Warning"
                : "Fail"
            : snapshot?.status === "Waived"
              ? value === null
                ? "Fail"
                : value >= g.passThreshold
                  ? "Pass"
                  : value >= g.warningThreshold
                    ? "Warning"
                    : "Fail"
              : (snapshot?.status ?? "Unavailable");
      return {
        gateId: g.id,
        releaseId: row.id,
        applicationId: row.applicationId,
        segmentId: row.segmentId,
        status,
        value,
        source: live
          ? "Live current distinct reviewer authority and expiry"
          : "Persisted non-governance input snapshot; waiver authority checked live",
        observedAt: live ? now : (snapshot?.createdAt ?? null),
        evaluationId: evaluation?.id ?? null,
        waiverId: waiver?.id ?? null,
      };
    });
}

/** Return bounded safe responsible-party choices after current scope authorization.
 * Notes: This is not a user directory; no email, credentials or hidden grants are returned.
 */
export async function reviewerChoices(actor: Actor, raw: unknown) {
  const { z } = await import("zod");
  const query = z
    .object({
      segmentId: z.string().uuid(),
      applicationId: z.string().uuid().optional(),
      permission: z.enum(["View", "Approve", "Waive"]).default("Approve"),
      q: z.string().max(200).default(""),
      page: z.coerce.number().int().positive().default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
    .parse(raw);
  return transaction(async (tx) => {
    const current = await sessionActor(tx, actor);
    if (
      !can(
        current,
        "governance",
        "View",
        query.segmentId,
        query.applicationId,
      ) ||
      !can(
        current,
        "governance",
        "Create",
        query.segmentId,
        query.applicationId,
      )
    )
      throw new AppError(403, "FORBIDDEN", "Governance permission denied.");
    const segment = await tx.segment.findUnique({
      where: { id: query.segmentId },
    });
    const app = query.applicationId
      ? await tx.application.findUnique({ where: { id: query.applicationId } })
      : null;
    if (
      !segment ||
      (query.applicationId &&
        (!app ||
          app.segmentId !== query.segmentId ||
          app.lifecycleStatus !== "Active"))
    )
      throw new AppError(
        422,
        "INVALID_SCOPE",
        "Use an active matching application.",
      );
    const users = await tx.user.findMany({
      where: {
        status: "Active",
        name: { contains: query.q, mode: "insensitive" },
        ...(query.permission === "View" ? {} : { id: { not: current.userId } }),
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const eligible = [];
    for (const user of users) {
      const candidate = await currentActor(tx, user.id);
      if (
        can(
          candidate,
          "governance",
          "View",
          query.segmentId,
          query.applicationId,
        ) &&
        can(
          candidate,
          "governance",
          query.permission,
          query.segmentId,
          query.applicationId,
        )
      )
        eligible.push(user);
    }
    return {
      items: eligible.slice(
        (query.page - 1) * query.pageSize,
        query.page * query.pageSize,
      ),
      total: eligible.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }, actor);
}
