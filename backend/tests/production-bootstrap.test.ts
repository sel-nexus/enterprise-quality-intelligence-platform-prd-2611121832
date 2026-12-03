/** Production bootstrap checks use only the existing setup's disposable Vitest schema. */
import { beforeEach, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { db } from "../src/db/client";
import {
  config,
  parseRuntimeConfig,
  validateBootstrapAdmin,
} from "../src/config";
import {
  initializeProduction,
  productionGrants,
  productionRoles,
} from "../src/db/production-seed";
import { login, resolveSession, can } from "../src/features/identity/service";

const credentials = {
  BOOTSTRAP_ADMIN_EMAIL: "bootstrap-test@example.invalid",
  BOOTSTRAP_ADMIN_NAME: "Bootstrap Test Operator",
  BOOTSTRAP_ADMIN_PASSWORD: randomBytes(24).toString("base64url"),
};
beforeEach(async () => {
  // Setup creates and drops this invocation's schema; never touch public/platform data.
  const [row] = await db.$queryRaw<
    { schema: string }[]
  >`SELECT current_schema() AS schema`;
  if (
    config.NODE_ENV !== "test" ||
    !/^vitest_[a-f0-9]{12}_[a-f0-9]{32}$/.test(row.schema)
  )
    throw new Error("Refusing to clear a non-isolated schema");
  const tables = await db.$queryRaw<
    { tablename: string }[]
  >`SELECT tablename FROM pg_tables WHERE schemaname = ${row.schema} AND tablename <> '_prisma_migrations'`;
  const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  await db.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `${quote(row.schema)}.${quote(t.tablename)}`).join(",")} CASCADE`,
  );
});
it("atomically creates only the supplied administrator, global grants, and auditable reference policy", async () => {
  expect(await initializeProduction(db, credentials)).toEqual({
    administratorCreated: true,
  });
  const users = await db.user.findMany({ include: { scopes: true } });
  expect(users).toHaveLength(1);
  expect(users[0]).toMatchObject({
    email: credentials.BOOTSTRAP_ADMIN_EMAIL,
    name: credentials.BOOTSTRAP_ADMIN_NAME,
    status: "Active",
    authenticationSource: "Local",
    scopes: [],
  });
  expect(
    await bcrypt.compare(
      credentials.BOOTSTRAP_ADMIN_PASSWORD,
      users[0].passwordHash,
    ),
  ).toBe(true);
  for (const name of productionRoles) {
    const role = await db.role.findUniqueOrThrow({
      where: { name },
      include: { permissions: true },
    });
    expect(
      role.permissions
        .map(({ resource, permission }) => ({ resource, permission }))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ).toEqual(
      productionGrants(name).sort((a, b) =>
        JSON.stringify(a).localeCompare(JSON.stringify(b)),
      ),
    );
  }
  for (const model of [
    db.segment,
    db.application,
    db.contact,
    db.integration,
    db.agent,
    db.demand,
    db.capacitySnapshot,
    db.metricDefinition,
  ])
    expect(await (model.count as () => Promise<number>)()).toBe(0);
  const audits = await db.auditEvent.findMany();
  expect(audits.map((a) => a.action).sort()).toEqual([
    "ProductionAdministratorBootstrapped",
    "ProductionPolicyInstalled",
  ]);
  expect(JSON.stringify(audits)).not.toContain(
    credentials.BOOTSTRAP_ADMIN_PASSWORD,
  );
  const session = await login(
    {
      email: credentials.BOOTSTRAP_ADMIN_EMAIL,
      password: credentials.BOOTSTRAP_ADMIN_PASSWORD,
    },
    undefined,
    "bootstrap-test-login",
  );
  const { actor } = await resolveSession(session.token);
  expect(actor.platformAdmin).toBe(true);
  expect(can(actor, "admin", "Administer", "unassigned-segment")).toBe(true);
});
it("replay never resets passwords, profile, revoked grants or deleted policy roles", async () => {
  await initializeProduction(db, credentials);
  const user = await db.user.findFirstOrThrow();
  const hash = await bcrypt.hash(randomBytes(24).toString("base64url"), 12);
  await db.user.update({
    where: { id: user.id },
    data: { passwordHash: hash, name: "Operator edited", status: "Disabled" },
  });
  await db.rolePermission.deleteMany({
    where: { resource: "identity", permission: "Delete" },
  });
  const developer = await db.role.findUniqueOrThrow({
    where: { name: "Developer" },
  });
  await db.rolePermission.deleteMany({ where: { roleId: developer.id } });
  await db.role.delete({ where: { id: developer.id } });
  const roles = await db.role.findMany({
    include: { permissions: true },
    orderBy: { id: "asc" },
  });
  const before = await db.user.findMany();
  const auditCount = await db.auditEvent.count();
  expect(
    await initializeProduction(db, {
      ...credentials,
      BOOTSTRAP_ADMIN_EMAIL: "another@example.invalid",
      BOOTSTRAP_ADMIN_PASSWORD: randomBytes(24).toString("base64url"),
    }),
  ).toEqual({ administratorCreated: false });
  expect(await db.user.findMany()).toEqual(before);
  expect(
    await db.role.findMany({
      include: { permissions: true },
      orderBy: { id: "asc" },
    }),
  ).toEqual(roles);
  expect(await db.auditEvent.count()).toBe(auditCount);
});
it("serializes concurrent first bootstrap into exactly one administrator and audit", async () => {
  const results = await Promise.all([
    initializeProduction(db, credentials),
    initializeProduction(db, {
      ...credentials,
      BOOTSTRAP_ADMIN_EMAIL: "second@example.invalid",
    }),
  ]);
  expect(results.filter((r) => r.administratorCreated)).toHaveLength(1);
  expect(await db.user.count()).toBe(1);
  expect(
    await db.auditEvent.count({
      where: { action: "ProductionAdministratorBootstrapped" },
    }),
  ).toBe(1);
});
it("preserves preexisting role policy and creates no administrator when any user exists", async () => {
  const role = await db.role.create({
    data: {
      name: "Read Only User",
      permissions: { create: { resource: "custom", permission: "View" } },
    },
    include: { permissions: true },
  });
  const user = await db.user.create({
    data: {
      name: "Existing Operator",
      email: "existing@example.invalid",
      roleId: role.id,
      passwordHash: "existing-private-hash",
      status: "Pending",
    },
  });
  expect(await initializeProduction(db, credentials)).toEqual({
    administratorCreated: false,
  });
  expect(await db.user.findMany()).toEqual([user]);
  expect(
    await db.role.findUnique({
      where: { id: role.id },
      include: { permissions: true },
    }),
  ).toEqual(role);
});
it("fails safely and rolls back policy installation if existing administrator grants are revoked", async () => {
  await db.role.create({ data: { name: "Platform Administrator" } });
  await expect(initializeProduction(db, credentials)).rejects.toThrow(
    "operator review required",
  );
  expect(await db.user.count()).toBe(0);
  expect(await db.role.count()).toBe(1);
  expect(await db.adminSetting.count()).toBe(0);
  expect(await db.auditEvent.count()).toBe(0);
});
it("validates private intake without writes or secret-bearing error text", async () => {
  for (const bad of [
    {},
    { ...credentials, BOOTSTRAP_ADMIN_EMAIL: "invalid" },
    { ...credentials, BOOTSTRAP_ADMIN_NAME: " " },
    { ...credentials, BOOTSTRAP_ADMIN_PASSWORD: "short" },
    { ...credentials, BOOTSTRAP_ADMIN_PASSWORD: "é".repeat(37) },
  ])
    await expect(initializeProduction(db, bad)).rejects.toThrow(
      "Valid private bootstrap administrator credentials are required",
    );
  expect(await db.role.count()).toBe(0);
  expect(await db.user.count()).toBe(0);
  expect(
    validateBootstrapAdmin({
      ...credentials,
      BOOTSTRAP_ADMIN_EMAIL: " UPPER@EXAMPLE.INVALID ",
    }).BOOTSTRAP_ADMIN_EMAIL,
  ).toBe("upper@example.invalid");
});
it("production defaults disable initialization and work without test/development-only variables", () => {
  const input = {
    DATABASE_URL:
      "postgresql://placeholder:placeholder@localhost:5432/postgres",
    DB_NAME: "bootstrap_config",
    NODE_ENV: "production",
    COOKIE_SECURE: "true",
    PORT: "3001",
    SESSION_TTL_SECONDS: "3600",
    AUTH_RATE_LIMIT: "30",
    CORS_ORIGINS: " , ",
  };
  expect(() => parseRuntimeConfig({...input, CORS_ORIGINS: "http://release.example"})).toThrow("must use HTTPS");
  expect(parseRuntimeConfig({...input, CORS_ORIGINS: "https://release.example"}).origins).toEqual(["https://release.example"]);
  const parsed = parseRuntimeConfig(input);
  expect(parsed).toMatchObject({
    initializeProduction: false,
    seedOnStartup: false,
    DEV_PASSWORD: "",
    TEST_DB_NAME: "",
    origins: [],
    secureCookie: true,
  });
  expect(() =>
    parseRuntimeConfig({ ...input, COOKIE_SECURE: "false" }),
  ).toThrow("secure cookies");
  expect(() =>
    parseRuntimeConfig({ ...input, SEED_ON_STARTUP: "true" }),
  ).toThrow("disabled synthetic seeding");
  expect(() =>
    parseRuntimeConfig({ ...input, INITIALIZE_PRODUCTION: "true" }),
  ).toThrow("private bootstrap");
  expect(
    parseRuntimeConfig({
      ...input,
      INITIALIZE_PRODUCTION: "true",
      ...credentials,
    }).initializeProduction,
  ).toBe(true);
  expect(() => parseRuntimeConfig({ ...input, NODE_ENV: "test" })).toThrow(
    "Test database is required",
  );
  expect(() =>
    parseRuntimeConfig({
      ...input,
      INITIALIZE_PRODUCTION: "true",
      NODE_ENV: "development",
      ...credentials,
    }),
  ).toThrow("production mode");
  expect(
    parseRuntimeConfig({
      ...input,
      CORS_ORIGINS: " , https://example.invalid/path, ",
    }).origins,
  ).toEqual(["https://example.invalid"]);
});

it("persisted onboarding marker prevents recreation even if all users are later removed", async () => {
  await initializeProduction(db, credentials);
  await db.userPreference.deleteMany();
  await db.user.deleteMany();
  expect(await initializeProduction(db, credentials)).toEqual({
    administratorCreated: false,
  });
  expect(await db.user.count()).toBe(0);
  expect(
    await db.auditEvent.count({
      where: { action: "ProductionAdministratorBootstrapped" },
    }),
  ).toBe(1);
});

it("discards stale test-only bindings in production but preserves non-production isolation", () => {
  const input = {DATABASE_URL:"postgresql://placeholder:placeholder@localhost:5432/postgres", DB_NAME:"isolated_runtime", TEST_DB_NAME:"isolated_runtime", NODE_ENV:"production", COOKIE_SECURE:"true", PORT:"3001", SESSION_TTL_SECONDS:"3600", AUTH_RATE_LIMIT:"30", SEED_ON_STARTUP:"false"};
  expect(parseRuntimeConfig(input).TEST_DB_NAME).toBe("");
  expect(parseRuntimeConfig({...input, TEST_DB_NAME:"not a valid test database"}).TEST_DB_NAME).toBe("");
  for (const NODE_ENV of ["development", "test"]) {
    expect(() => parseRuntimeConfig({...input,NODE_ENV})).toThrow("Test database must be isolated");
    expect(() => parseRuntimeConfig({...input,NODE_ENV,TEST_DB_NAME:"invalid name"})).toThrow("Invalid test database name");
  }
});
