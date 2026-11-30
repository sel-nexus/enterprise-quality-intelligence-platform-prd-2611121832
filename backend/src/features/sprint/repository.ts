/** Persist sprint records and resolve authorized relational inputs. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { AppError } from "../../middleware/errors";
import { z } from "zod";
import * as s from "./schema";
export interface Filter {
  id?: string;
  application?: Prisma.ApplicationWhereInput;
  portfolio?: string;
  project?: string;
  squad?: string;
  sprint?: string;
  pi?: number;
  status?: string;
  ownerId?: string;
  OR?: {
    name?: { contains: string; mode: "insensitive" };
    code?: { contains: string; mode: "insensitive" };
  }[];
}
export const context = {
  application: { select: { id: true, name: true, segmentId: true } },
  owner: { select: { id: true, name: true } },
};
/** Commit mutations and audit atomically, translating duplicate and stale writes. */
export async function transaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  try {
    return await db.$transaction(work, { isolationLevel: "Serializable" });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ["P2002", "P2003", "P2025", "P2034"].includes(error.code)
    )
      throw new AppError(
        409,
        "CONFLICT",
        "Duplicate or concurrent change. Reload latest.",
      );
    throw error;
  }
}
/** Load scoped records through a fixed delegate allowlist. */
export async function rows(
  tx: Prisma.TransactionClient,
  kind: "requirements" | "stories" | "defects",
  where: Filter,
) {
  if (kind === "requirements")
    return tx.requirement.findMany({
      where,
      include: context,
      orderBy: [{ code: "asc" }, { id: "asc" }],
    });
  if (kind === "defects")
    return tx.defect.findMany({
      where,
      include: context,
      orderBy: [{ code: "asc" }, { id: "asc" }],
    });
  return tx.story.findMany({
    where,
    include: context,
    orderBy: [{ code: "asc" }, { id: "asc" }],
  });
}

/** Read a consistent persisted cohort without exposing the database singleton. */
export function readTransaction<T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return db.$transaction(work, { isolationLevel: "RepeatableRead" });
}
/** Resolve an application for reference policy. */
export function application(tx: Prisma.TransactionClient, id: string) {
  return tx.application.findUnique({ where: { id } });
}
/** Resolve an active assigned owner. */
export function assignedOwner(
  tx: Prisma.TransactionClient,
  id: string,
  app: { id: string; segmentId: string },
) {
  return tx.user.findFirst({
    where: {
      id,
      status: "Active",
      scopes: {
        some: {
          segmentId: app.segmentId,
          OR: [{ applicationId: null }, { applicationId: app.id }],
        },
      },
    },
  });
}
/** Resolve optional traceability references for same-context validation. */
export async function linkedReferences(
  tx: Prisma.TransactionClient,
  data: {
    applicationId: string;
    requirementId?: string | null;
    storyId?: string | null;
    testId?: string | null;
  },
) {
  return {
    requirement: data.requirementId
      ? await tx.requirement.findUnique({ where: { id: data.requirementId } })
      : null,
    story: data.storyId
      ? await tx.story.findUnique({ where: { id: data.storyId } })
      : null,
    test: data.testId
      ? await tx.testCase.findUnique({ where: { id: data.testId } })
      : null,
  };
}
/** Read stories and their non-retired tests for measured coverage. */
export function storyCohort(
  tx: Prisma.TransactionClient,
  where: Filter,
  jiraOnly = false,
) {
  return tx.story.findMany({
    where: { ...where, ...(jiraOnly ? { jiraKey: { not: null } } : {}) },
    include: { tests: { where: { status: { not: "Retired" } } } },
  });
}
/** Read defects for all-filter squad totals. */
export function defectCohort(tx: Prisma.TransactionClient, where: Filter) {
  return tx.defect.findMany({ where });
}

/** Persist a complete allowlisted record with an optimistic version predicate. */
export async function saveRecord(
  tx: Prisma.TransactionClient,
  kind: s.Kind,
  data:
    | z.infer<typeof s.requirementSchema>
    | z.infer<typeof s.storySchema>
    | z.infer<typeof s.defectSchema>,
  id?: string,
  version?: number,
) {
  let row;
  if (kind === "requirements") {
    const d = s.requirementSchema.parse(data);
    row = id
      ? await tx.requirement.update({
          where: { id, version: version! },
          data: { ...d, version: { increment: 1 } },
          include: context,
        })
      : await tx.requirement.create({ data: d, include: context });
  } else if (kind === "stories") {
    const d = s.storySchema.parse(data);
    row = id
      ? await tx.story.update({
          where: { id, version: version! },
          data: { ...d, version: { increment: 1 } },
          include: context,
        })
      : await tx.story.create({ data: d, include: context });
  } else {
    const d = s.defectSchema.parse(data);
    row = id
      ? await tx.defect.update({
          where: { id, version: version! },
          data: { ...d, version: { increment: 1 } },
          include: context,
        })
      : await tx.defect.create({ data: d, include: context });
  }
  return row;
}
