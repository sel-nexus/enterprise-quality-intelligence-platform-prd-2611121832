/** Bounded negative-case diagnostics; all other native, console and page errors fail. */
import { test as base, expect } from "@playwright/test";
const negativeReasons = { 403: "Forbidden", 404: "Not Found", 409: "Conflict", 422: "Unprocessable Entity" };
const authDiagnostic = "Failed to load resource: the server responded with a status of 401 (Unauthorized)";

/** Collect errors, consuming one native diagnostic per verified unauthenticated auth probe.
 * Notes: Pair by exact same-origin URL, native location and nearby occurrence in either event order.
 * Only explicit case-local endpoint/status/code/message matches may exempt negative HTTP diagnostics.
 * Application console logs and page errors are never exempt.
 */
export function collectBrowserErrors(page, errors, expectedHttpErrors = [], now = Date.now) {
  const probes = [];
  const diagnostics = [];
  const pending = new Set();
  const onResponse = (response) => {
    const request = response.request();
    const url = new URL(response.url());
    const time = now();
    const authProbe = request.method() === "GET" && response.status() === 401 &&
      url.href === new URL("/api/v1/auth/me", page.url()).href;
    const expected = expectedHttpErrors.find((item) => Object.hasOwn(negativeReasons, item.status) && item.remaining > 0 &&
      request.method() === item.method && response.status() === item.status &&
      url.href === new URL(item.path, page.url()).href);
    if ((!authProbe && !expected) || !["fetch", "xhr"].includes(request.resourceType())) return;
    const task = Promise.resolve().then(() => request.allHeaders()).then(async (headers) => {
      const body = await response.json();
      if (authProbe && !headers.cookie && !headers.authorization &&
          body?.error?.code === "SESSION_REQUIRED" && body.error.message === "Sign in to continue.")
        probes.push({ url: url.href, time, text: authDiagnostic });
      else if (expected && expected.remaining > 0 && body?.error?.code === expected.code &&
          body.error.message === expected.message) {
        expected.remaining -= 1;
        probes.push({ url: url.href, time, text: expected.diagnostic });
      }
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
  let finished;
  return () => finished ??= (async () => {
    page.off("response", onResponse);
    page.off("console", onConsole);
    page.off("pageerror", onPageError);
    await Promise.all([...pending]);
    for (const diagnostic of diagnostics) {
      const match = diagnostic.native &&
        diagnostic.location.lineNumber === 0 && diagnostic.location.columnNumber === 0
        ? probes.findIndex((probe) => probe.text === diagnostic.text && probe.url === diagnostic.location.url && Math.abs(probe.time - diagnostic.time) <= 1000)
        : -1;
      if (match >= 0) probes.splice(match, 1);
      else errors.push(diagnostic.text);
    }
  })();
}
/** Register one exact negative response; never allow a whole status class. */
export function expectHttpDiagnostic(expected, path, method, status, code, message, count = 1) {
  const reason = negativeReasons[status];
  if (!Object.hasOwn(negativeReasons, status))
    throw new RangeError("Only negative HTTP statuses 403, 404, 409 and 422 may be registered");
  if (!Number.isInteger(count) || count < 1)
    throw new RangeError("Diagnostic count must be a positive integer");
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") ||
      typeof method !== "string" || !/^[A-Z]+$/.test(method) ||
      typeof code !== "string" || !code || typeof message !== "string" || !message)
    throw new TypeError("An exact local path, method, error code and message are required");
  expected.push({ path, method, status, code, message, remaining: count,
    diagnostic: `Failed to load resource: the server responded with a status of ${status} (${reason})` });
}
export const test = base.extend({
  expectedHttpErrors: async ({}, use) => { await use([]); },
  browserErrors: [
    async ({ page, expectedHttpErrors }, use) => {
      const errors = [];
      const finish = collectBrowserErrors(page, errors, expectedHttpErrors);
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
