/** Enforce scoped grant administration, safe access decisions and durable configuration. */
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { Actor } from "../../types/contracts";
import { AppError } from "../../middleware/errors";
import { can } from "../identity/service";
import * as s from "./schema";
import * as r from "./repository";
import * as applications from "../applications/service";
import * as releases from "../releases/service";
import * as governance from "../governance/service";
import * as integrations from "../integrations/service";
import * as scheduling from "../scheduling/service";
/** Fail closed unless the actor holds the requested current grant. */
export function authorize(
  a: Actor,
  p = "Administer",
  segmentId?: string,
  applicationId?: string,
) {
  if (
    segmentId
      ? !can(a, "admin", p, segmentId, applicationId)
      : !(
          a.platformAdmin &&
          a.permissions.some(
            (g) => g.resource === "admin" && g.permission === p,
          )
        )
  )
    throw new AppError(
      403,
      "FORBIDDEN",
      "This administration operation is not permitted.",
    );
}
/** Permit list operations only when at least one explicit scope grants visibility. */
function readable(a: Actor) {
  if (
    !(
      a.platformAdmin &&
      a.permissions.some(
        (g) => g.resource === "admin" && g.permission === "View",
      )
    ) &&
    !a.scopes.some((x) =>
      can(a, "admin", "View", x.segmentId, x.applicationId ?? undefined),
    )
  )
    throw new AppError(403, "FORBIDDEN", "Administration access is denied.");
}
/** Validate assignments, future review dates and delegated grant containment. */
async function validate(
  tx: r.Tx,
  a: Actor,
  data: Omit<s.UserInput, "authenticationSource"> & {
    authenticationSource: string;
  },
) {
  const role = await tx.role.findUnique({
    where: { id: data.roleId },
    include: { permissions: true },
  });
  if (!role)
    throw new AppError(422, "INVALID_ROLE", "Choose a recognized role.");
  if (data.accessReviewDate && new Date(data.accessReviewDate) <= new Date())
    throw new AppError(
      422,
      "INVALID_REVIEW",
      "Access review must be in the future.",
    );
  if (data.status === "Active" && !data.accessReviewDate)
    throw new AppError(
      422,
      "REVIEW_REQUIRED",
      "Active access requires a review date.",
    );
  if (
    !a.platformAdmin &&
    (role.name === "Platform Administrator" || data.scopes.length === 0)
  )
    throw new AppError(403, "ESCALATION_DENIED", "Cannot grant global access.");
  for (const x of data.scopes) {
    authorize(a, "Administer", x.segmentId, x.applicationId ?? undefined);
    const segment = await tx.segment.findUnique({ where: { id: x.segmentId } });
    const app = x.applicationId
      ? await tx.application.findUnique({ where: { id: x.applicationId } })
      : null;
    const assigned = await tx.role.findUnique({
      where: { id: x.roleId },
      include: { permissions: true },
    });
    if (
      !segment ||
      !assigned ||
      (x.applicationId && (!app || app.segmentId !== x.segmentId))
    )
      throw new AppError(
        422,
        "INVALID_ASSIGNMENT",
        "Assignment references must belong to the same segment.",
      );
    if (
      (assigned.name === "Platform Administrator" &&
        role.name !== "Platform Administrator") ||
      (assigned.name === "Vendor Partner" && !x.applicationId)
    )
      throw new AppError(
        422,
        "INVALID_ASSIGNMENT",
        "Global administrator is a primary role; vendors require application assignments.",
      );
    if (
      !a.platformAdmin &&
      assigned.permissions.some(
        (g) =>
          !can(
            a,
            g.resource,
            g.permission,
            x.segmentId,
            x.applicationId ?? undefined,
          ),
      )
    )
      throw new AppError(
        403,
        "ESCALATION_DENIED",
        "Cannot delegate a grant you do not hold.",
      );
  }
  if (
    !a.platformAdmin &&
    data.scopes.some((x) =>
      role.permissions.some(
        (g) =>
          !can(
            a,
            g.resource,
            g.permission,
            x.segmentId,
            x.applicationId ?? undefined,
          ),
      ),
    )
  )
    throw new AppError(
      403,
      "ESCALATION_DENIED",
      "Cannot delegate primary role grants you do not hold.",
    );
  if (a.platformAdmin) authorize(a);
  return role;
}
/** List scoped users with stable pagination and safe projections. */
export async function users(a: Actor, raw: unknown) {
  const f = s.filters.parse(raw);
  return r.transaction(a, async (tx, a) => {
    readable(a);
    if (f.segmentId && !can(a, "admin", "View", f.segmentId, f.applicationId))
      throw new AppError(403, "FORBIDDEN", "Scope is not permitted.");
    const where: Prisma.UserWhereInput = {
      AND: [
        r.directoryScope(a),
        ...(f.segmentId || f.applicationId
          ? [
              {
                scopes: {
                  some: {
                    ...(f.segmentId ? { segmentId: f.segmentId } : {}),
                    ...(f.applicationId
                      ? { applicationId: f.applicationId }
                      : {}),
                  },
                },
              },
            ]
          : []),
        ...(f.q
          ? [
              {
                OR: [
                  { name: { contains: f.q, mode: "insensitive" as const } },
                  { email: { contains: f.q, mode: "insensitive" as const } },
                ],
              },
            ]
          : []),
        ...(f.status
          ? [{ status: s.userFields.shape.status.parse(f.status) }]
          : []),
      ],
    };
    const items = await tx.user.findMany({
      where,
      include: r.userInclude,
      orderBy: [{ [f.sort]: f.direction }, { id: "asc" }],
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
    });
    return {
      items: items.map(r.dto),
      total: await tx.user.count({ where }),
      page: f.page,
      pageSize: f.pageSize,
    };
  });
}
/** Load a visible user's complete identity and assignments. */
export async function user(a: Actor, id: string) {
  s.uuid.parse(id);
  return r.transaction(a, async (tx, a) => {
    readable(a);
    const u = await tx.user.findFirst({
      where: { AND: [{ id }, r.directoryScope(a)] },
      include: r.userInclude,
    });
    if (!u) throw new AppError(404, "NOT_FOUND", "User not found.");
    return r.dto(u);
  });
}
/** Create an identity without returning its password. */
export async function createUser(a: Actor, raw: unknown, requestId: string) {
  const data = s.createUserSchema.parse(raw);
  const passwordHash = await bcrypt.hash(data.password, 12);
  return r.transaction(a, async (tx, a) => {
    await validate(tx, a, data);
    const { password, scopes, accessReviewDate, ...fields } = data;
    const u = await tx.user.create({
      data: {
        ...fields,
        passwordHash,
        accessReviewDate: accessReviewDate ? new Date(accessReviewDate) : null,
        scopes: { create: scopes },
      },
      include: r.userInclude,
    });
    await r.event(
      tx,
      a,
      "UserCreated",
      requestId,
      u.id,
      Object.keys(fields),
      scopes[0]?.segmentId ?? null,
      scopes[0]?.applicationId ?? null,
    );
    return r.dto(u);
  });
}
/** Protect the last active administrator, revoke changed access and commit its audit together. */
export async function patchUser(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const patch = s.patchUserSchema.parse(raw);
  const passwordHash = patch.password
    ? await bcrypt.hash(patch.password, 12)
    : undefined;
  return r.transaction(a, async (tx, a) => {
    const old = await tx.user.findUnique({
      where: { id },
      include: r.userInclude,
    });
    if (!old) throw new AppError(404, "NOT_FOUND", "User not found.");
    if (old.version !== patch.version)
      throw new AppError(
        409,
        "CONFLICT",
        "User changed. Reload before saving.",
      );
    if (!a.platformAdmin) {
      if (id === a.userId || old.role.name === "Platform Administrator")
        throw new AppError(
          403,
          "ESCALATION_DENIED",
          "Cannot alter your own or global access.",
        );
      for (const x of old.scopes)
        authorize(a, "Administer", x.segmentId, x.applicationId ?? undefined);
    }
    if (
      id === a.userId &&
      ((patch.roleId && patch.roleId !== old.roleId) ||
        (patch.scopes &&
          patch.scopes.some(
            (x) =>
              !old.scopes.some(
                (o) =>
                  o.roleId === x.roleId &&
                  o.segmentId === x.segmentId &&
                  o.applicationId === x.applicationId,
              ),
          )))
    )
      throw new AppError(
        403,
        "SELF_ESCALATION",
        "Cannot increase your own access.",
      );
    const merged = {
      ...r.dto(old),
      ...patch,
      scopes:
        patch.scopes ??
        old.scopes.map((x) => ({
          segmentId: x.segmentId,
          applicationId: x.applicationId,
          roleId: x.roleId,
        })),
      accessReviewDate:
        patch.accessReviewDate === undefined
          ? (old.accessReviewDate?.toISOString() ?? null)
          : patch.accessReviewDate,
    };
    const role = await validate(tx, a, merged);
    if (
      old.status === "Active" &&
      old.role.name === "Platform Administrator" &&
      (merged.status !== "Active" || role.name !== "Platform Administrator") &&
      (await tx.user.count({
        where: { status: "Active", role: { name: "Platform Administrator" } },
      })) <= 1
    )
      throw new AppError(
        409,
        "LAST_ADMIN",
        "Keep at least one active platform administrator.",
      );
    const { version, password, scopes, accessReviewDate, ...fields } = patch;
    await tx.user.update({
      where: { id },
      data: {
        ...fields,
        ...(passwordHash ? { passwordHash } : {}),
        ...(accessReviewDate !== undefined
          ? {
              accessReviewDate: accessReviewDate
                ? new Date(accessReviewDate)
                : null,
            }
          : {}),
        version: { increment: 1 },
      },
      include: r.userInclude,
    });
    if (scopes) {
      await tx.userScope.deleteMany({ where: { userId: id } });
      await tx.userScope.createMany({
        data: scopes.map((x) => ({ ...x, userId: id })),
      });
    }
    if (
      ["roleId", "status", "scopes", "password", "accessReviewDate"].some(
        (x) => x in patch,
      )
    )
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    await r.event(
      tx,
      a,
      "UserChanged",
      requestId,
      id,
      Object.keys(patch).filter((x) => x !== "version"),
      merged.scopes[0]?.segmentId ?? null,
      merged.scopes[0]?.applicationId ?? null,
    );
    return r.dto(
      await tx.user.findUniqueOrThrow({
        where: { id },
        include: r.userInclude,
      }),
    );
  });
}
/** Expose all roles and the complete permission class/resource catalog. */
export async function roles(a: Actor) {
  return r.transaction(a, async (tx, a) => {
    readable(a);
    return {
      items: await tx.role.findMany({
        include: { permissions: true },
        orderBy: { name: "asc" },
      }),
      mutationPolicy: {
        editable:
          a.platformAdmin &&
          a.permissions.some(
            (g) => g.resource === "admin" && g.permission === "Administer",
          ),
        heldPermissions: a.permissions.map(({ resource, permission }) => ({
          resource,
          permission,
        })),
        ownRoleIds: [
          (await tx.user.findUniqueOrThrow({ where: { id: a.userId } })).roleId,
          ...(await tx.userScope.findMany({ where: { userId: a.userId } })).map(
            (x) => x.roleId,
          ),
        ],
      },
      classes: s.classes,
      resources: s.resources,
    };
  });
}
/** Change only delegated grants; forbid self-escalation and revoke every affected session. */
export async function patchRole(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const data = s.roleSchema.parse(raw);
  return r.transaction(a, async (tx, a) => {
    authorize(a);
    const role = await tx.role.findUnique({
      where: { id },
      include: { permissions: true },
    });
    if (!role) throw new AppError(404, "NOT_FOUND", "Role not found.");
    if (role.version !== data.version)
      throw new AppError(409, "CONFLICT", "Role changed. Reload first.");
    if (
      ["Read Only User", "Auditor"].includes(role.name) &&
      data.permissions.some((g) => !["View", "Export"].includes(g.permission))
    )
      throw new AppError(422, "READ_ONLY", "Read-only roles cannot mutate.");
    const own = await tx.user.findUniqueOrThrow({
      where: { id: a.userId },
      include: { scopes: true },
    });
    if (
      (own.roleId === id || own.scopes.some((x) => x.roleId === id)) &&
      data.permissions.some(
        (g) =>
          !role.permissions.some(
            (o) => o.resource === g.resource && o.permission === g.permission,
          ),
      )
    )
      throw new AppError(
        403,
        "SELF_ESCALATION",
        "Cannot add permissions to your own role.",
      );
    if (
      data.permissions.some(
        (g) =>
          !a.permissions.some(
            (o) => o.resource === g.resource && o.permission === g.permission,
          ),
      )
    )
      throw new AppError(
        403,
        "ESCALATION_DENIED",
        "Cannot grant a permission you do not hold.",
      );
    if (
      role.name === "Platform Administrator" &&
      !["View", "Administer", "Configure"].every((permission) =>
        data.permissions.some(
          (g) => g.resource === "admin" && g.permission === permission,
        ),
      )
    )
      throw new AppError(
        409,
        "LAST_ADMIN",
        "Platform administrator must retain administration grants.",
      );
    await tx.rolePermission.deleteMany({ where: { roleId: id } });
    await tx.rolePermission.createMany({
      data: data.permissions.map((g) => ({ ...g, roleId: id })),
    });
    await tx.role.update({
      where: { id },
      data: { version: { increment: 1 } },
    });
    await tx.session.updateMany({
      where: {
        user: { OR: [{ roleId: id }, { scopes: { some: { roleId: id } } }] },
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    await r.event(tx, a, "RoleChanged", requestId, id, ["permissions"]);
    return tx.role.findUniqueOrThrow({
      where: { id },
      include: { permissions: true },
    });
  });
}
/** List pending and decided access requests only within review scope. */
export async function requests(a: Actor, raw: unknown) {
  const f = s.filters.parse(raw);
  return r.transaction(a, async (tx, a) => {
    readable(a);
    if (f.segmentId) authorize(a, "Administer", f.segmentId);
    if (f.applicationId)
      throw new AppError(
        422,
        "INVALID_FILTER",
        "Access requests are segment-wide; use segmentId.",
      );
    const where: Prisma.AccessRequestWhereInput = {
      ...(f.q
        ? {
            OR: [
              { name: { contains: f.q, mode: "insensitive" } },
              { email: { contains: f.q, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(a.platformAdmin
        ? {}
        : {
            segmentId: {
              in: a.scopes
                .filter((x) => can(a, "admin", "Administer", x.segmentId))
                .map((x) => x.segmentId),
            },
          }),
      ...(f.segmentId ? { segmentId: f.segmentId } : {}),
      ...(f.status
        ? {
            status: ["Pending", "Approved", "Rejected"].includes(f.status)
              ? (f.status as "Pending" | "Approved" | "Rejected")
              : (() => {
                  throw new AppError(
                    422,
                    "INVALID_STATUS",
                    "Use a request status.",
                  );
                })(),
          }
        : {}),
    };
    return {
      items: await tx.accessRequest.findMany({
        where,
        include: { role: { select: { name: true } } },
        skip: (f.page - 1) * f.pageSize,
        take: f.pageSize,
        orderBy: [{ [f.sort]: f.direction }, { id: "asc" }],
      }),
      total: await tx.accessRequest.count({ where }),
      page: f.page,
      pageSize: f.pageSize,
    };
  });
}
/** Approve or reject once, never self-approve; provisioning and audit roll back together. */
export async function decide(
  a: Actor,
  id: string,
  raw: unknown,
  requestId: string,
) {
  s.uuid.parse(id);
  const data = s.decisionSchema.parse(raw);
  const hash = data.password ? await bcrypt.hash(data.password, 12) : null;
  return r.transaction(a, async (tx, a) => {
    const row = await tx.accessRequest.findUnique({
      where: { id },
      include: { role: true },
    });
    if (!row) throw new AppError(404, "NOT_FOUND", "Access request not found.");
    authorize(a, "Administer", row.segmentId);
    const reviewer = await tx.user.findUniqueOrThrow({
      where: { id: a.userId },
    });
    if (reviewer.email === row.email || data.userId === a.userId)
      throw new AppError(
        403,
        "SELF_APPROVAL",
        "You cannot review your own access.",
      );
    if (row.status !== "Pending" || row.version !== data.version)
      throw new AppError(
        409,
        "CONFLICT",
        "Access request has already changed.",
      );
    if (data.decision === "Approved") {
      if (row.role.name === "Platform Administrator")
        throw new AppError(
          403,
          "ESCALATION_DENIED",
          "Global administrators require explicit user administration, not intake approval.",
        );
      const existing = await tx.user.findUnique({
        where: { email: row.email },
        include: r.userInclude,
      });
      if (existing && data.userId !== existing.id)
        throw new AppError(
          422,
          "USER_CONFIRMATION",
          "Confirm the matching existing user ID.",
        );
      if (!existing && !hash)
        throw new AppError(
          422,
          "PASSWORD_REQUIRED",
          "New users require an initial password.",
        );
      if (existing && existing.role.name === "Platform Administrator")
        throw new AppError(
          403,
          "ESCALATION_DENIED",
          "Cannot alter global administrator through intake.",
        );
      const review =
        data.accessReviewDate ??
        existing?.accessReviewDate?.toISOString() ??
        null;
      const scopes = [
        ...(existing?.scopes.map((x) => ({
          segmentId: x.segmentId,
          applicationId: x.applicationId,
          roleId: x.roleId,
        })) ?? []),
        {
          segmentId: row.segmentId,
          applicationId: null,
          roleId: row.requestedRoleId,
        },
      ];
      const fields = {
        name: existing?.name ?? row.name,
        email: row.email,
        roleId: existing?.roleId ?? row.requestedRoleId,
        status: "Active" as const,
        authenticationSource: existing?.authenticationSource ?? "Simulated SSO",
        manager: existing?.manager ?? null,
        vendorIndicator: existing?.vendorIndicator ?? false,
        accessReviewDate: review,
        scopes,
      };
      await validate(tx, a, fields);
      const user = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: {
              status: "Active",
              accessReviewDate: new Date(review!),
              version: { increment: 1 },
            },
          })
        : await tx.user.create({
            data: {
              name: fields.name,
              email: row.email,
              roleId: fields.roleId,
              status: "Active",
              passwordHash: hash!,
              accessReviewDate: new Date(review!),
            },
          });
      for (const x of scopes)
        if (
          !(await tx.userScope.findFirst({ where: { userId: user.id, ...x } }))
        )
          await tx.userScope.create({ data: { userId: user.id, ...x } });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    const result = await tx.accessRequest.update({
      where: { id },
      data: {
        status: data.decision,
        reviewerId: a.userId,
        decisionReason: data.reason,
        decidedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await r.event(
      tx,
      a,
      "AccessRequest" + data.decision,
      requestId,
      id,
      ["status", "reviewerId", "decidedAt"],
      row.segmentId,
    );
    return result;
  });
}
/** Read categorized persisted evidence without exposing out-of-scope metadata. */
export async function audit(a: Actor, raw: unknown) {
  const f = s.filters.parse(raw);
  return r.transaction(a, async (tx, a) => {
    readable(a);
    if (f.segmentId && !can(a, "admin", "View", f.segmentId, f.applicationId))
      throw new AppError(403, "FORBIDDEN", "Scope is not permitted.");
    const allowed = a.platformAdmin
      ? {}
      : {
          OR: a.scopes
            .filter((x) =>
              can(
                a,
                "admin",
                "View",
                x.segmentId,
                x.applicationId ?? undefined,
              ),
            )
            .map((x) => ({
              segmentId: x.segmentId,
              ...(x.applicationId ? { applicationId: x.applicationId } : {}),
            })),
        };
    const where: Prisma.AuditEventWhereInput = {
      AND: [
        allowed,
        ...(f.segmentId ? [{ segmentId: f.segmentId }] : []),
        ...(f.applicationId ? [{ applicationId: f.applicationId }] : []),
        ...(f.category ? [{ category: f.category }] : []),
        ...(f.q
          ? [{ action: { contains: f.q, mode: "insensitive" as const } }]
          : []),
      ],
    };
    return {
      items: await tx.auditEvent.findMany({
        where,
        orderBy: [{ createdAt: f.direction }, { id: "asc" }],
        skip: (f.page - 1) * f.pageSize,
        take: f.pageSize,
      }),
      total: await tx.auditEvent.count({ where }),
      page: f.page,
      pageSize: f.pageSize,
    };
  });
}
/** Measure database response and worker freshness; never fabricate healthy missing sources. */
export async function health(a: Actor) {
  return r.transaction(a, async (tx, a) => {
    authorize(a, "View");
    const start = performance.now();
    await tx.$queryRaw`SELECT 1`;
    const databaseLatencyMs =
      Math.round((performance.now() - start) * 100) / 100;
    const worker = await tx.workerHeartbeat.findFirst({
      where: { status: "Running" },
      orderBy: { seenAt: "desc" },
    });
    const age = worker ? Date.now() - worker.seenAt.getTime() : null;
    return {
      status: age !== null && age < 30000 ? "Ready" : "Degraded",
      database: { status: "Ready", latencyMs: databaseLatencyMs },
      worker: {
        status: age !== null && age < 30000 ? "Ready" : "Unavailable",
        lastSeenAt: worker?.seenAt ?? null,
        ageMs: age,
      },
      queuedJobs: await tx.job.count({ where: { status: "Queued" } }),
      failedJobs: await tx.job.count({ where: { status: "Failed" } }),
      checkedAt: new Date(),
    };
  });
}
/** Dispatch typed owned settings or delegated domain configuration with existing validation. */
export async function configuration(
  a: Actor,
  kind: string,
  raw: unknown,
  requestId?: string,
) {
  s.kinds.includes(kind as (typeof s.kinds)[number]) ||
    (() => {
      throw new AppError(404, "NOT_FOUND", "Unknown configuration category.");
    })();
  if (requestId) {
    if (
      [
        "segments",
        "applications",
        "quality-gates",
        "governance-rules",
        "scheduler",
        "integrations",
      ].includes(kind)
    ) {
      return r.transaction(a, async (_tx, current) => {
        authorize(current, "Configure");
        const edit =
          raw && typeof raw === "object" && "id" in raw
            ? s.delegatedPatch.parse(raw)
            : null;
        if (edit && kind !== "integrations") {
          const { id, ...body } = edit;
          switch (kind) {
            case "segments":
              return applications.patchSegment(current, id, body, requestId);
            case "applications":
              return applications.patchApplication(
                current,
                id,
                body,
                requestId,
              );
            case "quality-gates":
              return releases.gatePatch(current, id, body, requestId);
            case "governance-rules":
              return governance.patch(
                current,
                "procedures",
                id,
                body,
                requestId,
              );
            case "scheduler":
              return scheduling.patch(current, id, body, requestId);
          }
        }
        switch (kind) {
          case "segments":
            return applications.createSegment(current, raw, requestId);
          case "applications":
            return applications.createApplication(current, raw, requestId);
          case "quality-gates":
            return releases.gateCreate(current, raw, requestId);
          case "governance-rules":
            return governance.create(current, "procedures", raw, requestId);
          case "scheduler":
            return scheduling.create(current, raw, requestId);
          case "integrations": {
            const { id, ...body } = s.integrationCommand.parse(raw);
            return integrations.patch(current, id, body, requestId);
          }
        }
      });
    }
    if (kind === "notifications") {
      const data = s.notificationTemplate.parse(raw);
      return r.transaction(a, async (tx, current) => {
        authorize(current, "Configure");
        const old = await tx.adminNotificationTemplate.findUnique({
          where: { trigger: data.trigger },
        });
        if ((old?.version ?? 0) !== data.version)
          throw new AppError(
            409,
            "CONFLICT",
            "Template changed. Reload first.",
          );
        const { version, ...fields } = data;
        const row = old
          ? await tx.adminNotificationTemplate.update({
              where: { id: old.id },
              data: { ...fields, version: { increment: 1 } },
            })
          : await tx.adminNotificationTemplate.create({ data: fields });
        await r.event(
          tx,
          current,
          "NotificationTemplateChanged",
          requestId,
          row.id,
          ["enabled", "channels", "message"],
          null,
          null,
          "Configuration",
        );
        return row;
      });
    }
    const data = s.settingSchema.parse(raw);
    if (
      kind === "feature-flags" &&
      (!s.runtimeFlags.includes(data.key as (typeof s.runtimeFlags)[number]) ||
        data.value != null)
    )
      throw new AppError(
        422,
        "INVALID_SETTING",
        "Choose an operational flag; values are not executable.",
      );
    if (["test-types", "reference-data"].includes(kind)) {
      const values: readonly string[] =
        kind === "test-types" ? s.testTypes : s.referenceValues;
      if (
        !values.includes(data.value ?? "") ||
        data.key !== s.policyKey(data.value ?? "")
      )
        throw new AppError(
          422,
          "INVALID_SETTING",
          "Use a recognized value and its canonical policy key.",
        );
    }
    if (
      kind === "retention" &&
      (data.key !== "audit-history" || !data.retentionDays)
    )
      throw new AppError(
        422,
        "INVALID_SETTING",
        "Retention requires audit-history and 30–3650 days.",
      );
    if (kind === "test-types" && !s.testTypes.includes(data.value ?? ""))
      throw new AppError(422, "INVALID_SETTING", "Use a recognized test type.");
    if (kind !== "retention" && data.retentionDays)
      throw new AppError(
        422,
        "INVALID_SETTING",
        "Retention is only valid for audit policy.",
      );
    return r.transaction(a, async (tx, a) => {
      authorize(a, "Configure");
      const old = await tx.adminSetting.findUnique({
        where: { kind_key: { kind, key: data.key } },
      });
      if ((old?.version ?? 0) !== data.version)
        throw new AppError(
          409,
          "CONFLICT",
          "Configuration changed. Reload first.",
        );
      const { version, ...fields } = data;
      const row = old
        ? await tx.adminSetting.update({
            where: { id: old.id },
            data: { ...fields, version: { increment: 1 } },
          })
        : await tx.adminSetting.create({ data: { kind, ...fields } });
      await r.event(
        tx,
        a,
        "ConfigurationChanged",
        requestId,
        row.id,
        ["label", "enabled", "value", "retentionDays"],
        null,
        null,
        "Configuration",
      );
      return row;
    });
  }
  await r.transaction(a, async (_tx, current) => {
    authorize(current, "Configure");
  });
  switch (kind) {
    case "segments":
      return applications.listSegments(a, raw);
    case "applications":
      return applications.listApplications(a, raw);
    case "quality-gates":
      return releases.gates(a, raw);
    case "governance-rules":
      return governance.list(a, "procedures", raw);
    case "notifications":
      return r.transaction(a, async (tx, current) => {
        authorize(current, "Configure");
        const f = s.filters.parse(raw),
          where = {
            ...(f.q
              ? { trigger: { contains: f.q, mode: "insensitive" as const } }
              : {}),
          };
        return {
          items: await tx.adminNotificationTemplate.findMany({
            where,
            orderBy: { trigger: "asc" },
            skip: (f.page - 1) * f.pageSize,
            take: f.pageSize,
          }),
          total: await tx.adminNotificationTemplate.count({ where }),
          page: f.page,
          pageSize: f.pageSize,
        };
      });
    case "scheduler":
      return scheduling.list(a, raw);
    case "integrations":
      return integrations.list(a, raw);
    default: {
      const f = s.filters.parse(raw);
      return r.transaction(a, async (tx, a) => {
        authorize(a, "Configure");
        const where = {
          kind,
          ...(f.q
            ? { label: { contains: f.q, mode: "insensitive" as const } }
            : {}),
        };
        return {
          items: await tx.adminSetting.findMany({
            where,
            skip: (f.page - 1) * f.pageSize,
            take: f.pageSize,
            orderBy: { key: "asc" },
          }),
          total: await tx.adminSetting.count({ where }),
          page: f.page,
          pageSize: f.pageSize,
        };
      });
    }
  }
}

/** Resolve access review detail within current segment-wide review authority. */
export async function requestDetail(a: Actor, id: string) {
  s.uuid.parse(id);
  return r.transaction(a, async (tx, current) => {
    readable(current);
    const row = await tx.accessRequest.findUnique({
      where: { id },
      include: { role: { select: { name: true } } },
    });
    if (!row || !can(current, "admin", "Administer", row.segmentId))
      throw new AppError(404, "NOT_FOUND", "Access request not found.");
    return row;
  });
}

/** Resolve configuration by identity, never by the current inventory page or search. */
export async function configurationDetail(a: Actor, kind: string, id: string) {
  s.uuid.parse(id);
  if (!s.kinds.includes(kind as (typeof s.kinds)[number]))
    throw new AppError(404, "NOT_FOUND", "Unknown configuration category.");
  return r.transaction(a, async (tx, current) => {
    authorize(current, "Configure");
    let row;
    switch (kind) {
      case "segments":
        return applications.getSegment(current, id);
      case "applications":
        return applications.getApplication(current, id);
      case "governance-rules":
        return governance.detail(current, "procedures", id);
      case "integrations":
        return integrations.detail(current, id);
      case "quality-gates": {
        const gate = await tx.gateDefinition.findUnique({
          where: { id },
          include: { release: true },
        });
        if (
          gate &&
          can(
            current,
            "releases",
            "View",
            gate.release.segmentId,
            gate.release.applicationId,
          )
        ) {
          const { release, ...fields } = gate;
          row = fields;
        }
        break;
      }
      case "scheduler": {
        const schedule = await tx.schedule.findUnique({
          where: { id },
          include: { application: true },
        });
        if (
          schedule &&
          can(
            current,
            "scheduling",
            "View",
            schedule.application.segmentId,
            schedule.applicationId,
          )
        ) {
          const { application, ...fields } = schedule;
          row = fields;
        }
        break;
      }
      case "notifications":
        row = await tx.adminNotificationTemplate.findUnique({ where: { id } });
        break;
      default:
        row = await tx.adminSetting.findFirst({ where: { id, kind } });
    }
    if (!row) throw new AppError(404, "NOT_FOUND", "Configuration not found.");
    return row;
  });
}
