/** Exercise real backend login, cookie restoration, logout, and pending intake. */
import { test, expect } from "./fixtures";
test("sign in, restore persisted identity, sign out, and submit pending access", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in to EQIP" }).click();
  await page.getByLabel("Email", { exact: true }).fill("reader@eqip.example");
  await page.getByLabel("Password", { exact: true }).fill("EqipDemo!2026");
  const loginResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/auth/login") && response.status() === 200,
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const identity = await (await loginResponse).json();
  await expect(
    page.getByRole("heading", { name: `Welcome, ${identity.user.name}` }),
  ).toBeVisible();
  await expect(
    page.getByText(identity.user.email, { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(identity.user.email, { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Sign in to EQIP" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Request access", exact: true }).click();
  await page.getByLabel("Full name").fill("Synthetic Requester");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`request-${Date.now()}@eqip.example`);
  await page.getByLabel("Requested role").fill("Platform Administrator");
  await page
    .getByLabel("Segment ID")
    .fill("10000000-0000-4000-8000-000000000001");
  await page
    .getByLabel("Business reason")
    .fill("Synthetic identity review request for local testing.");
  const requestResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/access-requests") && response.status() === 201,
  );
  await page.getByRole("button", { name: "Submit access request" }).click();
  const intake = await (await requestResponse).json();
  await expect(page.getByText(`Request reference: ${intake.id}`)).toBeVisible();
  await expect(
    page.getByText("Status: Pending. No access has been granted."),
  ).toBeVisible();
  await page.getByRole("link", { name: "Continue to sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Sign in to EQIP" }),
  ).toBeVisible();
});
