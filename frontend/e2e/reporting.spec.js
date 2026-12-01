/** Write live-browser exports and backend assertions; run only in the parent verification stage. */
import { test, expect } from "./fixtures";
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
  await page.goto("/reports?category=demand-capacity");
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
}) => {
  await login(page, "reader@eqip.example");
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
  await page.goto("/reports?category=application");
  await expect(
    page.getByText("Export permission is required for this scope."),
  ).toBeVisible();
});
