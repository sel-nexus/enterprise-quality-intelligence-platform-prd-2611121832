/** Authenticate synthetic identities and manage hashed opaque session lifecycles. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { config } from "../../config";
import { AppError } from "../../middleware/errors";
import { audit } from "../../platform/audit";
import { Actor, SessionDto, Permission } from "../../types/contracts";
import {
  findUser,
  findSession,
  userInclude,
  transaction,
  recordDenial,
} from "./repository";
import { loginSchema, accessRequestSchema } from "./schema";
type IdentityUser = Prisma.UserGetPayload<{ include: typeof userInclude }>;
/** Hash session material so database disclosure does not disclose usable cookies. */
export function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
/** Derive a stable CSRF proof from opaque session material without storing plaintext. */
export function csrfToken(token: string): string {
  return hashToken(`csrf:${token}`);
}
/** Project only approved public identity attributes and valid scoped grants. */
function project(
  user: IdentityUser,
  token: string,
  expiresAt: Date,
): SessionDto {
  const permissions =
    user.role.name === "Platform Administrator"
      ? user.role.permissions.map(({ resource, permission }) => ({
          resource,
          permission,
        }))
      : [];
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role.name,
      status: user.status,
      lastLogin: user.lastLogin?.toISOString() ?? null,
      authenticationSource: user.authenticationSource,
      manager: user.manager,
      vendorIndicator: user.vendorIndicator,
      accessReviewDate: user.accessReviewDate?.toISOString() ?? null,
    },
    permissions,
    scopes: user.scopes
      .filter(
        (scope) =>
          !scope.application || scope.application.segmentId === scope.segmentId,
      )
      .map((scope) => ({
        id: scope.id,
        segmentId: scope.segmentId,
        segmentName: scope.segment.name,
        applicationId: scope.applicationId,
        applicationName: scope.application?.name ?? null,
        role: scope.role.name,
        permissions: scope.role.permissions
          .filter(
            (grant) =>
              (!["Read Only User", "Auditor"].includes(scope.role.name) ||
                ["View", "Export"].includes(grant.permission)) &&
              (scope.role.name !== "Vendor Partner" ||
                (scope.applicationId !== null &&
                  ["applications", "demand"].includes(grant.resource))),
          )
          .map(({ resource, permission }) => ({ resource, permission })),
      })),
    csrfToken: csrfToken(token),
    expiresAt: expiresAt.toISOString(),
  };
}
/** Issue a fresh session, rotate the presented session, and update last login atomically.
 * Raises: AppError: Credentials are invalid or account is not active.
 */
export async function login(
  input: unknown,
  previousToken: string | undefined,
  requestId: string,
) {
  const data = loginSchema.parse(input);
  const user = await findUser(data.email);
  const valid = await bcrypt.compare(
    data.password,
    user?.passwordHash ??
      "$2b$12$H0SFALWaIKOTmbi0ENhXo.BdcRjfzfPkDUJZMN8zRjq8zC.KLuT8a",
  );
  if (!user || !valid || user.status !== "Active") {
    await recordDenial(requestId);
    throw new AppError(
      401,
      "INVALID_CREDENTIALS",
      "Email or password is incorrect, or access is inactive.",
    );
  }
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_SECONDS * 1000);
  const updated = await transaction(async (tx) => {
    if (previousToken)
      await tx.session.updateMany({
        where: { tokenHash: hashToken(previousToken), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    await tx.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        csrfHash: hashToken(csrfToken(token)),
        expiresAt,
      },
    });
    const result = await tx.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
      include: userInclude,
    });
    await audit(tx, "LoginSucceeded", requestId, user.id);
    return result;
  });
  return { token, dto: project(updated, token, expiresAt) };
}
/** Fail closed on expired, revoked, missing, or inactive sessions. */
export async function resolveSession(
  token: string | undefined,
): Promise<{ actor: Actor; dto: SessionDto }> {
  const session =
    token && /^[A-Za-z0-9_-]{43}$/.test(token)
      ? await findSession(hashToken(token))
      : null;
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt.getTime() <= Date.now() ||
    session.user.status !== "Active" ||
    !token
  ) {
    throw new AppError(401, "SESSION_REQUIRED", "Sign in to continue.");
  }
  const dto = project(session.user, token, session.expiresAt);
  return {
    dto,
    actor: {
      userId: session.userId,
      sessionId: session.id,
      csrfHash: session.csrfHash,
      platformAdmin: session.user.role.name === "Platform Administrator",
      permissions: dto.permissions,
      scopes: dto.scopes,
    },
  };
}
/** Compare an authenticated mutation proof in constant time. */
export function checkCsrf(actor: Actor, proof: string | undefined): boolean {
  return (
    !!proof &&
    proof.length === 64 &&
    timingSafeEqual(Buffer.from(hashToken(proof)), Buffer.from(actor.csrfHash))
  );
}
/** Check resource and assignment grants, with explicit application-only vendor restrictions. */
export function can(
  actor: Actor,
  resource: string,
  permission: string,
  segmentId: string,
  applicationId?: string,
): boolean {
  const matches = (grants: Permission[]) =>
    grants.some(
      (grant) => grant.resource === resource && grant.permission === permission,
    );
  if (actor.platformAdmin && matches(actor.permissions)) return true;
  return actor.scopes.some(
    (scope) =>
      scope.segmentId === segmentId &&
      (scope.applicationId === null || scope.applicationId === applicationId) &&
      (scope.role !== "Vendor Partner" ||
        (!!applicationId && scope.applicationId === applicationId)) &&
      matches(scope.permissions),
  );
}
/** Revoke a session and retain its security history in one transaction. */
export async function logout(actor: Actor, requestId: string): Promise<void> {
  await transaction(async (tx) => {
    await tx.session.updateMany({
      where: { id: actor.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await audit(tx, "Logout", requestId, actor.userId);
  });
}
/** Persist pending intake without creating a user, assignment, or permission grant. */
export async function requestAccess(input: unknown, requestId: string) {
  const data = accessRequestSchema.parse(input);
  return transaction(async (tx) => {
    const role = await tx.role.findUnique({
      where: { name: data.requestedRole },
    });
    const segment = await tx.segment.findUnique({
      where: { id: data.segmentId },
    });
    if (!role)
      throw new AppError(422, "INVALID_ROLE", "Choose a recognized role.");
    if (!segment)
      throw new AppError(
        404,
        "SEGMENT_NOT_FOUND",
        "The requested segment does not exist.",
      );
    const result = await tx.accessRequest.create({
      data: {
        name: data.name,
        email: data.email,
        reason: data.reason,
        segmentId: segment.id,
        requestedRoleId: role.id,
      },
    });
    await audit(tx, "AccessRequested", requestId, null, result.id);
    return {
      id: result.id,
      name: result.name,
      email: result.email,
      requestedRole: role.name,
      segmentId: result.segmentId,
      reason: result.reason,
      status: result.status,
      createdAt: result.createdAt.toISOString(),
      updatedAt: result.updatedAt.toISOString(),
      version: result.version,
    };
  });
}
