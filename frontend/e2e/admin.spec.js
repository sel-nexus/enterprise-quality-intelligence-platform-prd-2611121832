/** Click a real scoped-access change, verify backend persistence and denied replay. */
import { test, expect, collectBrowserErrors } from "./fixtures";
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

test("administrator removes scoped access, audit persists and old session is denied", async ({
  page,
  browser,
  request,
}) => {
  const password = process.env.E2E_PASSWORD ?? "EqipDemo!2026";
  await page.goto("/login");
  await signIn(page, "admin@eqip.example", password);
  await page.getByRole("link", { name: "Administration", exact: true }).click();
  await page.getByRole("button", { name: "Create user", exact: true }).click();
  const email = `admin-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}@eqip.example`;
  const userName = `Scoped E2E ${email}`;
  await page.getByLabel("Name", { exact: true }).fill(userName);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page
    .getByRole("combobox", { name: "Primary role", exact: true })
    .selectOption({ label: "Read Only User" });
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("Active");
  await page.getByLabel("Access review date (UTC)").fill("2035-01-01T00:00");
  await page.getByLabel("Initial password").fill(password);
  await page.getByRole("button", { name: "Add assignment" }).click();
  await page
    .getByRole("combobox", { name: "Segment 1", exact: true })
    .selectOption({ label: "Insurance" });
  await page
    .getByRole("combobox", { name: "Assignment role 1", exact: true })
    .selectOption({ label: "Read Only User" });
  const creating = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/users" && r.request().method() === "POST");
  await page.getByRole("button", { name: "Save user" }).click();
  const createdResponse = await creating;
  expect(createdResponse.status()).toBe(201);
  const createdUser = await createdResponse.json();
  await expect(page.getByText("Change saved and audited.")).toBeVisible();
  const context = await browser.newContext();
  const denied = await context.newPage();
  const secondaryErrors = [];
  const finishDeniedErrors = collectBrowserErrors(denied, secondaryErrors);
  await denied.goto(new URL("/login", page.url()).href);
  await signIn(denied, email, password);
  await denied.getByRole("link", { name: "Application Master", exact: true }).click();
  await expect(
    denied.getByRole("heading", { name: /Application/ }).first(),
  ).toBeVisible();
  const searching = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/users" && new URL(r.url()).searchParams.get("q") === email);
  await page.getByLabel("Search records").fill(email);
  const searched = await searching;
  expect(searched.status()).toBe(200);
  expect((await searched.json()).items.map(u => u.id)).toEqual([createdUser.id]);
  await page.getByRole("button", { name: `Edit ${userName}`, exact: true }).click();
  await page.getByRole("button", { name: "Remove assignment 1" }).click();
  const removing = page.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/users/${createdUser.id}` && r.request().method() === "PATCH");
  await page.getByRole("button", { name: "Save user" }).click();
  const removed = await removing;
  expect(removed.status()).toBe(200);
  expect((await removed.json()).scopes).toEqual([]);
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
  // Assert the still-open browser context is denied too, not only a copied cookie replay.
  const currentDenied = await context.request.get(new URL("/api/v1/applications", page.url()).href);
  expect(currentDenied.status()).toBe(401);
  expect((await currentDenied.json()).error.code).toBe("SESSION_REQUIRED");
  await page.getByRole("navigation", { name: "Administration sections" }).getByRole("link", { name: "audit", exact: true }).click();
  await expect(page.getByText("UserChanged").first()).toBeVisible();
  await finishDeniedErrors();
  expect(secondaryErrors).toEqual([]);
  await context.close();
});


/** Replace real role grants through the matrix, then restore the shared catalog in finally. */
test("clicked role grant replacement revokes old sessions and denies the fresh session", async ({ page, browser }) => {
  const password = process.env.E2E_PASSWORD ?? "EqipDemo!2026";
  await page.goto("/login");
  await signIn(page, "admin@eqip.example", password);
  await page.getByRole("link", { name: "Administration", exact: true }).click();
  const catalogResponse = await page.request.get("/api/v1/roles");
  expect(catalogResponse.status()).toBe(200);
  const role = (await catalogResponse.json()).items.find(r => r.name === "Read Only User");
  expect(role.permissions.some(g => g.resource === "graph" && g.permission === "View")).toBe(true);
  const originalGrants = role.permissions.map(({ resource, permission }) => ({ resource, permission }));
  const email = `role-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}@eqip.example`;
  await page.getByRole("button", { name: "Create user", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Role owned user");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("combobox", { name: "Primary role", exact: true }).selectOption(role.id);
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("Active");
  await page.getByLabel("Access review date (UTC)").fill("2035-01-01T00:00");
  await page.getByLabel("Initial password").fill(password);
  await page.getByRole("button", { name: "Add assignment", exact: true }).click();
  await page.getByRole("combobox", { name: "Segment 1", exact: true }).selectOption({ label: "Insurance" });
  await page.getByRole("combobox", { name: "Assignment role 1", exact: true }).selectOption(role.id);
  const creating = page.waitForResponse(r => r.url().endsWith("/users") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Save user", exact: true }).click();
  expect((await creating).status()).toBe(201);
  await expect(page.getByText("Change saved and audited.")).toBeVisible();
  const context = await browser.newContext();
  const member = await context.newPage();
  const errors = [];
  const finishMemberErrors = collectBrowserErrors(member, errors);
  let replacementAttempted = false;
  try {
    await member.goto(new URL("/login", page.url()).href);
    await signIn(member, email, password);
    await expect(member.getByRole("link", { name: "Enterprise Knowledge Graph", exact: true })).toBeVisible();
    expect((await context.request.get(new URL("/api/v1/graph?kind=Application&depth=0", page.url()).href)).status()).toBe(200);
    await page.getByRole("navigation", { name: "Administration sections" }).getByRole("link", { name: "roles", exact: true }).click();
    await page.getByRole("combobox", { name: "Role to inspect", exact: true }).selectOption(role.id);
    const checkbox = page.getByRole("checkbox", { name: "graph View", exact: true });
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toBeEnabled();
    await checkbox.click();
    await expect(checkbox).not.toBeChecked();
    const replacing = page.waitForResponse(r => r.url().endsWith(`/roles/${role.id}`) && r.request().method() === "PATCH");
    replacementAttempted = true;
    await page.getByRole("button", { name: "Save permissions", exact: true }).click();
    const replacement = await replacing;
    expect(replacement.status()).toBe(200);
    const expected = originalGrants.filter(g => !(g.resource === "graph" && g.permission === "View"));
    const savedResponse = await page.request.get(`/api/v1/roles/${role.id}`);
    expect(savedResponse.status()).toBe(200);
    const saved = await savedResponse.json();
    expect(saved.version).toBe(role.version + 1);
    expect(saved.permissions.map(({ resource, permission }) => ({ resource, permission }))).toEqual(expect.arrayContaining(expected));
    expect(saved.permissions).toHaveLength(expected.length);
    expect(saved.permissions.some(g => g.resource === "graph" && g.permission === "View")).toBe(false);
    const stale = await context.request.get(new URL("/api/v1/graph", page.url()).href);
    expect(stale.status()).toBe(401);
    expect((await stale.json()).error.code).toBe("SESSION_REQUIRED");
    // Sign out locally by expiring only this context's cookies; initial goto remains the only direct navigation.
    await context.clearCookies();
    await member.reload();
    await expect(member.getByRole("heading", { name: "Sign in to EQIP", exact: true })).toBeVisible();
    await signIn(member, email, password);
    await expect(member.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
    await expect(member.getByRole("link", { name: "Enterprise Knowledge Graph", exact: true })).toHaveCount(0);
    const denied = await context.request.get(new URL("/api/v1/graph", page.url()).href);
    expect(denied.status()).toBe(403);
    expect((await denied.json()).error.code).toBe("FORBIDDEN");
    const audit = await page.request.get("/api/v1/audit?category=Access&q=RoleChanged");
    expect(audit.status()).toBe(200);
    expect((await audit.json()).items.some(e => e.entityId === role.id && e.changedFields.includes("permissions"))).toBe(true);
  } finally {
    // A role is shared: restore even when a post-save assertion fails, using the latest optimistic version.
    try {
      if (replacementAttempted) {
        const currentResponse = await page.request.get(`/api/v1/roles/${role.id}`);
        expect(currentResponse.status()).toBe(200);
        const current = await currentResponse.json();
        const meResponse = await page.request.get("/api/v1/auth/me");
        expect(meResponse.status()).toBe(200);
        const me = await meResponse.json();
        const restored = await page.request.patch(`/api/v1/roles/${role.id}`, {
          headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": me.csrfToken },
          data: { version: current.version, permissions: originalGrants },
        });
        expect(restored.status()).toBe(200);
        const restoredGrants = (await restored.json()).permissions.map(({ resource, permission }) => ({ resource, permission }));
        expect(restoredGrants).toHaveLength(originalGrants.length);
        expect(restoredGrants).toEqual(expect.arrayContaining(originalGrants));
      }
    } finally {
      await finishMemberErrors();
      await context.close();
      expect(errors, "No secondary browser errors are allowed").toEqual([]);
    }
  }
});
