/** Exercise real UI inventory persistence without browser or API mocks. */
import { test, expect } from "./fixtures";
/** Read login and preferences responses before using the authenticated workspace. */
async function signIn(page, email, password) {
  const login = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/login" && r.request().method() === "POST");
  const preferences = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/preferences" && r.request().method() === "GET");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const identity = await login;
  expect(identity.status()).toBe(200);
  const user = await identity.json();
  const settingsResponse = await preferences;
  expect(settingsResponse.status()).toBe(200);
  const settings = await settingsResponse.json();
  await expect(page).toHaveURL(new URL(settings.defaultLandingPage, page.url()).href);
  return user;
}

test("create, edit, reload and filter persisted application context", async ({
  page,
}) => {
  await page.goto("/login");
  await signIn(page, "admin@eqip.example", process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page
    .getByRole("link", { name: "Application Master", exact: true })
    .click();
  const code = `E2E-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await page
    .getByRole("button", { name: "Add application", exact: true })
    .click();
  await page.getByLabel("Application ID", { exact: true }).fill(code);
  await page
    .getByLabel("Application name", { exact: true })
    .fill(`Synthetic browser inventory ${code}`);
  await page.getByRole("region", { name: "Add application", exact: true }).getByRole("combobox", { name: "Segment", exact: true }).selectOption({ label: "Insurance" });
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
    .fill(`Revised browser inventory ${code}`);
  const editing = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/applications/${created.id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save application" }).click();
  const editResponse = await editing;
  expect(editResponse.status()).toBe(200);
  const edited = await editResponse.json();
  expect(edited.version).toBe(2);
  expect(edited.name).toBe(`Revised browser inventory ${code}`);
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
