/** Own PostgreSQL directory queries and serialized administration transactions. */
import { Prisma } from "@prisma/client";
import { db } from "../../db/client";
import { userInclude } from "../identity/repository";
import { Actor } from "../../types/contracts";
import { AppError } from "../../middleware/errors";
import { can } from "../identity/service";
export type Tx = Prisma.TransactionClient;
export { db, userInclude };
/** Serialize policy changes and recheck the session after waiting for concurrent writers. */
export function transaction<T>(
  actor: Actor,
  work: (tx: Tx, current: Actor) => Promise<T>,
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(360036)`;
      const session = await tx.session.findUnique({
        where: { id: actor.sessionId },
        include: { user: { include: userInclude } },
      });
      if (
        !session ||
        session.userId !== actor.userId ||
        session.revokedAt ||
        session.expiresAt <= new Date() ||
        session.user.status !== "Active"
      )
        throw new AppError(401, "SESSION_REQUIRED", "Sign in to continue.");
      const u = session.user;
      const current: Actor = {
        ...actor,
        platformAdmin: u.role.name === "Platform Administrator",
        permissions:
          u.role.name === "Platform Administrator" ? u.role.permissions : [],
        scopes: u.scopes
          .filter(
            (s) => !s.application || s.application.segmentId === s.segmentId,
          )
          .map((s) => ({
            id: s.id,
            segmentId: s.segmentId,
            segmentName: s.segment.name,
            applicationId: s.applicationId,
            applicationName: s.application?.name ?? null,
            role: s.role.name,
            permissions: s.role.permissions.filter(
              (g) =>
                (!["Auditor", "Read Only User"].includes(s.role.name) ||
                  g.permission === "View") &&
                s.role.name !== "Vendor Partner",
            ),
          })),
      };
      return work(tx, current);
    },
    { timeout: 20000 },
  );
}
/** Explicitly project identity fields, never credential or session material. */
export function dto(u: Prisma.UserGetPayload<{ include: typeof userInclude }>) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    roleId: u.roleId,
    role: u.role.name,
    status: u.status,
    authenticationSource: u.authenticationSource,
    manager: u.manager,
    vendorIndicator: u.vendorIndicator,
    accessReviewDate: u.accessReviewDate,
    lastLogin: u.lastLogin,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    version: u.version,
    permissionLevel: u.role.permissions.map((g) => ({
      resource: g.resource,
      permission: g.permission,
    })),
    scopes: u.scopes.map((s) => ({
      id: s.id,
      segmentId: s.segmentId,
      segmentName: s.segment.name,
      applicationId: s.applicationId,
      applicationName: s.application?.name ?? null,
      roleId: s.roleId,
      role: s.role.name,
    })),
  };
}
/** Filter directory access before counting; scoped operators cannot inspect global administrators. */
export function directoryScope(a: Actor): Prisma.UserWhereInput {
  return a.platformAdmin
    ? {}
    : {
        role: { name: { not: "Platform Administrator" } },
        AND: [{ scopes: { some: {} } }],
        scopes: {
          every: {
            OR: a.scopes
              .filter((s) =>
                can(
                  a,
                  "admin",
                  "View",
                  s.segmentId,
                  s.applicationId ?? undefined,
                ),
              )
              .map((s) => ({
                segmentId: s.segmentId,
                ...(s.applicationId ? { applicationId: s.applicationId } : {}),
              })),
          },
        },
      };
}
/** Append safe change metadata and scoped categories atomically with business state. */
export async function event(
  tx: Tx,
  a: Actor,
  action: string,
  requestId: string,
  entityId: string,
  changedFields: string[],
  segmentId: string | null = null,
  applicationId: string | null = null,
  category = "Access",
) {
  await tx.auditEvent.create({
    data: {
      actorId: a.userId,
      action,
      requestId,
      entityId,
      category,
      segmentId,
      applicationId,
      changedFields: changedFields.filter((x) => x !== "password"),
    },
  });
}

/** Read an allowlisted operational switch; absent entries preserve required core behavior. */
export async function featureEnabled(
  tx: Tx,
  key: "repository-import" | "notification-delivery",
) {
  const row = await tx.adminSetting.findUnique({
    where: { kind_key: { kind: "feature-flags", key } },
  });
  return row?.enabled ?? true;
}
/** Read a canonical test or testing-type policy without hiding retained historical records. */
export async function valueEnabled(
  tx: Tx,
  kind: "test-types" | "reference-data",
  key: string,
) {
  const row = await tx.adminSetting.findUnique({
    where: { kind_key: { kind, key } },
  });
  return row?.enabled ?? true;
}
/** Resolve the global delivery policy inside the notification worker transaction. */
export function template(tx: Tx, trigger: string) {
  return tx.adminNotificationTemplate.findUnique({ where: { trigger } });
}

/** Enforce canonical enabled asset types and classifications in every test creation transaction. */
export async function assertTestPolicy(
  tx: Tx,
  data: { type: string; testingType?: string },
) {
  const { testTypes, referenceValues, policyKey } = await import("./schema");
  if (
    !testTypes.includes(data.type) ||
    (data.testingType &&
      !referenceValues.includes(
        data.testingType as (typeof referenceValues)[number],
      ))
  )
    throw new AppError(
      422,
      "INVALID_REFERENCE",
      "Use a canonical test type and classification.",
    );
  if (
    !(await valueEnabled(tx, "test-types", policyKey(data.type))) ||
    (data.testingType &&
      !(await valueEnabled(tx, "reference-data", policyKey(data.testingType))))
  )
    throw new AppError(
      422,
      "DISABLED_REFERENCE",
      "This test type or classification is disabled by administration.",
    );
}
