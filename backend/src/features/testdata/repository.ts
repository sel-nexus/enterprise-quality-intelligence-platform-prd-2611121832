/** Own all dataset queries and locked transactional metadata persistence. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { Actor } from "../../types/contracts";
import { can } from "../identity/service";
import { AppError } from "../../middleware/errors";
import * as s from "./schema";
export type Transaction = Prisma.TransactionClient;
export const include = {
  suites: true,
  operations: { orderBy: { createdAt: "desc" as const } },
  usageHistory: { orderBy: { createdAt: "desc" as const } },
} satisfies Prisma.DataSetInclude;
export type Row = Prisma.DataSetGetPayload<{ include: typeof include }>;
/** Compile scope before counting or reading. */
export function scope(actor: Actor) {
  if (
    actor.platformAdmin &&
    actor.permissions.some(
      (p) => p.resource === "testdata" && p.permission === "View",
    )
  )
    return {};
  const OR = actor.scopes
    .filter((x) =>
      can(actor, "testdata", "View", x.segmentId, x.applicationId ?? undefined),
    )
    .map((x) => ({
      segmentId: x.segmentId,
      ...(x.applicationId ? { applicationId: x.applicationId } : {}),
    }));
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Roll back history and domain writes together on any failure. */
export async function transaction<T>(work: (tx: Transaction) => Promise<T>) {
  try {
    return await db.$transaction(work);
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
/** Serialize mapping changes with shared application mutations. */
export async function graphLock(tx: Transaction) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(9009)`;
}
/** Lock a dataset before reading its version. */
export async function lock(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM datasets WHERE id=${id}::uuid FOR UPDATE`;
}
/** Resolve visible dataset metadata and history. */
export function find(tx: Transaction, actor: Actor, id: string) {
  return tx.dataSet.findFirst({
    where: { AND: [{ id }, scope(actor)] },
    include,
  });
}
/** Resolve scoped request history. */
export function request(tx: Transaction, actor: Actor, id: string) {
  return tx.dataRequest.findFirst({
    where: { AND: [{ id }, scope(actor)] },
    include: { suites: true, operations: { orderBy: { createdAt: "desc" } } },
  });
}
/** Lock a request workflow. */
export async function lockRequest(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM data_requests WHERE id=${id}::uuid FOR UPDATE`;
}
/** Resolve active application and mapped environment. */
export async function references(
  tx: Transaction,
  applicationId: string,
  environmentId: string,
) {
  return {
    app: await tx.application.findUnique({ where: { id: applicationId } }),
    env: await tx.applicationEnvironment.findUnique({
      where: { applicationId_environmentId: { applicationId, environmentId } },
      include: { environment: true },
    }),
  };
}
/** Resolve suites for exact application validation. */
export function suites(tx: Transaction, ids: string[]) {
  return tx.testSuite.findMany({ where: { id: { in: ids } } });
}
/** Resolve current owner assignments. */
export function owner(tx: Transaction, id: string) {
  return tx.user.findUnique({
    where: { id },
    include: {
      role: { include: { permissions: true } },
      scopes: {
        include: {
          role: { include: { permissions: true } },
          application: true,
        },
      },
    },
  });
}
/** Create metadata and real suite links. */
export function insert(
  tx: Transaction,
  data: ReturnType<typeof s.fields.parse>,
) {
  const { suiteIds, expirationDate, ...rest } = data;
  return tx.dataSet.create({
    data: {
      ...rest,
      expirationDate: new Date(expirationDate),
      suites: { create: suiteIds.map((suiteId) => ({ suiteId })) },
    },
    include,
  });
}
/** Replace catalog metadata without accepting status or raw data. */
export async function save(
  tx: Transaction,
  id: string,
  version: number,
  data: ReturnType<typeof s.fields.parse>,
) {
  const { suiteIds, expirationDate, ...rest } = data;
  await tx.dataSetSuite.deleteMany({ where: { datasetId: id } });
  return tx.dataSet.update({
    where: { id, version },
    data: {
      ...rest,
      expirationDate: new Date(expirationDate),
      version: { increment: 1 },
      suites: { create: suiteIds.map((suiteId) => ({ suiteId })) },
    },
    include,
  });
}
/** Advance an operation outcome under optimistic concurrency. */
export function update(
  tx: Transaction,
  id: string,
  version: number,
  data: Prisma.DataSetUpdateInput,
) {
  return tx.dataSet.update({
    where: { id, version },
    data: { ...data, version: { increment: 1 } },
    include,
  });
}
/** Append immutable operation metadata, never payloads. */
export function operation(
  tx: Transaction,
  data: Prisma.DataOperationUncheckedCreateInput,
) {
  return tx.dataOperation.create({ data });
}
/** Persist intake independently of dataset creation. */
export function insertRequest(
  tx: Transaction,
  data: ReturnType<typeof s.requestSchema.parse>,
  requesterId: string,
) {
  return tx.dataRequest.create({
    data: {
      ...data,
      requesterId,
      expirationDate: new Date(data.expirationDate),
    },
    include: { suites: true, operations: { orderBy: { createdAt: "desc" } } },
  });
}
/** Advance a locked request workflow. */
export function updateRequest(
  tx: Transaction,
  id: string,
  version: number,
  status: string,
  datasetId?: string,
) {
  return tx.dataRequest.update({
    where: { id, version },
    data: { status, datasetId, version: { increment: 1 } },
    include: { suites: true, operations: { orderBy: { createdAt: "desc" } } },
  });
}
/** Read a consistent scoped inventory. */
export function list(
  actor: Actor,
  q: ReturnType<typeof s.filters.parse>,
  requests = false,
) {
  return transaction(async (tx) => {
    const where = {
      AND: [
        scope(actor),
        {
          ...(q.q
            ? { name: { contains: q.q, mode: "insensitive" as const } }
            : {}),
          ...(q.applicationId ? { applicationId: q.applicationId } : {}),
          ...(q.segmentId ? { segmentId: q.segmentId } : {}),
          ...(q.environmentId ? { environmentId: q.environmentId } : {}),
          ...(q.sensitivity ? { sensitivity: q.sensitivity } : {}),
          ...(q.ownerId
            ? requests
              ? { requesterId: q.ownerId }
              : { ownerId: q.ownerId }
            : {}),
          ...(q.status
            ? requests
              ? { status: q.status }
              : { provisioningStatus: q.status }
            : {}),
        },
      ],
    };
    const paging = {
      where,
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      orderBy: { [q.sort]: q.direction },
    };
    return {
      items: requests
        ? await tx.dataRequest.findMany({
            ...paging,
            include: {
              suites: true,
              operations: { orderBy: { createdAt: "desc" } },
            },
          })
        : await tx.dataSet.findMany({ ...paging, include }),
      total: requests
        ? await tx.dataRequest.count({ where })
        : await tx.dataSet.count({ where }),
      page: q.page,
      pageSize: q.pageSize,
    };
  });
}
/** Read actual mapped datasets for current readiness. */
export function readinessInputs(tx: Transaction, environmentId: string) {
  return tx.dataSet.findMany({
    where: { environmentId },
    include: {
      suites: true,
      owner: {
        include: { role: true, scopes: { include: { application: true } } },
      },
      application: true,
    },
  });
}
/** Record one successful consumption per execution and dataset. */
export function usage(
  tx: Transaction,
  datasetId: string,
  executionId: string,
  actorId: string,
  datasetVersion: number,
) {
  return tx.usageHistory.upsert({
    where: { datasetId_executionId: { datasetId, executionId } },
    update: {},
    create: { datasetId, executionId, actorId, datasetVersion },
  });
}

/** Read suites whose requirements apply to an environment application mapping. */
export function environmentSuites(tx: Transaction, environmentId: string) {
  return tx.testSuite.findMany({
    where: {
      application: { environmentMappings: { some: { environmentId } } },
    },
  });
}
