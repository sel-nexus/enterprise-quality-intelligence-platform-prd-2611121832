/** Reference policy only: intentionally never imports or executes prisma/seed.ts. */
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { validateBootstrapAdmin } from "../config";

export const productionRoles = [
  "Executive Leadership",
  "Segment Leader",
  "VP Quality Engineering",
  "AVP Quality Engineering",
  "Director Quality Engineering",
  "Quality Engineering Manager",
  "Quality Engineer",
  "Automation Engineer",
  "SDET",
  "Developer",
  "Product Owner",
  "Scrum Master",
  "Release Manager",
  "Program Manager",
  "Application Owner",
  "Environment Manager",
  "Test Data Engineer",
  "Performance Engineer",
  "Security Engineer",
  "Accessibility Engineer",
  "Production Support",
  "Vendor Partner",
  "Auditor",
  "Platform Administrator",
  "Read Only User",
];

/** Frozen role/permission catalog extracted from the development seed, without fixtures. */
export function productionGrants(name: string) {
  const result: { resource: string; permission: string }[] = [];
  const add = (resource: string, permissions: string[]) => {
    result.push(...permissions.map((permission) => ({ resource, permission })));
  };
  const permissions =
    name === "Platform Administrator"
      ? [
          "View",
          "Create",
          "Edit",
          "Delete",
          "Approve",
          "Waive",
          "Export",
          "Configure",
          "Execute",
          "Administer",
        ]
      : ["View"];
  add("identity", permissions);
  add(
    "admin",
    name === "Platform Administrator"
      ? ["View", "Administer", "Configure"]
      : name === "Auditor"
        ? ["View"]
        : [],
  );
  for (const resource of [
    "applications",
    "segments",
    "repository",
    "execution",
    "scheduling",
    "environments",
    "testdata",
    "data-requests",
    "releases",
    "production",
  ]) {
    const maintainers = [
      "Application Owner",
      "Product Owner",
      "Quality Engineering Manager",
      "Director Quality Engineering",
    ];
    const grants =
      resource === "production"
        ? [
            "Platform Administrator",
            "Production Support",
            "Quality Engineer",
            "Release Manager",
          ].includes(name)
          ? ["View", "Create", "Edit"]
          : ["View"]
        : resource === "releases"
          ? [
              "Platform Administrator",
              "Release Manager",
              "Quality Engineering Manager",
            ].includes(name)
            ? ["View", "Create", "Edit", "Configure", "Execute"]
            : ["View"]
          : resource === "testdata"
            ? ["Platform Administrator", "Test Data Engineer"].includes(name)
              ? ["View", "Create", "Edit", "Execute"]
              : ["View"]
            : resource === "data-requests"
              ? ["Platform Administrator", "Test Data Engineer"].includes(name)
                ? ["View", "Create", "Edit", "Execute"]
                : ["Quality Engineer", "SDET", "Automation Engineer"].includes(
                      name,
                    )
                  ? ["View", "Create", "Edit"]
                  : ["View"]
              : resource === "environments"
                ? ["Platform Administrator", "Environment Manager"].includes(
                    name,
                  )
                  ? ["View", "Create", "Edit", "Execute"]
                  : [
                        "Quality Engineer",
                        "Automation Engineer",
                        "SDET",
                      ].includes(name)
                    ? ["View", "Create", "Execute"]
                    : ["View"]
                : resource === "scheduling"
                  ? name === "Platform Administrator"
                    ? ["View", "Create", "Edit", "Delete", "Execute"]
                    : [
                          "Quality Engineer",
                          "Automation Engineer",
                          "SDET",
                          "Quality Engineering Manager",
                        ].includes(name)
                      ? ["View", "Create", "Edit", "Execute"]
                      : ["View"]
                  : resource === "execution"
                    ? name === "Platform Administrator" ||
                      [
                        "Quality Engineer",
                        "Automation Engineer",
                        "SDET",
                        "Quality Engineering Manager",
                      ].includes(name)
                      ? ["View", "Execute", "Edit"]
                      : ["View"]
                    : resource === "repository"
                      ? name === "Platform Administrator"
                        ? ["View", "Create", "Edit", "Approve"]
                        : [
                              "Quality Engineering Manager",
                              "Director Quality Engineering",
                              "Release Manager",
                            ].includes(name)
                          ? ["View", "Approve"]
                          : [
                                "Quality Engineer",
                                "Automation Engineer",
                                "SDET",
                              ].includes(name)
                            ? ["View", "Create", "Edit"]
                            : ["View"]
                      : name === "Platform Administrator"
                        ? ["View", "Create", "Edit", "Delete"]
                        : resource === "applications" &&
                            maintainers.includes(name)
                          ? ["View", "Create", "Edit"]
                          : ["View"];
    add(resource, grants);
  }
  const leader = [
    "Platform Administrator",
    "Release Manager",
    "Quality Engineering Manager",
  ].includes(name);
  const engineer = ["Quality Engineer", "SDET", "Automation Engineer"].includes(
    name,
  );
  const admin = name === "Platform Administrator";
  add(
    "governance",
    leader
      ? ["View", "Create", "Edit", "Approve", "Waive", "Configure"]
      : engineer
        ? ["View", "Create", "Edit"]
        : ["View"],
  );
  add("integrations", admin ? ["View", "Configure", "Execute"] : ["View"]);
  add("intelligence", admin ? ["View", "Configure"] : ["View"]);
  add(
    "agents",
    admin
      ? ["View", "Configure", "Execute", "Approve"]
      : [
            "Quality Engineering Manager",
            "Director Quality Engineering",
            "AVP Quality Engineering",
            "VP Quality Engineering",
          ].includes(name)
        ? ["View", "Execute", "Approve"]
        : engineer
          ? ["View", "Execute"]
          : ["View"],
  );
  add("graph", admin ? ["View", "Create", "Delete"] : ["View"]);
  add(
    "demand",
    leader
      ? ["View", "Create", "Edit", "Approve"]
      : ["Product Owner", "Program Manager", "Quality Engineer"].includes(name)
        ? ["View", "Create", "Edit"]
        : ["View"],
  );
  add("capacity", leader ? ["View", "Create", "Edit"] : ["View"]);
  add(
    "reporting",
    name === "Vendor Partner"
      ? []
      : [
            "Platform Administrator",
            "Executive Leadership",
            "Segment Leader",
            "Release Manager",
            "Quality Engineering Manager",
            "Director Quality Engineering",
          ].includes(name)
        ? ["View", "Export"]
        : ["View"],
  );
  return result;
}

