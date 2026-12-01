/** Click a real scoped-access change, verify backend persistence and denied replay. */
import { test, expect } from "./fixtures";
test("administrator removes scoped access, audit persists and old session is denied", async ({
  page,
  browser,
  request,
}) => {
  const password = process.env.E2E_PASSWORD ?? "EqipDemo!2026";
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /Sign in/ }).click();
  await page.goto("/admin?tab=users");
  await page.getByRole("button", { name: "Create user", exact: true }).click();
  const email = `admin-e2e-${Date.now()}@eqip.example`;
  await page.getByLabel("Name", { exact: true }).fill("Scoped E2E User");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByLabel("Primary role")
    .selectOption({ label: "Read Only User" });
  await page.getByLabel("Status", { exact: true }).selectOption("Active");
  await page.getByLabel("Access review date (UTC)").fill("2035-01-01T00:00");
  await page.getByLabel("Initial password").fill(password);
  await page.getByRole("button", { name: "Add assignment" }).click();
  await page
    .getByLabel("Segment 1", { exact: true })
    .selectOption({ label: "Insurance" });
  await page
    .getByLabel("Assignment role 1")
    .selectOption({ label: "Read Only User" });
  await page.getByRole("button", { name: "Save user" }).click();
  await expect(page.getByText("Change saved and audited.")).toBeVisible();
  const context = await browser.newContext();
  const denied = await context.newPage();
  const secondaryErrors = [];
  denied.on("pageerror", (e) => secondaryErrors.push(e.message));
  denied.on("console", (m) => {
    if (m.type() === "error") secondaryErrors.push(m.text());
  });
  await denied.goto(new URL("/login", page.url()).href);
  await denied.getByLabel("Email").fill(email);
  await denied.getByLabel("Password", { exact: true }).fill(password);
  await denied.getByRole("button", { name: /Sign in/ }).click();
  await denied.goto(new URL("/applications", page.url()).href);
  await expect(
    denied.getByRole("heading", { name: /Application/ }).first(),
  ).toBeVisible();
  await page.getByLabel("Search records").fill(email);
  await page.getByRole("button", { name: "Edit Scoped E2E User" }).click();
  await page.getByRole("button", { name: "Remove assignment 1" }).click();
  await page.getByRole("button", { name: "Save user" }).click();
  await expect(page.getByText("Change saved and audited.")).toBeVisible();
  const cookies = await page.context().cookies();
  const cookie = cookies.map((x) => x.name + "=" + x.value).join("; ");
  const users = await request.get(
    new URL("/api/v1/users?q=" + encodeURIComponent(email), page.url()).href,
    { headers: { Cookie: cookie } },
  );
  expect(users.status()).toBe(200);
  const saved = (await users.json()).items[0];
  expect(saved.scopes).toEqual([]);
  const audit = await request.get(
    new URL("/api/v1/audit?category=Access", page.url()).href,
    { headers: { Cookie: cookie } },
  );
  expect(
    (await audit.json()).items.some(
      (x) => x.action === "UserChanged" && x.entityId === saved.id,
    ),
  ).toBe(true);
  const oldCookies = (await context.cookies())
    .map((x) => x.name + "=" + x.value)
    .join("; ");
  const blocked = await request.get(
    new URL("/api/v1/applications", page.url()).href,
    { headers: { Cookie: oldCookies } },
  );
  expect(blocked.status()).toBe(401);
  await page.goto("/admin?tab=audit");
  await expect(page.getByText("UserChanged").first()).toBeVisible();
  expect(secondaryErrors).toEqual([]);
  await context.close();
});
