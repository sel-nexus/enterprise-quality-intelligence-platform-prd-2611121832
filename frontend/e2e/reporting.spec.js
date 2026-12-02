/** Write live-browser exports and backend assertions; run only in the parent verification stage. */
import {
  test,
  expect,
  expectHttpDiagnostic,
  collectBrowserErrors,
} from "./bounded-diagnostics";
import { readFile } from "node:fs/promises";
/** Sign in through the actual form, never a fabricated browser persona. */
async function login(page, email = "admin@eqip.example") {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password")
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).not.toHaveURL(/login/);
}
test("click demand export, inspect CSV and simulated JSON handoff with owned backend status", async ({
  page,
}) => {
  await login(page);
  // Export demand inventory, not an unrelated all-application metric cohort.
  // Seeded demand uses requestedDate=now; demand inventory's until is inclusive.
  await page
    .getByRole("link", { name: "Controlled reports", exact: true })
    .click();
  await page.getByLabel("Report category").selectOption("demand-capacity");
  await page.getByLabel("Inventory source").selectOption("demand");
  await expect(page).toHaveURL(/inventoryKind=demand/);
  const now = Date.now();
  const from = new Date(now - 30 * 86400000).toISOString().slice(0, 16);
  const until = new Date(now + 86400000).toISOString().slice(0, 16);
  await page.getByLabel("Report from (UTC)").fill(from);
  const loaded = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      r.request().method() === "GET" &&
      url.pathname === "/api/v1/reports/demand-capacity" &&
      url.searchParams.get("inventoryKind") === "demand" &&
      url.searchParams.get("from") === `${from}:00.000Z` &&
      url.searchParams.get("to") === `${until}:00.000Z`
    );
  });
  await page.getByLabel("Report until (UTC, exclusive)").fill(until);
  const sourceResponse = await loaded;
  expect(sourceResponse.status()).toBe(200);
  const source = await sourceResponse.json();
  expect(source.canExport).toBe(true);
  expect(source.total).toBeGreaterThan(0);
  expect(source.items.every((row) => row.kind === "Demand")).toBe(true);
  await expect(page).toHaveURL(/from=.*to=/);
  await expect(
    page.getByRole("heading", { name: "Controlled reports" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Queue export" }),
  ).toBeEnabled();
  await page.getByLabel("Output format").selectOption("csv");
  const submitted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/exports") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Queue export" }).click();
  const response = await submitted;
  expect(response.status()).toBe(202);
  const job = await response.json();
  await expect(
    page.getByRole("button", { name: "Download export" }),
  ).toBeEnabled({ timeout: 60000 });
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download export" }).click();
  const download = await event;
  const text = await readFile(await download.path(), "utf8");
  expect(text).toContain("MASKED EXPORT");
  expect(text).toContain("demand-capacity");
  expect(text).toContain("Demand");
  expect(text).not.toMatch(/\b\d{3}-\d{2}-\d{4}\b/);
  const status = await page.request.get(`/api/v1/exports/${job.id}`);
  expect(status.status()).toBe(200);
  const saved = await status.json();
  expect(saved.status).toBe("Completed");
  expect(saved.checksum).toMatch(/^[a-f0-9]{64}$/);
  expect(saved.byteLength).toBe(Buffer.byteLength(text));
  await page.getByLabel("Output format").selectOption("powerbi");
  await expect(page.getByText(/No live Power BI exchange/)).toBeVisible();
  await page.getByRole("button", { name: "Queue export" }).click();
  await expect(
    page.getByRole("button", { name: "Download export" }),
  ).toBeEnabled({ timeout: 60000 });
  const jsonEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download export" }).click();
  const jsonDownload = await jsonEvent;
  const handoff = JSON.parse(await readFile(await jsonDownload.path(), "utf8"));
  expect(handoff.simulated).toBe(true);
  expect(handoff.handoff).toContain("no live exchange");
  expect(handoff.provenance).toContain("Persisted EQIP");
});
test("real foreign-scope error fixture denies export and can reload authorized scope", async ({
  page,
  browserErrors,
  expectedHttpErrors,
}) => {
  await login(page, "reader@eqip.example");
  // The foreign-scope fixture is this authenticated tab's initial entry.
  const deepPage = await page.context().newPage();
  const finishDeepErrors = collectBrowserErrors(
    deepPage,
    browserErrors,
    expectedHttpErrors,
  );
  try {
    page = deepPage;
    expectHttpDiagnostic(
      expectedHttpErrors,
      "/api/v1/reports/application?segmentId=10000000-0000-4000-8000-000000000002",
      "GET",
      403,
      "FORBIDDEN",
      "Scope is not authorized.",
    );
    await page.goto(
      "/reports?category=application&segmentId=10000000-0000-4000-8000-000000000002",
    );
    await expect(
      page.getByRole("alert").filter({ hasText: /Scope is not authorized/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Queue export" }),
    ).toBeDisabled();
    const denied = await page.request.get(
      "/api/v1/reports/application?segmentId=10000000-0000-4000-8000-000000000002",
    );
    expect(denied.status()).toBe(403);
    expect((await denied.json()).error.code).toBe("FORBIDDEN");
    await page
      .getByRole("link", { name: "Controlled reports", exact: true })
      .click();
    const recovered = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/reports/application" &&
        !new URL(r.url()).searchParams.has("segmentId"),
    );
    await page.getByLabel("Report category").selectOption("application");
    await expect(page).not.toHaveURL(/segmentId=/);
    const recoveredResponse = await recovered;
    expect(recoveredResponse.status()).toBe(200);
    expect((await recoveredResponse.json()).canExport).toBe(false);
    await expect(
      page.getByRole("button", { name: "Queue export" }),
    ).toBeDisabled();
    await expect(
      page.getByText("Export permission is required for this scope."),
    ).toBeVisible({ timeout: 60000 });
  } finally {
    await finishDeepErrors();
    await deepPage.close();
  }
});
