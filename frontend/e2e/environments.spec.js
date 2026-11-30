/** Deliver a real clicked resource journey with backend rereads; not executed by this worker. */
import { test, expect } from "./fixtures";
test("creates, edits, validates, reserves, resolves overlap and cancels with persisted assertions", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  const session = await (await page.request.get("/api/v1/auth/me")).json();
  const apps = await (
    await page.request.get("/api/v1/applications?pageSize=100")
  ).json();
  expect(
    apps.items.length,
    "Parent must supply an owned active application",
  ).toBeGreaterThan(0);
  const app = apps.items.find((x) => x.lifecycleStatus === "Active");
  expect(app).toBeTruthy();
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
    .getByLabel("healthStatus", { exact: true })
    .selectOption("Healthy");
  await page
    .getByLabel("dataRefreshStatus", { exact: true })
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
  expect((await validating).status()).toBe(200);
  await expect(page.getByText(/Ready · source version 2/)).toBeVisible();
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
  const conflicting = page.waitForResponse(r => r.url().endsWith("/reservations") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Reserve window" }).click();
  const conflictResponse = await conflicting;
  expect(conflictResponse.status()).toBe(409);
  expect((await conflictResponse.json()).error.code).toBe("RESERVATION_CONFLICT");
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
  expect(persisted.readiness[0].status).toBe("Ready");
  const history = await (
    await page.request.get(`/api/v1/reservations?environmentId=${created.id}`)
  ).json();
  expect(history.total).toBe(2);
  const cancelling = page.waitForResponse((r) =>
    r.url().endsWith(`/reservations/${reservation.id}/cancel`),
  );
  await page.getByRole("button", { name: "Cancel reservation" }).last().click();
  expect((await cancelling).status()).toBe(200);
  const reread = await (
    await page.request.get(`/api/v1/reservations?environmentId=${created.id}`)
  ).json();
  expect(reread.items.find((x) => x.id === reservation.id).status).toBe(
    "Cancelled",
  );
});
