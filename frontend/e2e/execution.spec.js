/** Deliver real clicked execution/evidence journey; parent runs API, worker and browser. */
import { test, expect } from "./fixtures";
test("queues a simulated run, polls persisted results, attaches evidence and reopens detail", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/overview/);
  await page.getByRole("link", { name: "HTH executions" }).click();
  await expect(page.getByLabel("Test suite").locator("option")).not.toHaveCount(
    1,
  );
  const suite = await page
    .getByLabel("Test suite")
    .locator("option")
    .nth(1)
    .getAttribute("value");
  await page.getByLabel("Test suite").selectOption(suite);
  await page.getByLabel("Scenario").selectOption("failed");
  const build = `E2E-${Date.now()}`;
  await page.getByLabel("Build number").fill(build);
  const submission = page.waitForResponse(
    (r) => r.url().endsWith("/executions") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Queue execution", exact: true })
    .click();
  const queued = await (await submission).json();
  expect(queued.status).toBe("Queued");
  expect(queued.simulated).toBe(true);
  await expect(page).toHaveURL(new RegExp(queued.executionId));
  await expect
    .poll(
      async () => {
        await page
          .getByRole("button", { name: "Reload current execution" })
          .click();
        const heading = page.getByRole("heading", {
          name: new RegExp(`Build ${build}`),
        });
        return await heading.textContent();
      },
      { timeout: 30000 },
    )
    .toContain("Failed");
  await expect(page.getByRole("table").last()).toContainText("FAILED");
  await page
    .getByRole("button", { name: "Favorite execution", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove favorite" }),
  ).toBeVisible();
  const resultOption = page
    .getByLabel("Evidence result")
    .locator("option")
    .nth(1);
  const result = await resultOption.getAttribute("value");
  await page.getByLabel("Evidence result").selectOption(result);
  await page
    .getByLabel("Reference", { exact: true })
    .fill(`https://simulation.example/artifacts/${build}.pdf`);
  await page.getByLabel("Evidence title").fill(`${build} evidence`);
  await page.getByLabel("SHA-256 checksum").fill("a".repeat(64));
  await page.getByLabel("Size bytes").fill("100");
  const attachment = page.waitForResponse(
    (r) => r.url().endsWith("/evidence") && r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Attach evidence", exact: true })
    .click();
  expect((await attachment).status()).toBe(201);
  await page.reload();
  await expect(
    page.getByRole("link", { name: `${build} evidence` }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove favorite" }),
  ).toBeVisible();
  // Real server validation error, not an intercepted/fabricated API fixture.
  await page
    .getByLabel("Reference", { exact: true })
    .fill("https://unapproved.example/artifact.pdf");
  await page.getByLabel("Evidence title").fill("Rejected fixture");
  await page.getByLabel("SHA-256 checksum").fill("b".repeat(64));
  await page.getByLabel("Size bytes").fill("100");
  await page
    .getByRole("button", { name: "Attach evidence", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Check the submitted fields",
  );
});
