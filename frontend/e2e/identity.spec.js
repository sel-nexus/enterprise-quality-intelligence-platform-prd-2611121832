/** Exercise real backend login, cookie restoration, logout, and pending intake. */
import { test, expect } from "./fixtures";
test("protected initial URL redirects to a visible login without protected content", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.protectedContentSeen = false;
    const observe = (records) => {
      if (
        document.querySelector(".shell, .applications-page") ||
        records.some((record) =>
          [...record.addedNodes].some(
            (node) =>
              node.nodeType === 1 &&
              (node.matches(".shell, .applications-page") ||
                node.querySelector(".shell, .applications-page")),
          ),
        )
      ) {
        window.protectedContentSeen = true;
      }
    };
    new MutationObserver(observe).observe(document, {
      childList: true,
      subtree: true,
    });
  });
  await page.goto("/applications?tab=Lifecycle");
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole("heading", { name: "Sign in to EQIP", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("form", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeEnabled();
  await expect(page.locator(".shell, .applications-page")).toHaveCount(0);
  expect(await page.evaluate(() => window.protectedContentSeen)).toBe(false);
});

test("real pending login disables submission until the server response settles", async ({
  page,
  context,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("reader@eqip.example");
  await page
    .getByLabel("Password", { exact: true })
    .fill(
      process.env.E2E_PASSWORD ?? "EqipDemo!2026",
    );
  // Chromium transport latency preserves the real API/database; no route fulfillment or backend mock.
  const transport = await context.newCDPSession(page);
  await transport.send("Network.enable");
  await transport.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 800,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  let settled = false;
  const response = page
    .waitForResponse(
      (r) => r.url().endsWith("/auth/login") && r.request().method() === "POST",
    )
    .then((r) => {
      settled = true;
      return r;
    });
  try {
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const pending = page.getByRole("button", {
      name: "Signing in…",
      exact: true,
    });
    await expect(pending).toBeVisible();
    await expect(pending).toBeDisabled();
    await expect(pending).toHaveAttribute("aria-busy", "true");
    expect(
      settled,
      "Pending UI must be observed before the actual login response",
    ).toBe(false);
    expect((await response).status()).toBe(200);
    await expect(
      page.getByRole("button", { name: "Sign out", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Signing in…", exact: true }),
    ).toHaveCount(0);
  } finally {
    await transport.detach();
  }
});

test("sign in, restore persisted identity, sign out, and submit pending access", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in to EQIP" }).click();
  await page.getByLabel("Email", { exact: true }).fill("reader@eqip.example");
  await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_PASSWORD ?? "EqipDemo!2026");
  const loginResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/auth/login") && response.status() === 200,
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const identity = await (await loginResponse).json();
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(`${identity.user.name} · ${identity.user.role}`, {
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(`${identity.user.name} · ${identity.user.role}`, {
      exact: true,
    }),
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
