/** Exercise bounded diagnostic matching without launching a browser. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { collectBrowserErrors, expectHttpDiagnostic } from "../e2e/bounded-diagnostics.js";

const origin = "http://127.0.0.1:5173";
const path = "/api/v1/agents/missing";
const url = origin + path;
const text = "Failed to load resource: the server responded with a status of 404 (Not Found)";

/** Create a page event source with a controlled occurrence clock. */
function fixture(count = 1, expectedOverride) {
  const page = new EventEmitter();
  page.url = () => origin + "/agents";
  const expected = expectedOverride ?? [];
  if (!expectedOverride) expectHttpDiagnostic(expected, path, "GET", 404, "NOT_FOUND", "Agent not found", count);
  const errors = [];
  let time = 0;
  return { page, errors, expected, finish: collectBrowserErrors(page, errors, expected, () => time), tick: (amount = 1001) => { time += amount; } };
}

/** Supply response and request fields independently to verify fail-closed matching. */
function response(overrides = {}) {
  const { method = "GET", resource = "fetch", headers = {}, allHeaders, ...fields } = overrides;
  return {
    url: () => url,
    status: () => 404,
    request: () => ({ method: () => method, resourceType: () => resource, allHeaders: allHeaders ?? (async () => headers) }),
    json: async () => ({ error: { code: "NOT_FOUND", message: "Agent not found" } }),
    ...fields,
  };
}

/** Supply native Chromium error metadata unless a test overrides it. */
function diagnostic(overrides = {}) {
  return { type: () => "error", text: () => text, location: () => ({ url, lineNumber: 0, columnNumber: 0 }), args: () => [], ...overrides };
}

for (const consoleFirst of [true, false]) {
  test(`pairs exact verified response in ${consoleFirst ? "console-first" : "response-first"} order once`, async () => {
    const f = fixture();
    if (consoleFirst) f.page.emit("console", diagnostic());
    f.page.emit("response", response());
    if (!consoleFirst) f.page.emit("console", diagnostic());
    f.page.emit("console", diagnostic());
    await f.finish();
    assert.deepEqual(f.errors, [text]);
    assert.equal(f.expected[0].remaining, 0);
  });
}

const responseVariants = [
  ["absent response", null],
  ["wrong path", response({ url: () => url + "/other" })],
  ["query mismatch", response({ url: () => url + "?x=1" })],
  ["wrong origin", response({ url: () => url.replace("5173", "5174") })],
  ["wrong method", response({ method: "POST" })],
  ["wrong status", response({ status: () => 403 })],
  ["server error", response({ status: () => 500 })],
  ["wrong code", response({ json: async () => ({ error: { code: "OTHER", message: "Agent not found" } }) })],
  ["wrong message", response({ json: async () => ({ error: { code: "NOT_FOUND", message: "other" } }) })],
  ["missing body", response({ json: async () => null })],
  ["missing error", response({ json: async () => ({}) })],
  ["document resource", response({ resource: "document" })],
  ["image resource", response({ resource: "image" })],
  ["unreadable headers", response({ allHeaders: async () => { throw new Error("unreadable"); } })],
  ["synchronously unreadable headers", response({ allHeaders: () => { throw new Error("unreadable"); } })],
  ["unreadable body", response({ json: async () => { throw new Error("unreadable"); } })],
];
for (const [name, r] of responseVariants) {
  test(`retains diagnostic for ${name}`, async () => {
    const f = fixture();
    if (r) f.page.emit("response", r);
    f.page.emit("console", diagnostic());
    await f.finish();
    assert.deepEqual(f.errors, [text]);
    assert.equal(f.expected[0].remaining, 1);
  });
}

test("accepts authenticated exact negatives and xhr, not just fetch", async () => {
  const f = fixture();
  f.page.emit("response", response({ resource: "xhr", headers: { cookie: "session=present", authorization: "Bearer present" } }));
  f.page.emit("console", diagnostic());
  await f.finish();
  assert.deepEqual(f.errors, []);
});

