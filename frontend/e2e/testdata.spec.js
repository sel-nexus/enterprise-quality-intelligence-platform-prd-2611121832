/** Deliver a clicked real-HTTP journey; lead runs against supplied mapped resources. */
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

test("request fulfill provision mask refresh retire and real conflict", async ({
  page,
  browserErrors,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  const envs = await (
    await page.request.get("/api/v1/environments?pageSize=100")
  ).json();
  const env = envs.items.find((x) => x.applicationIds.length);
  expect(env).toBeTruthy();
  const dialogs = [];
  page.on("dialog", async dialog => {
    expect(dialog.type()).toBe("confirm");
    expect(dialog.message()).toMatch(/^(Fulfill|Provision|Mask|Refresh|Retire) Synthetic E2E \d+\? This audited operation persists metadata and retains history\.$/);
    dialogs.push(dialog.message().split(" ")[0]);
    await dialog.accept();
  });
  await page.getByRole("link", { name: "Test data operations", exact: true }).click();
  await page.getByRole("link", { name: "Requests", exact: true }).click();
  await page.getByRole("button", { name: "Request test data" }).click();
  const name = `Synthetic E2E ${Date.now()}`;
  for (const [label, value] of [
    ["Dataset code", name],
    ["Dataset name", name],
    ["Application UUID", env.applicationIds[0]],
    ["Segment UUID", env.segmentId],
    ["Environment UUID", env.id],
  ])
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByLabel("Sensitivity", { exact: true }).selectOption("PHI");
  const pending = page.waitForResponse(
    (r) =>
      r.url().endsWith("/data-requests") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const response = await pending;
  expect(response.status()).toBe(201);
  const request = await response.json();
  const fulfilling = page.waitForResponse((r) =>
    r.url().endsWith(`/data-requests/${request.id}/action`),
  );
  await page.getByRole("button", { name: "Fulfill", exact: true }).click();
  const fulfilledResponse = await fulfilling;
  expect(fulfilledResponse.status()).toBe(200);
  const fulfilled = await fulfilledResponse.json();
  expect(fulfilled.datasetId).toBeTruthy();
  await expect(
    page.getByRole("link", { name: "Fulfilled dataset" }),
  ).toHaveAttribute("href", `/testdata?id=${fulfilled.datasetId}`);
  await page.getByRole("link", { name: "Fulfilled dataset" }).click();
  for (const action of ["Provision", "Mask", "Refresh", "Retire"]) {
    const done = page.waitForResponse((r) =>
      r
        .url()
        .endsWith(`/datasets/${fulfilled.datasetId}/${action.toLowerCase()}`),
    );
    await page.getByRole("button", { name: action, exact: true }).click();
    const actionResponse = await done;
    expect(actionResponse.status()).toBe(200);
    const updated = await actionResponse.json();
    expect(updated.id).toBe(fulfilled.datasetId);
    expect(updated.provisioningStatus).toBe(action === "Retire" ? "Retired" : "Available");
    if (["Mask", "Refresh", "Retire"].includes(action)) expect(updated.maskingStatus).toBe("Masked");
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: action, exact: true }),
    ).toBeEnabled();
  }
  const row = await (
    await page.request.get(`/api/v1/datasets/${fulfilled.datasetId}`)
  ).json();
  expect(row.provisioningStatus).toBe("Retired");
  expect(row.maskingStatus).toBe("Masked");
  expect(row.operations).toHaveLength(5);
  expect(dialogs).toEqual(["Fulfill", "Provision", "Mask", "Refresh", "Retire"]);
  const allowRetired = expectedConflict(page, browserErrors, `/api/v1/datasets/${row.id}/provision`, "POST");
  const rejected = page.waitForResponse((r) =>
    r.url().endsWith(`/datasets/${row.id}/provision`),
  );
  await page.getByRole("button", { name: "Provision", exact: true }).click();
  const rejectedResponse = await rejected;
  await allowRetired(rejectedResponse, "INVALID_TRANSITION");
  expect(dialogs).toEqual(["Fulfill", "Provision", "Mask", "Refresh", "Retire", "Provision"]);
  const unchanged = await page.request.get(`/api/v1/datasets/${row.id}`);
  expect(unchanged.status()).toBe(200);
  expect((await unchanged.json()).version).toBe(row.version);
  await expect(page.getByRole("alert")).toContainText("Reload");
});
