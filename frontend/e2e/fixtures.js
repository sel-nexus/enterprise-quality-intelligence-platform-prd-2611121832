/** Fail real browser journeys on uncaught page or console errors. */
import { test as base, expect } from "@playwright/test";
const authDiagnostic = "Failed to load resource: the server responded with a status of 401 (Unauthorized)";

/** Collect errors, consuming one native diagnostic per verified unauthenticated auth probe.
 * Notes: Pair by exact same-origin URL, native location and nearby occurrence in either event order.
 * Never exempt authenticated requests, other status codes, application logs or page errors.
 */
export function collectBrowserErrors(page, errors, now = Date.now) {
  const probes = [];
  const diagnostics = [];
  const pending = new Set();
  const onResponse = (response) => {
    const request = response.request();
    const url = new URL(response.url());
    if (request.method() !== "GET" || response.status() !== 401 ||
        url.href !== new URL("/api/v1/auth/me", page.url()).href ||
        !["fetch", "xhr"].includes(request.resourceType())) return;
    const time = now();
    const task = request.allHeaders().then(async (headers) => {
      if (headers.cookie || headers.authorization) return;
      const body = await response.json();
      if (body?.error?.code === "SESSION_REQUIRED" && body.error.message === "Sign in to continue.")
        probes.push({ url: url.href, time });
    }).catch(() => {
      // Unreadable responses cannot justify a diagnostic exception.
    });
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };
  const onConsole = (message) => {
    if (message.type() !== "error") return;
    const location = message.location();
    diagnostics.push({ text: message.text(), location, time: now(), native: message.args().length === 0 });
  };
  const onPageError = (error) => errors.push(error.message);
  page.on("response", onResponse);
  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  return async () => {
    page.off("response", onResponse);
    page.off("console", onConsole);
    page.off("pageerror", onPageError);
    await Promise.all([...pending]);
    for (const diagnostic of diagnostics) {
      const match = diagnostic.text === authDiagnostic && diagnostic.native &&
        diagnostic.location.lineNumber === 0 && diagnostic.location.columnNumber === 0
        ? probes.findIndex((probe) => probe.url === diagnostic.location.url && Math.abs(probe.time - diagnostic.time) <= 1000)
        : -1;
      if (match >= 0) probes.splice(match, 1);
      else errors.push(diagnostic.text);
    }
  };
}
export const test = base.extend({
  browserErrors: [
    async ({ page }, use) => {
      const errors = [];
      const finish = collectBrowserErrors(page, errors);
      try {
        await use(errors);
      } finally {
        await finish();
      }
      expect(errors, "No browser errors are allowed").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
