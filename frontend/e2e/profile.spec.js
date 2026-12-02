/** Exercise real UI saves and assert backend persistence across logout/login and reload; written for lead execution. */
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

test("personal preferences, saved filters and bookmark survive a new session", async ({
  page,
}) => {
  const password = process.env.E2E_PASSWORD ?? "EqipDemo!2026";
  const email = `profile-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}@eqip.example`;
  await page.goto("/login");
  await signIn(page, "admin@eqip.example", password);
  await page.getByRole("link", { name: "Administration", exact: true }).click();
  await page.getByRole("button", { name: "Create user", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Profile owned user");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("combobox", { name: "Primary role", exact: true }).selectOption({ label: "Read Only User" });
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("Active");
  await page.getByLabel("Access review date (UTC)").fill("2035-01-01T00:00");
  await page.getByLabel("Initial password").fill(password);
  await page.getByRole("button", { name: "Add assignment", exact: true }).click();
  await page.getByRole("combobox", { name: "Segment 1", exact: true }).selectOption({ label: "Insurance" });
  await page.getByRole("combobox", { name: "Assignment role 1", exact: true }).selectOption({ label: "Read Only User" });
  const creating = page.waitForResponse(r => r.url().endsWith("/users") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Save user", exact: true }).click();
  expect((await creating).status()).toBe(201);
  await expect(page.getByText("Change saved and audited.")).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await signIn(page, email, password);
  await page.getByRole("link", { name: "My Profile", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("E2E Personal Name");
  const savingProfile = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/profile" && r.request().method() === "PATCH");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  const profileResponse = await savingProfile;
  expect(profileResponse.status()).toBe(200);
  expect((await profileResponse.json()).name).toBe("E2E Personal Name");
  await expect(
    page.getByRole("status").filter({ hasText: "Saved on the server." }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "Default landing page", exact: true }).selectOption("/profile");
  await page.getByRole("combobox", { name: "Dashboard view", exact: true }).selectOption("adoption");
  await page.getByRole("combobox", { name: "Assistant verbosity", exact: true }).selectOption("detailed");
  const savingPreferences = page.waitForResponse(r => r.url().endsWith("/preferences") && r.request().method() === "PATCH");
  await page
    .getByRole("button", { name: "Save preferences", exact: true })
    .click();
  expect((await savingPreferences).status()).toBe(200);
  await expect(page.getByRole("status").filter({ hasText: "Saved on the server." })).toBeVisible();
  await page.getByRole("link", { name: "Application Master", exact: true }).click();
  await page.getByLabel("Global search").fill("claims");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(page).toHaveURL(/q=claims/);
  await page.getByText("Saved views & workspace options", { exact: true }).click();
  const name = "Personal view " + Date.now();
  await page.getByLabel("Saved view name").fill(name);
  const savingView = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/preferences" && r.request().method() === "PATCH");
  await page
    .getByRole("button", { name: "Save active filters", exact: true })
    .click();
  expect((await savingView).status()).toBe(200);
  await expect(page.getByLabel("Saved view name")).toHaveValue("");
  await page.getByLabel("Saved view name").fill(name + " bookmark");
  const bookmarking = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/bookmarks" && r.request().method() === "POST");
  await page
    .getByRole("button", { name: "Bookmark active view", exact: true })
    .click();
  await expect(page.getByLabel("Saved view name")).toHaveValue("");
  expect((await bookmarking).status()).toBe(201);
  const persisted = await page.evaluate(async () => ({
    profile: await fetch("/api/v1/profile").then((r) => r.json()),
    prefs: await fetch("/api/v1/preferences").then((r) => r.json()),
    bookmarks: await fetch("/api/v1/bookmarks").then((r) => r.json()),
  }));
  expect(persisted.profile.email).toBe(email);
  expect(persisted.prefs.defaultLandingPage).toBe("/profile");
  expect(persisted.prefs.ai.verbosity).toBe("detailed");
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
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/profile/);
  await page.reload();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "E2E Personal Name",
  );
  await expect(page.getByRole("combobox", { name: "Dashboard view", exact: true })).toHaveValue("adoption");
  await page
    .getByRole("link", { name: name + " bookmark", exact: true })
    .click();
  await expect(page).toHaveURL(/q=claims/);
  await page.getByRole("link", { name: "My Profile", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Assistant verbosity", exact: true })).toHaveValue("detailed");
});
