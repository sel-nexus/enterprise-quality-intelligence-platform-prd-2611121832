/** Exercise real UI inventory persistence without browser or API mocks. */
import { test, expect } from "./fixtures";
test("create, edit, reload and filter persisted application context", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page.getByLabel("Password", { exact: true }).fill("EqipDemo!2026");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page
    .getByRole("link", { name: "Application Master", exact: true })
    .click();
  const code = `E2E-${Date.now()}`;
  await page
    .getByRole("button", { name: "Add application", exact: true })
    .click();
  await page.getByLabel("Application ID", { exact: true }).fill(code);
  await page
    .getByLabel("Application name", { exact: true })
    .fill("Synthetic browser inventory");
  await page.getByLabel("Quality score", { exact: true }).fill("65");
  const creating = page.waitForResponse(
    (r) => r.url().endsWith("/applications") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save application" }).click();
  const response = await creating;
  expect(response.status()).toBe(201);
  const created = await response.json();
  expect(created.code).toBe(code);
  await expect(
    page.getByText(`Saved ${created.name}.`, { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Edit application", exact: true })
    .click();
  await page
    .getByLabel("Application name", { exact: true })
    .fill("Revised browser inventory");
  const editing = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/applications/${created.id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save application" }).click();
  const edited = await (await editing).json();
  expect(edited.version).toBe(2);
  expect(edited.name).toBe("Revised browser inventory");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: edited.name, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close detail" }).click();
  await page
    .getByLabel("Search applications, owners or exact technology")
    .fill(code);
  const filtering = page.waitForResponse(
    (r) => r.url().includes("/applications?") && r.url().includes(code),
  );
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const filtered = await (await filtering).json();
  expect(filtered.total).toBe(1);
  expect(filtered.items[0].name).toBe(edited.name);
  await expect(
    page.getByRole("button", { name: edited.name, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Application Map", exact: true })
    .click();
  await expect(
    page.getByText("Dependency application IDs: None"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Inventory Insights", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Quality below 70", exact: true }),
  ).toBeVisible();
});