for (const [name, d] of [
  ["other text", diagnostic({ text: () => "application failure" })],
  ["wrong location URL", diagnostic({ location: () => ({ url: url + "?other", lineNumber: 0, columnNumber: 0 }) })],
  ["script line", diagnostic({ location: () => ({ url, lineNumber: 1, columnNumber: 0 }) })],
  ["script column", diagnostic({ location: () => ({ url, lineNumber: 0, columnNumber: 1 }) })],
  ["application arguments", diagnostic({ args: () => [{}] })],
]) {
  test(`retains ${name} and page errors`, async () => {
    const f = fixture();
    f.page.emit("response", response());
    f.page.emit("console", d);
    f.page.emit("pageerror", new Error("uncaught"));
    await f.finish();
    assert.deepEqual(f.errors, ["uncaught", d.text()]);
  });
}

for (const consoleFirst of [true, false]) {
  for (const delay of [1000, 1001]) {
    test(`time bound ${delay}ms in ${consoleFirst ? "console-first" : "response-first"} order`, async () => {
      const f = fixture();
      f.page.emit(consoleFirst ? "console" : "response", consoleFirst ? diagnostic() : response());
      f.tick(delay);
      f.page.emit(consoleFirst ? "response" : "console", consoleFirst ? response() : diagnostic());
      await f.finish();
      assert.deepEqual(f.errors, delay === 1000 ? [] : [text]);
    });
  }
}

test("count bounds concurrent duplicate responses and diagnostics one-for-one", async () => {
  const f = fixture(2);
  for (let i = 0; i < 3; i++) f.page.emit("response", response());
  for (let i = 0; i < 3; i++) f.page.emit("console", diagnostic());
  await f.finish();
  assert.deepEqual(f.errors, [text]);
  assert.equal(f.expected[0].remaining, 0);
});

test("extra responses cannot consume more than the registered count", async () => {
  const f = fixture();
  f.page.emit("response", response());
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  f.page.emit("response", response());
  f.page.emit("console", diagnostic());
  f.page.emit("console", diagnostic());
  await f.finish();
  assert.deepEqual(f.errors, [text]);
});

test("ignores non-error console events and allows unused verified responses", async () => {
  const f = fixture();
  f.page.emit("console", diagnostic({ type: () => "warning" }));
  f.page.emit("response", response());
  await f.finish();
  assert.deepEqual(f.errors, []);
});

test("finish waits for pending verification, removes only its listeners and is idempotent", async () => {
  const f = fixture();
  let resolveBody;
  const body = new Promise((resolve) => { resolveBody = resolve; });
  const external = () => {};
  for (const event of ["response", "console", "pageerror"]) f.page.on(event, external);
  f.page.emit("response", response({ json: () => body }));
  f.page.emit("console", diagnostic());
  f.page.emit("console", diagnostic({ text: () => "retained" }));
  const finishing = f.finish();
  for (const event of ["response", "console", "pageerror"]) assert.deepEqual(f.page.listeners(event), [external]);
  let done = false;
  void finishing.then(() => { done = true; });
  await Promise.resolve();
  assert.equal(done, false);
  resolveBody({ error: { code: "NOT_FOUND", message: "Agent not found" } });
  await finishing;
  await f.finish();
  f.page.emit("console", diagnostic());
  f.page.emit("pageerror", new Error("after cleanup"));
  assert.deepEqual(f.errors, ["retained"]);
});

for (const [status, reason] of [[403, "Forbidden"], [404, "Not Found"], [409, "Conflict"], [422, "Unprocessable Entity"]]) {
  test(`registers and matches only exact allowed negative ${status}`, async () => {
    const expected = [];
    expectHttpDiagnostic(expected, path, "GET", status, "NOT_FOUND", "Agent not found");
    const f = fixture(1, expected);
    const nativeText = `Failed to load resource: the server responded with a status of ${status} (${reason})`;
    assert.equal(expected[0].diagnostic, nativeText);
    f.page.emit("response", response({ status: () => status }));
    f.page.emit("console", diagnostic({ text: () => nativeText }));
    await f.finish();
    assert.deepEqual(f.errors, []);
  });
}

