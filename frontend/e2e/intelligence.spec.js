/** Deliver real clicked isolated intelligence journeys; the lead owns execution. */
import { test, expect, expectHttpDiagnostic, collectBrowserErrors } from "./bounded-diagnostics";

/** Sign in through the actual cookie/CSRF flow. */
async function login(page) {
  await expect(page.getByRole("form", { name: "Sign in", exact: true })).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(
    page.getByRole("heading", { name: /intelligence/ }).first(),
  ).toBeVisible();
}

/** Create a distinct synthetic application through clicked inventory controls. */
async function applicationFixture(page, purpose) {
  await page
    .getByRole("link", { name: "Application Master", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add application", exact: true })
    .click();
  const meResponse = await page.request.get("/api/v1/auth/me");
  expect(meResponse.status()).toBe(200);
  const me = await meResponse.json();
  const insurance = me.scopes.find((scope) => scope.segmentName === "Insurance" && !scope.applicationId);
  expect(insurance, "Admin must have actual Insurance segment scope").toBeTruthy();
  await page.locator("#app-segmentId").selectOption(insurance.segmentId);
  const code = `INTEL-${purpose}-${Date.now()}`;
  await page.getByLabel("Application ID", { exact: true }).fill(code);
  await page
    .getByLabel("Application name", { exact: true })
    .fill(`Synthetic intelligence ${purpose}`);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/applications") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save application" }).click();
  const saved = await response;
  expect(saved.status()).toBe(201);
  const app = await saved.json();
  expect(app.code).toBe(code);
  expect(app.segmentId).toBe(insurance.segmentId);
  return app;
}

/** Select authoritative scope choices and a UTC half-open range. */
async function openMetric(page, app, start, end) {
  await page
    .getByRole("link", { name: "Quality intelligence", exact: true })
    .click();
  await page.getByRole("link", { name: "adoption", exact: true }).click();
  await expect(
    page
      .getByRole("combobox", { name: "Application", exact: true })
      .locator(`option[value="${app.id}"]`),
  ).toHaveCount(1);
  await page.getByRole("combobox", { name: "Application", exact: true }).selectOption(app.id);
  await page.locator("summary").filter({ hasText: /^Advanced filters · Details$/ }).click();
  await page.getByLabel("Start date (UTC)").fill(start);
  await page.getByLabel("End date (exclusive) (UTC)").fill(end);
  const response = page.waitForResponse(
    (r) =>
      r.url().includes("/intelligence/adoption?") && r.url().includes(app.id),
  );
  await page.getByRole("button", { name: "Apply filters" }).click();
  const body = await (await response).json();
  expect(body.applications.map((item) => item.id)).toEqual([app.id]);
  const cost = page.locator("article").filter({
    has: page.getByRole("heading", { name: "Cost Avoidance", exact: true }),
  });
  await cost
    .getByRole("button", { name: "Definition and inputs", exact: true })
    .click();
  return {
    body,
    region: page.getByRole("region", {
      name: "Cost Avoidance definition",
      exact: true,
    }),
    cost,
  };
}

/** Verify the persisted registry rather than relying on a save toast. */
async function registry(page) {
  const response = await page.request.get("/api/v1/metrics/definitions");
  expect(response.status()).toBe(200);
  return (await response.json()).items;
}

test("records an explicitly synthetic observation in an isolated application and survives reload", async ({
  page,
}) => {
  await page.goto("/login");
  await login(page);
  const app = await applicationFixture(page, "observation");
  const before = await registry(page);
  const global = before.find(
    (item) => item.key === "cost_avoidance" && item.scopeKey === "global",
  );
  expect(global).toBeTruthy();
  // Fixed historical window does not mutate any definition or existing application.
  const { region, cost } = await openMetric(
    page,
    app,
    "2026-01-01T00:00",
    "2026-02-01T00:00",
  );
  const effective = global.histories
    .filter(
      (item) =>
        new Date(item.effectiveFrom) <= new Date("2026-01-05T00:00:00Z"),
    )
    .at(-1);
  expect(effective).toBeTruthy();
  // Observation datetime-local uses local time, unlike the explicitly UTC filters.
  const local = new Date("2026-01-05T00:00:00Z");
  const localValue = new Date(
    local.getTime() - local.getTimezoneOffset() * 60000,
  )
    .toISOString()
    .slice(0, 16);
  await region.getByLabel("Observed at (local time)").fill(localValue);
  await region
    .getByLabel("Effective configuration version")
    .selectOption(String(effective.version));
  await region.getByLabel("Numerator (USD)").fill("12.25");
  const reference = `synthetic-ledger-${Date.now()}`;
  await region.getByLabel("Source reference").fill(reference);
  await region
    .getByLabel("Provenance and measurement method")
    .fill("Synthetic E2E-only ledger, not realized financial benefit");
  await region.getByLabel("Observation classification").selectOption("true");
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/metrics/observations") &&
      r.request().method() === "POST",
  );
  await region.getByRole("button", { name: "Save observation" }).click();
  const saved = await response;
  expect(saved.status()).toBe(201);
  expect(await saved.json()).toMatchObject({
    applicationId: app.id,
    definitionId: global.id,
    synthetic: true,
    sourceReference: reference,
  });
  await page.reload();
  await expect(region.getByText(reference, { exact: false })).toBeVisible();
  await expect(
    region.getByText("Synthetic input — not realized benefit"),
  ).toBeVisible();
  const evidence = await page.request.get(
    `/api/v1/intelligence/adoption?applicationId=${app.id}&startDate=2026-01-01T00:00:00Z&endDate=2026-02-01T00:00:00Z`,
  );
  expect(evidence.status()).toBe(200);
  expect(
    (await evidence.json()).metrics.find(
      (item) => item.key === "cost_avoidance",
    ).provenance,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        reference,
        synthetic: true,
        numerator: "12.25",
      }),
    ]),
  );
  expect((await registry(page)).find((item) => item.id === global.id)).toEqual(
    global,
  );
  await cost.getByRole("link", { name: "Drill into Cost Avoidance" }).click();
  await expect(page).toHaveURL(/applications.*applicationId=/);
});