const marker = (key: string) => ({ kind_key: { kind: "reference-data", key } });
type BootstrapInput = Parameters<typeof validateBootstrapAdmin>[0];
/** Startup-only opt-in. Serialize with administration writers and commit policy/user/audit together.
 * Existing roles are owned policy: never backfill their intentionally absent grants.
 * A persisted marker prevents role/grant resurrection, even after subsequent revocations.
 */
export async function initializeProduction(
  client: PrismaClient,
  input: BootstrapInput,
) {
  const credentials = validateBootstrapAdmin(input);
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(360036)`;
      // Also exclude non-cooperating user inserts until the zero-users decision commits.
      await tx.$executeRaw`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`;
      const requestId = randomUUID();
      const installed = await tx.adminSetting.findUnique({
        where: marker("production-policy-installed"),
      });
      if (!installed) {
        const adminInstalled = await tx.adminSetting.findUnique({
          where: marker("admin-policy-installed"),
        });
        const reportingInstalled = await tx.adminSetting.findUnique({
          where: marker("reporting-policy-installed"),
        });
        for (const name of productionRoles) {
          if (await tx.role.findUnique({ where: { name } })) continue;
          await tx.role.create({
            data: {
              name,
              permissions: {
                create: productionGrants(name).filter(
                  (grant) =>
                    !(grant.resource === "admin" && adminInstalled) &&
                    !(grant.resource === "reporting" && reportingInstalled),
                ),
              },
            },
          });
        }
        for (const key of [
          "production-policy-installed",
          "admin-policy-installed",
          "reporting-policy-installed",
        ])
          await tx.adminSetting.upsert({
            where: marker(key),
            update: {},
            create: {
              kind: "reference-data",
              key,
              label: "Production reference policy installed",
              enabled: true,
            },
          });
        await tx.auditEvent.create({
          data: {
            action: "ProductionPolicyInstalled",
            category: "Administration",
            requestId,
          },
        });
      }
      const bootstrapped = await tx.adminSetting.findUnique({
        where: marker("production-admin-initialized"),
      });
      if (bootstrapped || (await tx.user.count()) !== 0)
        return { administratorCreated: false };
      const role = await tx.role.findUniqueOrThrow({
        where: { name: "Platform Administrator" },
        include: { permissions: true },
      });
      if (
        !role.permissions.some(
          (grant) =>
            grant.resource === "admin" && grant.permission === "Administer",
        ) ||
        !role.permissions.some(
          (grant) => grant.resource === "admin" && grant.permission === "View",
        )
      )
        throw new Error(
          "Existing administrator policy does not permit onboarding; operator review required",
        );
      const user = await tx.user.create({
        data: {
          name: credentials.BOOTSTRAP_ADMIN_NAME,
          email: credentials.BOOTSTRAP_ADMIN_EMAIL,
          passwordHash: await bcrypt.hash(
            credentials.BOOTSTRAP_ADMIN_PASSWORD,
            12,
          ),
          roleId: role.id,
          status: "Active",
          authenticationSource: "Local",
          preference: { create: {} },
        },
      });
      await tx.adminSetting.create({
        data: {
          kind: "reference-data",
          key: "production-admin-initialized",
          label: "First administrator onboarded",
          enabled: true,
        },
      });
      await tx.auditEvent.create({
        data: {
          action: "ProductionAdministratorBootstrapped",
          category: "Administration",
          entityId: user.id,
          requestId,
        },
      });
      return { administratorCreated: true };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 30000,
      timeout: 30000,
    },
  );
}
