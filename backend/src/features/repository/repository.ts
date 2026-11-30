/** Isolate persisted repository state and atomic history/audit commits. */
import { Prisma, TestCase } from "@prisma/client";
import { db } from "../../db/client";
import { AppError } from "../../middleware/errors";
export { db };
export const context = {
  application: {
    select: {
      id: true,
      name: true,
      segmentId: true,
      segment: { select: { id: true, name: true } },
    },
  },
  owner: { select: { id: true, name: true } },
  results: {
    orderBy: { createdAt: "desc" },
    take: 1,
    include: { execution: true },
  },
} satisfies Prisma.TestCaseInclude;
export const suiteContext = {
  releases: { orderBy: { releaseId: "asc" as const } },
  application: context.application,
  owner: context.owner,
  executions: { orderBy: { createdAt: "desc" }, take: 25 },
  memberships: { include: { test: { include: context } } },
} satisfies Prisma.TestSuiteInclude;
export type TestRow = Prisma.TestCaseGetPayload<{ include: typeof context }>;
export type SuiteRow = Prisma.TestSuiteGetPayload<{
  include: typeof suiteContext;
}>;
/** Commit policy checks, history and audit together; translate uniqueness and concurrency failures. */
export async function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  try {
    return await db.$transaction(work, { isolationLevel: "Serializable" });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2034", "P2025"].includes(error.code)
    )
      throw new AppError(
        409,
        "CONFLICT",
        "Duplicate or concurrent change. Refresh and retry.",
      );
    throw error;
  }
}
/** Append an immutable complete version snapshot inside the caller's transaction. */
export async function history(
  tx: Prisma.TransactionClient,
  row: TestCase,
  actorId: string,
  action: string,
  reason: string,
) {
  await tx.testVersion.create({
    data: {
      testId: row.id,
      version: row.version,
      snapshot: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue,
      actorId,
      action,
      reason,
    },
  });
}

/** Resolve real releases for same-application test and suite links. */
export async function releaseLinks(
  tx: Prisma.TransactionClient,
  applicationId: string,
  ids: string[],
) {
  const rows = await tx.release.findMany({
    where: { id: { in: ids }, applicationId },
  });
  if (rows.length !== ids.length)
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Releases must belong to application",
    );
}
