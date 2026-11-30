/** Seed synthetic identity references idempotently without overwriting existing policy. */
import bcrypt from "bcryptjs";
import { db } from "../src/db/client";
import { config } from "../src/config";
export const roles = [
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
export const insuranceId = "10000000-0000-4000-8000-000000000001";
/** Populate missing references and two explicit synthetic accounts. */
export async function seed(): Promise<void> {
  if (config.NODE_ENV === "production")
    throw new Error("Synthetic seed is forbidden in production");
  const passwordHash = await bcrypt.hash(config.DEV_PASSWORD, 12);
  await db.$transaction(async (tx) => {
    for (const name of roles) {
      const role = await tx.role.upsert({
        where: { name },
        update: {},
        create: { name },
      });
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
      for (const permission of permissions)
        await tx.rolePermission.upsert({
          where: {
            roleId_resource_permission: {
              roleId: role.id,
              resource: "identity",
              permission,
            },
          },
          update: {},
          create: { roleId: role.id, resource: "identity", permission },
        });
      for (const resource of ["applications", "segments"]) {
        const maintainers = [
          "Application Owner",
          "Product Owner",
          "Quality Engineering Manager",
          "Director Quality Engineering",
        ];
        const grants =
          name === "Platform Administrator"
            ? ["View", "Create", "Edit", "Delete"]
            : resource === "applications" && maintainers.includes(name)
              ? ["View", "Create", "Edit"]
              : ["View"];
        for (const permission of grants)
          await tx.rolePermission.upsert({
            where: {
              roleId_resource_permission: {
                roleId: role.id,
                resource,
                permission,
              },
            },
            update: {},
            create: { roleId: role.id, resource, permission },
          });
      }
    }
    const segments = [
      "Insurance",
      "CenterWell",
      "Growth",
      "Corporate Functions",
      "Shared Tech",
    ];
    for (const [index, name] of segments.entries())
      await tx.segment.upsert({
        where: { name },
        update: {},
        create: { id: `10000000-0000-4000-8000-00000000000${index + 1}`, name },
      });
    for (const [email, name, roleName] of [
      ["admin@eqip.example", "Alex Morgan", "Platform Administrator"],
      ["reader@eqip.example", "Jordan Lee", "Read Only User"],
    ]) {
      const role = await tx.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await tx.user.upsert({
        where: { email },
        update: {},
        create: {
          name,
          email,
          passwordHash,
          roleId: role.id,
          status: "Active",
          manager: "Synthetic QE Leadership",
        },
      });
      if (
        !(await tx.userScope.findFirst({
          where: {
            userId: user.id,
            segmentId: insuranceId,
            applicationId: null,
          },
        }))
      )
        await tx.userScope.create({
          data: { userId: user.id, roleId: role.id, segmentId: insuranceId },
        });
    }
  });
}
if (require.main === module)
  seed()
    .catch(() => {
      console.error("Synthetic seed failed.");
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
