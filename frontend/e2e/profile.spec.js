/** Exercise real UI saves and assert backend persistence across logout/login and reload; written for lead execution. */
import { test, expect } from "./fixtures";
test("personal preferences, saved filters and bookmark survive a new session", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("reader@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.EQIP_E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("link", { name: "My Profile", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("E2E Personal Name");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Saved on the server." }),
  ).toBeVisible();
  await page.getByLabel("Default landing page").selectOption("/profile");
  await page.getByLabel("Dashboard view").selectOption("adoption");
  await page.getByLabel("Assistant verbosity").selectOption("detailed");
  await page
    .getByRole("button", { name: "Save preferences", exact: true })
    .click();
  await page.getByLabel("Global search").fill("claims");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(page).toHaveURL(/q=claims/);
  const name = "Personal view " + Date.now();
  await page.getByLabel("Saved view name").fill(name);
  await page
    .getByRole("button", { name: "Save active filters", exact: true })
    .click();
  await expect(page.getByLabel("Saved view name")).toHaveValue("");
  await page.getByLabel("Saved view name").fill(name + " bookmark");
  await page
    .getByRole("button", { name: "Bookmark active view", exact: true })
    .click();
  await expect(page.getByLabel("Saved view name")).toHaveValue("");
  const persisted = await page.evaluate(async () => ({
    profile: await fetch("/api/v1/profile").then((r) => r.json()),
    prefs: await fetch("/api/v1/preferences").then((r) => r.json()),
    bookmarks: await fetch("/api/v1/bookmarks").then((r) => r.json()),
  }));
  expect(persisted.profile.name).toBe("E2E Personal Name");
  expect(persisted.prefs.dashboard.view).toBe("adoption");
  expect(
    persisted.prefs.savedFilters.some(
      (v) => v.name === name && v.path.includes("q=claims"),
    ),
  ).toBe(true);
  expect(
    persisted.bookmarks.items.some((v) => v.name === name + " bookmark"),
  ).toBe(true);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Sign in to EQIP" }),
  ).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("reader@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.EQIP_E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/profile/);
  await page.reload();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "E2E Personal Name",
  );
  await expect(page.getByLabel("Dashboard view")).toHaveValue("adoption");
  await page
    .getByRole("link", { name: name + " bookmark", exact: true })
    .click();
  await expect(page).toHaveURL(/q=claims/);
  await page.goBack();
  await page.reload();
  await expect(page.getByLabel("Assistant verbosity")).toHaveValue("detailed");
});
