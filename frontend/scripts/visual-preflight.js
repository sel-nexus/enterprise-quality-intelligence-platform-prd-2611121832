/** One evidence capture, not a duplicate journey suite. Parent executes after critic approval. */
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { startStack, frontendDir } from "./start-e2e.js";

const stack = await startStack();
let browser;
const output = path.resolve(
  frontendDir,
  "visual-artifacts",
  new Date().toISOString().replace(/[:.]/g, "-"),
);
const manifest = [];
/** Capture actual accessibility tree, representative computed styles, full HTML and screenshots. */
async function capture(page, name, errors) {
  await page.evaluate(() => document.fonts.ready);
  const tree = await page.locator("body").ariaSnapshot();
  const styles = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        "body, main, header, aside, nav, h1, h2, h3, .card, table, button, input, select, textarea, [role=alert], [role=status]",
      ),
    ].map((element) => {
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return {
        tag: element.tagName,
        id: element.id,
        class: element.className,
        text: element.textContent?.trim().slice(0, 160),
        rect: {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
        },
        styles: Object.fromEntries(
          [
            "display",
            "visibility",
            "position",
            "color",
            "backgroundColor",
            "fontFamily",
            "fontSize",
            "fontWeight",
            "lineHeight",
            "padding",
            "margin",
            "gap",
            "border",
            "overflow",
            "gridTemplateColumns",
          ].map((key) => [key, style[key]]),
        ),
      };
    }),
  );
  const html = await page.content();
  await writeFile(
    path.join(output, name + ".txt"),
    `URL: ${page.url()}\nViewport: ${JSON.stringify(page.viewportSize())}\n\nACCESSIBILITY TREE (Playwright ariaSnapshot)\n${tree}\n\nCOMPUTED STYLES\n${JSON.stringify(styles, null, 2)}\n\nBROWSER ERRORS\n${JSON.stringify(errors, null, 2)}\n\nHTML\n${html}`,
  );
  await page.screenshot({
    path: path.join(output, name + ".png"),
    fullPage: true,
  });
  await page.screenshot({ path: path.join(output, name + "-viewport.png") });
  manifest.push({
    name,
    url: page.url(),
    evidence: name + ".txt",
    screenshots: [name + ".png", name + "-viewport.png"],
    browserErrors: [...errors],
  });
  await writeFile(
    path.join(output, "manifest.json"),
    JSON.stringify(manifest, null, 2),
  );
}
/** Wait on observable page/data state rather than an arbitrary screenshot delay. */
async function open(page, route, heading, loadingText) {
  await page.goto(route);
  await expect(
    page.getByRole("heading", { name: heading, exact: true }),
  ).toBeVisible();
  if (loadingText)
    await expect(
      page.getByText(loadingText, { exact: true }),
    ).not.toBeVisible();
}
try {
  await mkdir(output, { recursive: true });
  browser = await chromium.launch({ channel: "chromium" });
  for (const [device, viewport] of [
    ["desktop", { width: 1440, height: 1000 }],
    ["mobile", { width: 390, height: 844 }],
  ]) {
    const context = await browser.newContext({
      baseURL: stack.env.E2E_BASE_URL,
      viewport,
    });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await open(page, "/login", "Sign in to EQIP");
      await capture(page, device + "-login", errors);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByLabel("Email", { exact: true })).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      await capture(page, device + "-form-error", errors);
      await page
        .getByLabel("Email", { exact: true })
        .fill(stack.env.E2E_VISUAL_EMAIL ?? "admin@eqip.example");
      await page
        .getByLabel("Password", { exact: true })
        .fill(stack.env.E2E_PASSWORD ?? stack.env.DEV_PASSWORD);
      // Slow the real transport, not the backend; capture a genuine in-flight login state.
      const transport = await context.newCDPSession(page);
      await transport.send("Network.enable");
      await transport.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 5000,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Signing in…", exact: true }),
      ).toBeDisabled();
      await capture(page, device + "-login-loading", errors);
      await transport.detach();
      await expect(
        page.getByRole("button", { name: "Sign out", exact: true }),
      ).toBeVisible({ timeout: 30000 });
      await open(
        page,
        "/overview?view=executive",
        "Executive intelligence",
        "Loading scoped evidence…",
      );
      await capture(page, device + "-overview", errors);
      const nav = page.getByRole("button", { name: "Navigation", exact: true });
      await nav.click();
      await expect(nav).toHaveAttribute("aria-expanded", "true");
      await expect(
        page.getByRole("navigation", { name: "Workspace", exact: true }),
      ).toBeVisible();
      await capture(page, device + "-navigation-open", errors);
      await nav.click();
      await capture(page, device + "-navigation-closed", errors);
      for (const [name, route, heading, loading] of [
        ["applications", "/applications", "Applications", "Loading inventory…"],
        ["hth", "/executions", "Humana Test Harness", "Loading executions…"],
        ["governance", "/governance", "Governance", "Loading governance…"],
        ["demand", "/demand?view=home", "Demand Home", "Loading demand…"],
        [
          "agents",
          "/agents",
          "AI Agent Workforce",
          "Loading persisted workforce…",
        ],
      ]) {
        await open(page, route, heading, loading);
        await capture(page, device + "-" + name, errors);
      }
      await open(
        page,
        "/applications?q=visual-no-match-" + Date.now(),
        "Applications",
        "Loading inventory…",
      );
      await expect(page.getByText(/No applications/).first()).toBeVisible();
      await capture(page, device + "-applications-empty", errors);
      const missing = "ffffffff-ffff-4fff-8fff-ffffffffffff";
      const response = page.waitForResponse((r) =>
        r.url().endsWith("/agents/" + missing),
      );
      await page.goto("/agents?detail=" + missing);
      if ((await response).status() !== 404)
        throw new Error("Missing-agent visual fixture must return a real 404");
      await expect(
        page.getByRole("alert").filter({ hasText: "Agent not found" }),
      ).toBeVisible();
      await capture(page, device + "-agent-error", errors);
    } finally {
      await context.close();
    }
  }
  console.info(
    `Visual evidence written to ${output}; parent must read text and inspect screenshots. This is not an E2E pass.`,
  );
} finally {
  if (browser) await browser.close();
  await stack.stop();
}
