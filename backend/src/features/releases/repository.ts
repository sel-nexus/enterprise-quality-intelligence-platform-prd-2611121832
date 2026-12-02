import { releaseReviews } from "../governance/repository";
/** Own scoped release reads, measured inputs and atomic immutable snapshots. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import * as s from "./schema";
import { include as environmentInclude } from "../environments/repository";
import { recursiveFindings } from "../environments/service";
export type Transaction = Prisma.TransactionClient;
export const include = {
  application: { select: { id: true, name: true } },
  owner: { select: { id: true, name: true } },
  qeOwner: { select: { id: true, name: true } },
  suites: { include: { suite: true } },
  gates: {
    orderBy: { name: "asc" as const },
    include: { configHistory: { orderBy: { version: "desc" as const } } },
  },
  evaluations: {
    orderBy: [{ createdAt: "desc" as const }, { id: "asc" as const }],
    include: { results: { orderBy: { id: "asc" as const } } },
  },
} satisfies Prisma.ReleaseInclude;
export type Row = Prisma.ReleaseGetPayload<{ include: typeof include }>;
/** Restrict visibility before counts or projections. */
export function scope(actor: Actor): Prisma.ReleaseWhereInput {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "releases" && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((x) =>
      can(actor, "releases", "View", x.segmentId, x.applicationId ?? undefined),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { applicationId: x.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Commit audit and snapshots together; translate database conflicts. */
export async function transaction<T>(work: (tx: Transaction) => Promise<T>) {
  try {
    return await db.$transaction(work, {
      isolationLevel: "Serializable",
      timeout: 15000,
    });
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
/** Serialize with existing resource mapping writers. */
export async function lock(tx: Transaction) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
}
/** Resolve only visible releases. */
export function find(tx: Transaction, actor: Actor, id: string) {
  return tx.release.findFirst({
    where: { AND: [{ id }, scope(actor)] },
    include,
  });
}
/** Read bounded scoped inventory. */
export function list(actor: Actor, q: ReturnType<typeof s.filters.parse>) {
  return transaction(async (tx) => {
    const where = {
      AND: [
        scope(actor),
        {
          ...(q.applicationId ? { applicationId: q.applicationId } : {}),
          ...(q.segmentId ? { segmentId: q.segmentId } : {}),
          ...(q.releaseId ? { id: q.releaseId } : {}),
          ...(q.recommendation ? { recommendation: q.recommendation } : {}),
          ...(q.q
            ? { name: { contains: q.q, mode: "insensitive" as const } }
            : {}),
        },
      ],
    };
    return {
      items: await tx.release.findMany({
        where,
        include,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
      }),
      total: await tx.release.count({ where }),
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}
/** Resolve owner and application references without exposing credentials. */
export async function references(
  tx: Transaction,
  data: {
    applicationId: string;
    ownerId: string;
    qeOwnerId: string;
    suiteIds: string[];
  },
) {
  return {
    app: await tx.application.findUnique({ where: { id: data.applicationId } }),
    owners: await tx.user.findMany({
      where: { id: { in: [data.ownerId, data.qeOwnerId] }, status: "Active" },
      select: {
        id: true,
        role: { select: { name: true } },
        scopes: { select: { segmentId: true, applicationId: true } },
      },
    }),
    suites: await tx.testSuite.findMany({
      where: { id: { in: data.suiteIds } },
    }),
  };
}
/** Insert the complete release and explicit suite foreign keys. */
export function insert(
  tx: Transaction,
  input: ReturnType<typeof s.fields.parse>,
) {
  const { suiteIds, releaseDate, ...data } = input;
  return tx.release.create({
    data: {
      ...data,
      releaseDate: new Date(releaseDate),
      suites: { create: suiteIds.map((suiteId) => ({ suiteId })) },
    },
    include,
  });
}
/** Replace selected suites and advance configuration version. */
export async function save(
  tx: Transaction,
  id: string,
  version: number,
  input: ReturnType<typeof s.fields.parse>,
) {
  const { suiteIds, releaseDate, ...data } = input;
  await tx.releaseSuite.deleteMany({ where: { releaseId: id } });
  return tx.release.update({
    where: { id, version },
    data: {
      ...data,
      releaseDate: new Date(releaseDate),
      version: { increment: 1 },
      suites: { create: suiteIds.map((suiteId) => ({ suiteId })) },
    },
    include,
  });
}
/** Create or update fixed gate configuration. */
export function gateSave(
  tx: Transaction,
  data: ReturnType<typeof s.gateSchema.parse>,
  id?: string,
  version?: number,
) {
  return id
    ? tx.gateDefinition.update({
        where: { id, version },
        data: { ...data, version: { increment: 1 } },
      })
    : tx.gateDefinition.create({ data });
}
/** Resolve a gate's release for service authorization. */
export function gate(tx: Transaction, id: string) {
  return tx.gateDefinition.findUnique({ where: { id } });
}
/** Return only gates belonging to visible releases. */
export function gates(actor: Actor, q: ReturnType<typeof s.gateFilters.parse>) {
  return transaction(async (tx) => {
    const where: Prisma.GateDefinitionWhereInput = {
      release: {
        AND: [
          scope(actor),
          {
            ...(q.releaseId ? { id: q.releaseId } : {}),
            ...(q.applicationId ? { applicationId: q.applicationId } : {}),
            ...(q.segmentId ? { segmentId: q.segmentId } : {}),
          },
        ],
      },
      ...(q.q ? { name: { contains: q.q, mode: "insensitive" } } : {}),
      ...(q.name ? { name: q.name } : {}),
      ...(q.rule ? { rule: q.rule } : {}),
      ...(q.component ? { component: q.component } : {}),
      ...(q.mandatory !== undefined ? { mandatory: q.mandatory } : {}),
      ...(q.applicable !== undefined ? { applicable: q.applicable } : {}),
      ...(q.waiverEligible !== undefined
        ? { waiverEligible: q.waiverEligible }
        : {}),
    };
    return {
      items: await tx.gateDefinition.findMany({
        where,
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        orderBy: [{ [q.sort]: q.direction }, { id: "asc" }],
        include: { configHistory: { orderBy: { version: "desc" } } },
      }),
      total: await tx.gateDefinition.count({ where }),
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}
/** Collect real same-application inputs; executions are explicitly release-linked. */
export async function inputs(tx: Transaction, row: Row) {
  const suiteIds = row.suites.map((x) => x.suiteId);
  const environments = await tx.environment.findMany({
    where: { applications: { some: { applicationId: row.applicationId } } },
    include: environmentInclude,
  });
  const environmentFindings = await Promise.all(
    environments.map(async (env) => ({
      id: env.id,
      issues: await recursiveFindings(tx, env),
    })),
  );
  return {
    stories: await tx.story.findMany({
      where: { applicationId: row.applicationId },
    }),
    requirements: await tx.requirement.findMany({
      where: { applicationId: row.applicationId },
    }),
    reviews: await releaseReviews(tx, row),
    environmentFindings,
    app: await tx.application.findUniqueOrThrow({
      where: { id: row.applicationId },
    }),
    tests: await tx.testCase.findMany({
      where: {
        applicationId: row.applicationId,
        OR: [
          { linkedReleaseId: row.id },
          { memberships: { some: { suiteId: { in: suiteIds } } } },
        ],
      },
      include: { linkedStory: true, linkedRequirement: true },
    }),
    executions: await tx.execution.findMany({
      where: { releaseId: row.id, applicationId: row.applicationId },
      include: {
        results: { include: { evidence: true, test: true } },
        evidence: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    defects: await tx.defect.findMany({
      where: { applicationId: row.applicationId, status: { not: "Closed" } },
    }),
    environments,
    datasets: await tx.dataSet.findMany({
      where: {
        applicationId: row.applicationId,
        suites: { some: { suiteId: { in: suiteIds } } },
      },
      include: {
        suites: true,
        owner: {
          include: { role: true, scopes: { include: { application: true } } },
        },
        application: true,
      },
    }),
  };
}
/** Persist measured aggregate fields and immutable evaluation/results. */
export async function record(
  tx: Transaction,
  row: Row,
  actorId: string,
  summary: Prisma.ReleaseUpdateInput,
  snapshot: Prisma.InputJsonValue,
  results: Prisma.GateResultCreateWithoutEvaluationInput[],
) {
  await tx.release.update({
    where: { id: row.id, version: row.version },
    data: { ...summary, version: { increment: 1 } },
  });
  return tx.evaluation.create({
    data: {
      releaseId: row.id,
      actorId,
      sourceVersion: row.version,
      recommendation: String(summary.recommendation),
      snapshot,
      results: { create: results },
    },
    include: { results: { orderBy: { id: "asc" } } },
  });
}
