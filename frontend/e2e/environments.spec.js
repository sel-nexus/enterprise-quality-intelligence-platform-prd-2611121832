/** Deliver a real clicked resource journey with backend rereads; not executed by this worker. */
import { test as base, expect, collectBrowserErrors } from "./fixtures";
const test = base.extend({
  browserErrors: [async ({ page }, use) => {
    const errors = [];
    errors.expectedConflicts = [];
    const finish = collectBrowserErrors(page, errors);
    try { await use(errors); } finally { await finish(); }
    for (const diagnostic of errors.expectedConflicts) {
      const index = errors.indexOf(diagnostic);
      expect(index, "The precisely asserted conflict diagnostic must be collected").toBeGreaterThanOrEqual(0);
      errors.splice(index, 1);
    }
    delete errors.expectedConflicts;
    expect(errors, "No unexpected browser errors are allowed").toEqual([]);
  }, { auto: true }],
});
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

/** Allow one diagnostic only from this asserted endpoint/method conflict, never unrelated HTTP/runtime errors. */
function expectedConflict(page, browserErrors, path, method) {
  const diagnostics = [];
  const started = Date.now();
  const capture = message => {
    if (message.type() === "error" &&
        message.text() === "Failed to load resource: the server responded with a status of 409 (Conflict)" &&
        message.args().length === 0 && message.location().lineNumber === 0 && message.location().columnNumber === 0 &&
        message.location().url === new URL(path, page.url()).href && Date.now() - started <= 1000) {
      diagnostics.push(message.text());
    }
  };
  page.on("console", capture);
  return async (result, code) => {
    try {
      expect(new URL(result.url()).pathname).toBe(path);
      expect(result.request().method()).toBe(method);
      expect(result.status()).toBe(409);
      expect((await result.json()).error.code).toBe(code);
      expect(diagnostics.length).toBeLessThanOrEqual(1);
      browserErrors.expectedConflicts.push(...diagnostics);
    } finally { page.off("console", capture); }
  };
}
test("creates, edits, validates, reserves, resolves overlap and cancels with persisted assertions", async ({ page, browserErrors }) => {
  await page.goto("/login");
  await signIn(page, "admin@eqip.example", process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  const session = await (await page.request.get("/api/v1/auth/me")).json();
  await page.getByRole("link", { name: "Application Master", exact: true }).click();
  await page.getByRole("button", { name: "Add application", exact: true }).click();
  const appCode = `ENV-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const editor = page.getByRole("region", { name: "Add application", exact: true });
  await editor.getByLabel("Application ID", { exact: true }).fill(appCode);
  await editor.getByLabel("Application name", { exact: true }).fill(appCode);
  await editor.getByRole("combobox", { name: "Segment", exact: true }).selectOption({ label: "Insurance" });
  const applicationCreated = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/applications" && r.request().method() === "POST");
  await editor.getByRole("button", { name: "Save application", exact: true }).click();
  const applicationResponse = await applicationCreated;
  expect(applicationResponse.status()).toBe(201);
  const app = await applicationResponse.json();
  expect(app.lifecycleStatus).toBe("Active");
  await expect(page.getByRole("heading", { name: appCode, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Environments", exact: true }).click();
  await page.getByRole("button", { name: "New environment" }).click();
  const name = `Environment E2E ${Date.now()}`;
  await page.getByLabel("Environment code", { exact: true }).fill(name);
  await page.getByLabel("Environment name", { exact: true }).fill(name);
  await page.getByLabel("Segment UUID", { exact: true }).fill(app.segmentId);
  await page.getByLabel("Owner UUID", { exact: true }).fill(session.user.id);
  await page.getByLabel("Application UUIDs (comma-separated)").fill(app.id);
  await page.getByLabel("Capacity", { exact: true }).fill("5");
  await page
    .getByLabel("Last refresh (ISO UTC)")
    .fill(new Date(Date.now() - 1000).toISOString());
  await page
    .getByRole("combobox", { name: "healthStatus", exact: true })
    .selectOption("Healthy");
  await page
    .getByRole("combobox", { name: "dataRefreshStatus", exact: true })
    .selectOption("Current");
  const creating = page.waitForResponse(
    (r) => r.url().endsWith("/environments") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save environment" }).click();
  const createdResponse = await creating;
  expect(createdResponse.status()).toBe(201);
  const created = await createdResponse.json();
  await expect(
    page.getByRole("heading", { name: `${name} detail` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit environment" }).click();
  await page
    .getByLabel("Environment name", { exact: true })
    .fill(name + " updated");
  const editing = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/environments/${created.id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save environment" }).click();
  expect((await editing).status()).toBe(200);
  const validating = page.waitForResponse((r) =>
    r.url().endsWith(`/environments/${created.id}/validate`),
  );
  await page.getByRole("button", { name: "Validate readiness" }).click();
  const notReadyResponse = await validating;
  expect(notReadyResponse.status()).toBe(200);
  const notReady = await notReadyResponse.json();
  expect(notReady.status).toBe("NotReady");
  expect(notReady.findings.issues).toEqual(["No available test data"]);
  await expect(page.getByText(/^NotReady · source version 2/)).toBeVisible();
  // Fix the actual missing dependency, never manufacture readiness/health.
  const headers = { "X-CSRF-Token": session.csrfToken, Origin: new URL(page.url()).origin };
  const dataResponse = await page.request.post("/api/v1/datasets", { headers, data: {
    code: `ENV-DATA-${Date.now()}`, name: "Environment readiness synthetic data",
    applicationId: app.id, segmentId: app.segmentId, environmentId: created.id,
    ownerId: session.user.id, dataType: "Reference", sourceSystem: "Synthetic E2E",
    sensitivity: "Internal", synthetic: true,
    expirationDate: new Date(Date.now() + 30 * 86400000).toISOString(),
    suiteIds: [], requirementKeys: [],
  } });
  expect(dataResponse.status(), await dataResponse.text()).toBe(201);
  const dataset = await dataResponse.json();
  const provisioned = await page.request.post(`/api/v1/datasets/${dataset.id}/provision`, { headers, data: { version: dataset.version } });
  expect(provisioned.status(), await provisioned.text()).toBe(200);
  expect((await provisioned.json()).readiness).toEqual({ status: "Ready", issues: [] });
  const revalidating = page.waitForResponse(r => r.url().endsWith(`/environments/${created.id}/validate`) && r.request().method() === "POST");
  await page.getByRole("button", { name: "Validate readiness", exact: true }).click();
  const readyResponse = await revalidating;
  expect(readyResponse.status()).toBe(200);
  const ready = await readyResponse.json();
  expect(ready.status).toBe("Ready");
  expect(ready.findings.issues).toEqual([]);
  await expect(page.getByText(/^Ready · source version 2/)).toBeVisible();
  const start = new Date(Date.now() + 3600000).toISOString(),
    end = new Date(Date.now() + 7200000).toISOString();
  await page.getByLabel("Reservation start (ISO UTC)").fill(start);
  await page.getByLabel("Reservation end (ISO UTC)").fill(end);
  await page.getByLabel("Reservation purpose").fill("E2E smoke testing");
  const reserving = page.waitForResponse(
    (r) => r.url().endsWith("/reservations") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Reserve window" }).click();
  const response = await reserving;
  expect(response.status()).toBe(201);
  const reservation = await response.json();
  await expect(page.getByText(/E2E smoke testing · Reserved/)).toBeVisible();
  // Submit the same window through the actual form and assert the displayed server conflict.
  const allowOverlap = expectedConflict(page, browserErrors, "/api/v1/reservations", "POST");
  const conflicting = page.waitForResponse(r => r.url().endsWith("/reservations") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Reserve window" }).click();
  const conflictResponse = await conflicting;
  await expect(page.getByRole("alert")).toBeVisible();
  await allowOverlap(conflictResponse, "RESERVATION_CONFLICT");
  await expect(page.getByRole("alert")).toContainText("Conflict: Reservation overlaps an existing window.");
  await expect(page.getByLabel("Reservation start (ISO UTC)")).toHaveValue(start);
  await page.getByRole("button", { name: "Reload and retry" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // Resolve the real conflict through a clicked adjacent time-window reservation.
  await page.getByLabel("Reservation start (ISO UTC)").fill(end);
  await page
    .getByLabel("Reservation end (ISO UTC)")
    .fill(new Date(+new Date(end) + 3600000).toISOString());
  const retry = page.waitForResponse(
    (r) => r.url().endsWith("/reservations") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Reserve window" }).click();
  expect((await retry).status()).toBe(201);
  const persisted = await (
    await page.request.get(`/api/v1/environments/${created.id}`)
  ).json();
  expect(persisted.name).toBe(name + " updated");
  expect(persisted.readiness.find(x => x.id === ready.id).status).toBe("Ready");
  expect(persisted.readiness.find(x => x.id === notReady.id).status).toBe("NotReady");
  const history = await (
    await page.request.get(`/api/v1/reservations?environmentId=${created.id}`)
  ).json();
  expect(history.total).toBe(2);
  const cancelling = page.waitForResponse((r) =>
    r.url().endsWith(`/reservations/${reservation.id}/cancel`),
  );
  await page.getByRole("article").filter({ hasText: new RegExp("^" + start) }).getByRole("button", { name: "Cancel reservation", exact: true }).click();
  expect((await cancelling).status()).toBe(200);
  const reread = await (
    await page.request.get(`/api/v1/reservations?environmentId=${created.id}`)
  ).json();
  expect(reread.items.find((x) => x.id === reservation.id).status).toBe(
    "Cancelled",
  );
});
