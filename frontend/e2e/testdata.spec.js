/** Deliver a clicked real-HTTP journey; lead runs against supplied mapped resources. */
import { test, expect } from "./fixtures";
test("request fulfill provision mask refresh retire and real conflict", async ({
  page,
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
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/testdata?tab=requests");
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
  const fulfilled = await (await fulfilling).json();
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
    expect((await done).status()).toBe(200);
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
  const rejected = page.waitForResponse((r) =>
    r.url().endsWith(`/datasets/${row.id}/provision`),
  );
  await page.getByRole("button", { name: "Provision", exact: true }).click();
  expect((await rejected).status()).toBe(409);
  await expect(page.getByRole("alert")).toContainText("Reload");
});
