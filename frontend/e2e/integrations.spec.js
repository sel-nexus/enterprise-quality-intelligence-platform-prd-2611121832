/** Exercise clicked sync, persisted history, preferences and readstate through real HTTP; not run by this assignment. */
import { test, expect } from "./fixtures";
test("operator configures a simulated failure, syncs, polls history, saves preferences and reads notification", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@eqip.example");
  await page
    .getByLabel("Password")
    .fill(process.env.E2E_PASSWORD || "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  await page.getByRole("link", { name: "Integrations and notifications", exact: true }).click();
  await page.getByLabel("Search integrations", { exact: true }).fill("Workday");
  await page.getByLabel("Sort integrations").selectOption("errorCount");
  await page.getByRole("combobox", { name: "Sort direction", exact: true }).selectOption("desc");
  await expect(page).toHaveURL(/sort=errorCount/);
  await expect(page).toHaveURL(/direction=desc/);
  await page.reload();
  await expect(page.getByLabel("Sort integrations")).toHaveValue("errorCount");
  await page.getByRole("button", { name: "Workday", exact: true }).click();
  await page
    .getByRole("heading", { name: "Workday configuration and history" })
    .waitFor();
  const id = new URL(page.url()).searchParams.get("id");
  const before = await (
    await page.request.get(`/api/v1/integrations/${id}/history?pageSize=100`)
  ).json();
  await page.getByRole("combobox", { name: "Simulation scenario", exact: true }).selectOption("failure");
  await page.getByLabel("Retry limit").fill("0");
  await page.getByRole("button", { name: "Save configuration" }).click();
  await expect(page.getByText("Simulation configuration saved")).toBeVisible();
  const prefBefore = await (
    await page.request.get("/api/v1/notification-preferences")
  ).json();
  await page.getByLabel("Integration Sync Failure", { exact: true }).check();
  if (!(await page.getByLabel("Email", { exact: true }).isChecked()))
    await page.getByLabel("Email", { exact: true }).check();
  await page
    .getByRole("button", { name: "Save notification preferences" })
    .click();
  await expect(page.getByText("Notification preferences saved")).toBeVisible();
  expect(
    (await (await page.request.get("/api/v1/notification-preferences")).json())
      .channels,
  ).toContain("Email");
  const syncResponse = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/integrations/${id}/sync` && r.request().method() === "POST");
  await page.getByRole("button", { name: /^(Sync simulated connection|Retry failed sync)$/ }).click();
  expect((await syncResponse).status()).toBe(202);
  await expect
    .poll(async () => {
      const h = await (
        await page.request.get(
          `/api/v1/integrations/${id}/history?pageSize=100`,
        )
      ).json();
      return h.total;
    })
    .toBeGreaterThan(before.total);
  await page.getByRole("button", { name: "Reload integrations" }).click();
  await expect(
    page.getByText(/Simulated provider unavailable/).first(),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const n = await (
        await page.request.get(
          "/api/v1/notifications?channel=InApp&pageSize=100",
        )
      ).json();
      return n.items.filter((x) => x.trigger === "Integration Sync Failure")
        .length;
    })
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Reload notifications" }).click();
  const alerts = await (
    await page.request.get("/api/v1/notifications?channel=InApp&pageSize=100")
  ).json();
  const unread = alerts.items.find(
    (x) => !x.readAt && x.trigger === "Integration Sync Failure",
  );
  expect(unread).toBeTruthy();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Integration Sync Failure · InApp" })
    .filter({
      has: page.getByRole("button", { name: "Mark read", exact: true }),
    })
    .first()
    .getByRole("button", { name: "Mark read", exact: true })
    .click();
  await expect
    .poll(async () => {
      const n = await (
        await page.request.get(
          "/api/v1/notifications?channel=InApp&pageSize=100",
        )
      ).json();
      return n.items.find((x) => x.id === unread.id)?.readAt;
    })
    .toBeTruthy();
  const detail = await (
    await page.request.get(`/api/v1/integrations/${id}`)
  ).json();
  expect(detail.simulated).toBe(true);
  expect(
    detail.auditLogs.some((x) => x.action === "IntegrationConfigured"),
  ).toBe(true);
  // Restore through clicked controls rather than hidden API-only mutations.
  await page.getByRole("combobox", { name: "Simulation scenario", exact: true }).selectOption("success");
  await page.getByLabel("Retry limit").fill("2");
  await page.getByRole("button", { name: "Save configuration" }).click();
  await expect(page.getByText("Simulation configuration saved")).toBeVisible();
  if (!prefBefore.channels.includes("Email"))
    await page.getByLabel("Email", { exact: true }).uncheck();
  await page
    .getByRole("button", { name: "Save notification preferences" })
    .click();
  await expect(page.getByText("Notification preferences saved")).toBeVisible();
});