test("rejects all server-error exemptions and non-allowlisted statuses", () => {
  for (const status of [200, 400, 401, 402, 405, 429, ...Array.from({ length: 100 }, (_, i) => 500 + i)]) {
    const expected = [];
    assert.throws(() => expectHttpDiagnostic(expected, path, "GET", status, "CODE", "message"), RangeError);
    assert.deepEqual(expected, []);
  }
});

test("collector refuses a directly supplied server-error exemption", async () => {
  const serverText = "Failed to load resource: the server responded with a status of 500 (Internal Server Error)";
  const expected = [{ path, method: "GET", status: 500, code: "NOT_FOUND", message: "Agent not found", diagnostic: serverText, remaining: 1 }];
  const f = fixture(1, expected);
  f.page.emit("response", response({ status: () => 500 }));
  f.page.emit("console", diagnostic({ text: () => serverText }));
  await f.finish();
  assert.deepEqual(f.errors, [serverText]);
});

test("rejects unbounded counts and incomplete exact registrations without mutation", () => {
  for (const count of [0, -1, 1.5, Infinity, NaN, "1"]) {
    const expected = [];
    assert.throws(() => expectHttpDiagnostic(expected, path, "GET", 404, "CODE", "message", count), RangeError);
    assert.deepEqual(expected, []);
  }
  for (const [p, method, code, message] of [["https://other/api", "GET", "CODE", "message"], ["//other/api", "GET", "CODE", "message"], [null, "GET", "CODE", "message"], [path, "get", "CODE", "message"], [path, null, "CODE", "message"], [path, "GET", "", "message"], [path, "GET", "CODE", ""]]) {
    const expected = [];
    assert.throws(() => expectHttpDiagnostic(expected, p, method, 404, code, message), TypeError);
    assert.deepEqual(expected, []);
  }
});

const authUrl = origin + "/api/v1/auth/me";
const authText = "Failed to load resource: the server responded with a status of 401 (Unauthorized)";
for (const consoleFirst of [true, false]) {
  test(`bounded collector preserves unauthenticated auth exception, order ${consoleFirst}`, async () => {
    const f = fixture();
    const d = diagnostic({ text: () => authText, location: () => ({ url: authUrl, lineNumber: 0, columnNumber: 0 }) });
    if (consoleFirst) f.page.emit("console", d);
    f.page.emit("response", response({ url: () => authUrl, status: () => 401, json: async () => ({ error: { code: "SESSION_REQUIRED", message: "Sign in to continue." } }) }));
    if (!consoleFirst) f.page.emit("console", d);
    f.page.emit("console", d);
    await f.finish();
    assert.deepEqual(f.errors, [authText]);
  });
}
for (const overrides of [{ headers: { cookie: "session=present" } }, { headers: { authorization: "Bearer present" } }, { method: "POST" }, { resource: "document" }, { json: async () => ({ error: { code: "SESSION_EXPIRED", message: "Sign in to continue." } }) }, { json: async () => ({ error: { code: "SESSION_REQUIRED", message: "wrong" } }) }]) {
  test(`bounded collector rejects invalid auth probe ${JSON.stringify(overrides)}`, async () => {
    const f = fixture();
    f.page.emit("response", response({ url: () => authUrl, status: () => 401, json: async () => ({ error: { code: "SESSION_REQUIRED", message: "Sign in to continue." } }), ...overrides }));
    f.page.emit("console", diagnostic({ text: () => authText, location: () => ({ url: authUrl, lineNumber: 0, columnNumber: 0 }) }));
    await f.finish();
    assert.deepEqual(f.errors, [authText]);
  });
}
