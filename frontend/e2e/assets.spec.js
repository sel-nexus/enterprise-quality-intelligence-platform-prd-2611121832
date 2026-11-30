/** Maintain connected assets through real clicks and assert backend persistence; parent executes. */
import { test, expect } from "./fixtures";
/** Wait for the exact asset mutation response without intercepting or mocking it. */
function response(page, method, kind, id = "") {
  return page.waitForResponse((r) => {
    const path = new URL(r.url()).pathname;
    return (
      path === `/api/v1/application-assets/${kind}${id ? `/${id}` : ""}` &&
      r.request().method() === method
    );
  });
}
/** Sign in as the seeded administrator and retain the real session identity. */
async function signIn(page) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page.getByLabel("Password").fill("EqipDemo!2026");
  const login = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/v1/auth/login" &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const result = await login;
  expect(result.status()).toBe(200);
  return result.json();
}
/** Create test-owned application context through the inventory editor. */
async function createApplication(page, suffix) {
  await page
    .getByRole("link", { name: "Application Master", exact: true })
    .click();
  await page.getByRole("button", { name: "Add application" }).click();
  const code = `ASSET-${suffix}-${Date.now()}`;
  await page.getByLabel("Application ID", { exact: true }).fill(code);
  await page.getByLabel("Application name", { exact: true }).fill(code);
  const pending = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/v1/applications" &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save application" }).click();
  const result = await pending;
  expect(result.status()).toBe(201);
  const app = await result.json();
  await expect(
    page.getByRole("heading", { name: code, exact: true }),
  ).toBeVisible();
  return app;
}
/** Submit an asset form and check the actual mutation response. */
async function save(page, method, kind, id = "") {
  const pending = response(page, method, kind, id);
  await page.getByRole("button", { name: "Save asset" }).click();
  const result = await pending;
  expect(result.status()).toBe(method === "POST" ? 201 : 200);
  await expect(
    page.getByRole("status").filter({ hasText: "Asset saved." }),
  ).toBeVisible();
  return result.json();
}
/** Read persisted state over the authenticated HTTP boundary without browser interception. */
async function persisted(page, kind, id) {
  const result = await page.request.get(
    `/api/v1/application-assets/${kind}/${id}`,
  );
  expect(result.status()).toBe(200);
  return result.json();
}
/** Reload a shareable selection and verify its independent detail response and rendering. */
async function reloadDetail(page, kind, asset, text) {
  const pending = response(page, "GET", kind, asset.id);
  await page.reload();
  const result = await pending;
  expect(result.status()).toBe(200);
  expect(await result.json()).toMatchObject(asset);
  await expect(
    page
      .getByRole("region", { name: "Asset detail" })
      .getByText(text, { exact: true }),
  ).toBeVisible();
}
/** Confirm deletion through clicks, then prove the detail no longer exists. */
async function deleteAsset(page, kind, id, status = 204) {
  await page.getByRole("button", { name: "Delete asset" }).click();
  const pending = response(page, "DELETE", kind, id);
  await page.getByRole("button", { name: "Confirm delete" }).click();
  const result = await pending;
  expect(result.status()).toBe(status);
  if (status === 204) {
    await expect(
      page.getByText("Asset deleted.", { exact: true }),
    ).toBeVisible();
    expect(
      (
        await page.request.get(`/api/v1/application-assets/${kind}/${id}`)
      ).status(),
    ).toBe(404);
  } else {
    expect((await result.json()).error.code).toBe("RELATED_RECORDS");
    await expect(page.getByRole("alert")).toContainText(
      "Remove application mappings and references",
    );
  }
}
/** Allow only transport diagnostics for the exact expected HTTP conflicts; retain all runtime errors. */
function accountForConflicts(browserErrors, maximum) {
  let allowed = 0;
  for (let i = browserErrors.length - 1; i >= 0; i--) {
    if (
      allowed < maximum &&
      /^Failed to load resource: the server responded with a status of 409 \(Conflict\)$/.test(
        browserErrors[i],
      )
    ) {
      browserErrors.splice(i, 1);
      allowed++;
    }
  }
}
test("create, edit, inspect, search and delete connected assets", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: /sign in/i }).click();
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page.getByLabel("Password").fill("EqipDemo!2026");
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.getByRole("link", { name: "Application Master" }).click();
  await page.getByRole("button", { name: "Add application" }).click();
  const code = `ASSET-E2E-${Date.now()}`;
  await page.getByLabel("Application ID", { exact: true }).fill(code);
  await page.getByLabel("Application name", { exact: true }).fill(code);
  const applicationResponse = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/applications") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save application" }).click();
  const appResult = await applicationResponse;
  expect(appResult.status()).toBe(201);
  const application = await appResult.json();
  await page
    .getByRole("navigation", { name: "Connected assets" })
    .getByRole("link", { name: "Technologies & Frameworks" })
    .click();
  const name = `Framework-${Date.now()}`;
  await page.getByRole("button", { name: "Create asset" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Technology version").fill("1.0");
  await page.getByLabel("Framework", { exact: true }).fill("React");
  const createdResponse = response(page, "POST", "technologies");
  await page.getByRole("button", { name: "Save asset" }).click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  const asset = await created.json();
  expect(asset.applicationIds).toEqual([application.id]);
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit asset" }).click();
  await page.getByLabel("Technology version").fill("2.0");
  const editedResponse = response(page, "PATCH", "technologies", asset.id);
  await page.getByRole("button", { name: "Save asset" }).click();
  const edited = await editedResponse;
  expect(edited.status()).toBe(200);
  expect(await edited.json()).toMatchObject({
    id: asset.id,
    releaseVersion: "2.0",
    version: 2,
  });
  await page.reload();
  await expect(page.getByText("2.0", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit asset" }).click();
  await page.getByLabel("Application mappings (comma-separated IDs)").fill("");
  const unlinkResponse = response(page, "PATCH", "technologies", asset.id);
  await page.getByRole("button", { name: "Save asset" }).click();
  expect((await unlinkResponse).status()).toBe(200);
  await page.getByLabel("Application", { exact: true }).selectOption("");
  await page.getByLabel("Search assets").fill(name);
  const searchResponse = response(page, "GET", "technologies");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const search = await searchResponse;
  expect(search.status()).toBe(200);
  expect((await search.json()).items.some((row) => row.id === asset.id)).toBe(
    true,
  );
  await page.getByRole("button", { name: "Delete asset" }).click();
  const deletedResponse = response(page, "DELETE", "technologies", asset.id);
  await page.getByRole("button", { name: "Confirm delete" }).click();
  expect((await deletedResponse).status()).toBe(204);
  await expect(page.getByText(/No assets match/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "test-results/assets-mobile.png",
    fullPage: true,
  });
});

test("API create, edit, deep detail reload and delete persist", async ({
  page,
}) => {
  const identity = await signIn(page);
  const app = await createApplication(page, "API");
  await page
    .getByRole("navigation", { name: "Connected assets" })
    .getByRole("link", { name: "APIs & Services" })
    .click();
  const name = `API-${Date.now()}`;
  await page.getByRole("button", { name: "Create asset" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Code", { exact: true }).fill(name);
  await page
    .getByLabel("Endpoint (simulation reference)")
    .fill("https://simulation.example/assets");
  await page.getByLabel("Owner user ID").fill(identity.user.id);
  const asset = await save(page, "POST", "apis");
  expect(asset).toMatchObject({
    applicationId: app.id,
    ownerId: identity.user.id,
    simulated: true,
    version: 1,
  });
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit asset" }).click();
  await page
    .getByLabel("Endpoint (simulation reference)")
    .fill("https://simulation.example/assets/v2");
  const edited = await save(page, "PATCH", "apis", asset.id);
  expect(edited).toMatchObject({
    id: asset.id,
    endpoint: "https://simulation.example/assets/v2",
    version: 2,
  });
  expect(await persisted(page, "apis", asset.id)).toMatchObject(edited);
  // Keep the selected detail while deliberately filtering it out of the list page.
  await page.getByLabel("Search assets").fill(`absent-${name}`);
  const filtered = response(page, "GET", "apis");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  expect((await (await filtered).json()).items).toEqual([]);
  await reloadDetail(page, "apis", edited, edited.endpoint);
  await expect(page.getByText(/No assets match/)).toBeVisible();
  await deleteAsset(page, "apis", asset.id);
});

test("contact edits persist and mapped deletion is restricted until unlinked", async ({
  page,
  browserErrors,
}) => {
  await signIn(page);
  const app = await createApplication(page, "CONTACT");
  await page
    .getByRole("navigation", { name: "Connected assets" })
    .getByRole("link", { name: "Ownership & Contacts" })
    .click();
  const name = `Contact-${Date.now()}`;
  await page.getByRole("button", { name: "Create asset" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Role", { exact: true }).fill("QE Support");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`${name.toLowerCase()}@eqip.example`);
  await page.getByLabel("Phone", { exact: true }).fill("+1 555 0100");
  const asset = await save(page, "POST", "contacts");
  expect(asset).toMatchObject({
    applicationIds: [app.id],
    userId: null,
    version: 1,
  });
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit asset" }).click();
  await page.getByLabel("Phone", { exact: true }).fill("+1 555 0199");
  const edited = await save(page, "PATCH", "contacts", asset.id);
  expect(edited).toMatchObject({
    id: asset.id,
    phone: "+1 555 0199",
    version: 2,
  });
  await reloadDetail(page, "contacts", edited, edited.phone);
  await deleteAsset(page, "contacts", asset.id, 409);
  expect(await persisted(page, "contacts", asset.id)).toMatchObject(edited);
  await page.getByRole("button", { name: "Reload assets" }).click();
  await page.getByRole("button", { name: "Edit asset" }).click();
  await page.getByLabel("Application mappings (comma-separated IDs)").fill("");
  const unlinked = await save(page, "PATCH", "contacts", asset.id);
  expect(unlinked).toMatchObject({ applicationIds: [], version: 3 });
  expect(await persisted(page, "contacts", asset.id)).toMatchObject(unlinked);
  await deleteAsset(page, "contacts", asset.id);
  accountForConflicts(browserErrors, 1);
});

test("dependency create, edit, reload, reject reverse cycle and delete preserve the graph", async ({
  page,
  browserErrors,
}) => {
  await signIn(page);
  const source = await createApplication(page, "SOURCE");
  const target = await createApplication(page, "TARGET");
  await page
    .getByRole("navigation", { name: "Connected assets" })
    .getByRole("link", { name: "Dependencies", exact: true })
    .click();
  await page.getByRole("button", { name: "Create asset" }).click();
  await page.getByLabel("Source application ID").fill(source.id);
  await page.getByLabel("Target application ID").fill(target.id);
  await page
    .getByLabel("Description", { exact: true })
    .fill("Synthetic data dependency");
  const asset = await save(page, "POST", "dependencies");
  expect(asset).toMatchObject({
    sourceApplicationId: source.id,
    targetApplicationId: target.id,
    version: 1,
  });
  await page
    .getByRole("link", { name: `${source.id} → ${target.id}`, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Dependency detail" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit asset" }).click();
  await page
    .getByLabel("Description", { exact: true })
    .fill("Revised synthetic dependency");
  const edited = await save(page, "PATCH", "dependencies", asset.id);
  expect(edited).toMatchObject({
    description: "Revised synthetic dependency",
    version: 2,
  });
  await reloadDetail(page, "dependencies", edited, edited.description);
  await page.getByRole("button", { name: "Create asset" }).click();
  await page.getByLabel("Source application ID").fill(target.id);
  await page.getByLabel("Target application ID").fill(source.id);
  await page
    .getByLabel("Description", { exact: true })
    .fill("Rejected reverse cycle");
  const rejected = response(page, "POST", "dependencies");
  await page.getByRole("button", { name: "Save asset" }).click();
  const result = await rejected;
  expect(result.status()).toBe(409);
  expect((await result.json()).error.code).toBe("DEPENDENCY_CYCLE");
  await expect(page.getByRole("alert")).toContainText(
    "Dependency would create a cycle",
  );
  await expect(page.getByLabel("Source application ID")).toHaveValue(target.id);
  expect(await persisted(page, "dependencies", asset.id)).toMatchObject(edited);
  const graph = await page.request.get(
    `/api/v1/application-assets/dependencies?applicationId=${source.id}`,
  );
  expect(graph.status()).toBe(200);
  const snapshot = await graph.json();
  expect(snapshot.total).toBe(1);
  expect(snapshot.items).toEqual([edited]);
  await page.getByRole("button", { name: "Reload assets" }).click();
  await deleteAsset(page, "dependencies", asset.id);
  const empty = await page.request.get(
    `/api/v1/application-assets/dependencies?applicationId=${source.id}`,
  );
  expect(empty.status()).toBe(200);
  expect((await empty.json()).items).toEqual([]);
  accountForConflicts(browserErrors, 1);
});