test("configures a separate application variant and preserves global definition and history", async ({
  page,
}) => {
  await page.goto("/login");
  await login(page);
  const app = await applicationFixture(page, "configuration");
  const before = await registry(page);
  const global = before.find(
    (item) => item.key === "cost_avoidance" && item.scopeKey === "global",
  );
  const { region } = await openMetric(
    page,
    app,
    "2026-01-01T00:00",
    "2026-02-01T00:00",
  );
  await region.getByLabel("Configuration scope").selectOption(`app:${app.id}`);
  const effective = new Date(
    Math.max(
      Date.now() + 60000,
      new Date(global.effectiveFrom).getTime() + 60000,
    ),
  );
  const localValue = new Date(
    effective.getTime() - effective.getTimezoneOffset() * 60000,
  )
    .toISOString()
    .slice(0, 16);
  await region.getByLabel("Effective from (local time)").fill(localValue);
  await region
    .getByLabel("Reason")
    .fill("Synthetic isolated application configuration verification");
  await region.getByLabel("Threshold (USD)").fill("15");
  const response = page.waitForResponse(
    (r) =>
      r.url().includes("/metrics/definitions/") &&
      r.request().method() === "PATCH",
  );
  await region.getByRole("button", { name: "Save definition" }).click();
  const saved = await response;
  expect(saved.status()).toBe(200);
  const variant = await saved.json();
  expect(variant).toMatchObject({
    applicationId: app.id,
    segmentId: app.segmentId,
    scopeKey: app.id,
    version: global.version + 1,
  });
  expect(variant.id).not.toBe(global.id);
  await page.reload();
  await expect(
    region.getByText(new RegExp(`Definition ${variant.id}`)),
  ).toBeVisible();
  const after = await registry(page);
  expect(after.find((item) => item.id === global.id)).toEqual(global);
  const persisted = after.find((item) => item.id === variant.id);
  expect(persisted.histories).toHaveLength(2);
  expect(persisted.histories.at(-1)).toMatchObject({
    version: variant.version,
    reason: "Synthetic isolated application configuration verification",
  });
});

test("shows an actual missing scoped record error and recovers through clicked retry", async ({
  page,
  browserErrors,
  expectedHttpErrors,
}) => {
  await page.goto("/login");
  await login(page);
  // The negative deep link is this authenticated tab's initial entry.
  const deepPage = await page.context().newPage();
  const finishDeepErrors = collectBrowserErrors(deepPage, browserErrors, expectedHttpErrors);
  try {
    page = deepPage;
    // A generated nonexistent UUID is a negative fixture, not an arbitrary selector input or network mock.
    const missing = "00000000-0000-4000-8000-000000000099";
    const probe = await page.request.get(
      `/api/v1/intelligence/adoption?applicationId=${missing}`,
    );
    expect(probe.status()).toBe(404);
    expect((await probe.json()).error.code).toBe("NOT_FOUND");
    expectHttpDiagnostic(expectedHttpErrors, `/api/v1/intelligence/adoption?applicationId=${missing}`, "GET", 404,
      "NOT_FOUND", "Application not found in scope.", 2);
    await page.goto(`/intelligence?view=adoption&applicationId=${missing}`);
    await expect(page.getByRole("alert")).toContainText(
      "Application not found in scope",
    );
    const retry = page.waitForResponse(
      (r) => r.url().includes("/intelligence/adoption") && r.status() === 404,
    );
    await page.getByRole("button", { name: "Retry intelligence" }).click();
    await retry;
    const recovered = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/intelligence/adoption" && !new URL(r.url()).searchParams.has("applicationId"));
    await page.getByRole("link", { name: "Clear filters", exact: true }).click();
    expect((await recovered).status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Adoption intelligence", exact: true })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Application", exact: true })).toHaveValue("");
  } finally {
    await finishDeepErrors();
    await deepPage.close();
  }
});
