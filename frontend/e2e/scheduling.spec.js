/** Deliver real clicked schedule/worker/history journey; intentionally not executed by this worker. */
import { test, expect } from "./fixtures";
/** Authenticate using real cookie sessions. */
async function signIn(page) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  await page.getByRole("link", { name: "Scheduling and automation" }).click();
}
test("creates, edits, pauses, resumes, worker executes and persisted history opens", async ({
  page,
}) => {
  await signIn(page);
  const name = `Schedule E2E ${Date.now()}`;
  await expect(page.getByLabel("Test suite").locator("option")).not.toHaveCount(
    1,
  );
  await page.getByLabel("name", { exact: true }).fill(name);
  await page.getByLabel("environment", { exact: true }).fill("Synthetic QA");
  await page
    .getByLabel("startTime", { exact: true })
    .fill(new Date(Date.now() + 20000).toISOString());
  await page.getByLabel("frequency", { exact: true }).selectOption("Hourly");
  await page
    .getByLabel("Test suite")
    .selectOption(
      await page
        .getByLabel("Test suite")
        .locator("option")
        .nth(1)
        .getAttribute("value"),
    );
  const createdResponse = page.waitForResponse(
    (r) => r.url().endsWith("/schedules") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Create schedule", exact: true })
    .click();
  const response = await createdResponse;
  expect(response.status()).toBe(201);
  const created = await response.json();
  expect(created.notificationRules).toEqual(["Completed", "Failed", "InApp"]);
  expect(created.timezone).toBe("UTC");
  await page.getByRole("button", { name: `Edit ${name}`, exact: true }).click();
  await page.getByLabel("environment", { exact: true }).fill("Synthetic UAT");
  const edit = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/schedules/${created.id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await edit).status()).toBe(200);
  for (const op of ["pause", "resume"]) {
    const action = page.waitForResponse((r) =>
      r.url().endsWith(`/schedules/${created.id}/${op}`),
    );
    await page
      .getByRole("button", { name: `${op} ${name}`, exact: true })
      .click();
    const res = await action;
    expect(res.status()).toBe(200);
    const data = await res.json();
    expect(data.status).toBe(op === "pause" ? "Paused" : "Active");
    if (op === "pause") expect(data.nextRun).toBeNull();
  }
  await expect
    .poll(
      async () => {
        const loaded = page.waitForResponse(
          (r) =>
            r.url().includes("/schedules") && r.request().method() === "GET",
        );
        await page.getByRole("button", { name: "Reload schedules" }).click();
        const data = await (await loaded).json();
        return data.items.find((s) => s.id === created.id)?.executions[0]
          ?.status;
      },
      { timeout: 45000 },
    )
    .toBe("Passed");
  const article = page
    .getByRole("heading", { name, exact: true })
    .locator("..");
  await expect(article).toContainText("PASSED");
  const link = article.getByRole("link", { name: /Passed/ }).first();
  await link.click();
  await expect(page).toHaveURL(/executions\?id=/);
  await expect(
    page.getByRole("heading", { name: /Build .*Passed/ }),
  ).toBeVisible();
  await expect(page.getByRole("table").last()).toContainText("PASSED");
  await page.getByRole("link", { name: "Scheduling and automation" }).click();
  const disable = page.waitForResponse((r) =>
    r.url().endsWith(`/schedules/${created.id}/disable`),
  );
  await page
    .getByRole("button", { name: `disable ${name}`, exact: true })
    .click();
  expect((await disable).status()).toBe(200);
});
test("real invalid-time fixture surfaces server validation and can be corrected", async ({
  page,
}) => {
  await signIn(page);
  await expect(page.getByLabel("Test suite").locator("option")).not.toHaveCount(
    1,
  );
  await page
    .getByLabel("name", { exact: true })
    .fill(`Invalid schedule ${Date.now()}`);
  await page.getByLabel("environment", { exact: true }).fill("Synthetic QA");
  await page
    .getByLabel("startTime", { exact: true })
    .fill("2020-01-01T00:00:00Z");
  await page
    .getByLabel("Test suite")
    .selectOption(
      await page
        .getByLabel("Test suite")
        .locator("option")
        .nth(1)
        .getAttribute("value"),
    );
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/schedules") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Create schedule", exact: true })
    .click();
  expect((await response).status()).toBe(422);
  await expect(page.getByRole("alert")).toContainText(
    "Start must not be in the past",
  );
  await expect(page.getByLabel("name", { exact: true })).not.toHaveValue("");
});
