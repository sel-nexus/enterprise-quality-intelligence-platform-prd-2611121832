import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { collectBrowserErrors } from "../e2e/fixtures.js";
import { e2eEnvironment } from "../scripts/start-e2e.js";
const url = "http://127.0.0.1:5173/api/v1/auth/me";
const text = "Failed to load resource: the server responded with a status of 401 (Unauthorized)";
function fixture() {
  const page = new EventEmitter(); page.url = () => "http://127.0.0.1:5173/login";
  const errors = []; let time = 0;
  return { page, errors, finish: collectBrowserErrors(page, errors, () => time), tick: () => { time += 1001; } };
}
function response(overrides = {}) {
  return { url: () => url, status: () => 401, request: () => ({ method: () => "GET", resourceType: () => "fetch", allHeaders: async () => ({}) }), json: async () => ({ error: { code: "SESSION_REQUIRED", message: "Sign in to continue." } }), ...overrides };
}
function diagnostic(overrides = {}) {
  return { type: () => "error", text: () => text, location: () => ({ url, lineNumber: 0, columnNumber: 0 }), args: () => [], ...overrides };
}
test("matches one verified diagnostic per probe in either event order", async () => {
  for (const order of [true, false]) {
    const f = fixture();
    if (order) f.page.emit("console", diagnostic());
    f.page.emit("response", response());
    if (!order) f.page.emit("console", diagnostic());
    f.page.emit("console", diagnostic());
    await f.finish(); assert.deepEqual(f.errors, [text]);
    assert.equal(f.page.listenerCount("console"), 0);
  }
});
test("never suppresses unverified, authenticated, wrong method/status/origin/body responses", async () => {
  const variants = [null, response({ status: () => 403 }), response({ url: () => url + "?x=1" }), response({ url: () => url.replace("5173", "5174") }), response({ json: async () => ({ error: { code: "SESSION_EXPIRED" } }) }), response({ json: async () => { throw new Error("gone"); } })];
  for (const headers of [{ cookie: "session=present" }, { authorization: "Bearer present" }]) variants.push(response({ request: () => ({ method: () => "GET", resourceType: () => "fetch", allHeaders: async () => headers }) }));
  variants.push(response({ request: () => ({ method: () => "POST", resourceType: () => "fetch", allHeaders: async () => ({}) }) }));
  for (const r of variants) { const f = fixture(); if (r) f.page.emit("response", r); f.page.emit("console", diagnostic()); await f.finish(); assert.deepEqual(f.errors, [text]); }
});
test("retains other console errors, script locations, arguments, stale occurrences and page errors", async () => {
  const variants = [diagnostic({ text: () => "other error" }), diagnostic({ location: () => ({ url: url + "/other", lineNumber: 0, columnNumber: 0 }) }), diagnostic({ location: () => ({ url, lineNumber: 1, columnNumber: 0 }) }), diagnostic({ args: () => [{}] })];
  for (const d of variants) { const f = fixture(); f.page.emit("response", response()); f.page.emit("console", d); f.page.emit("pageerror", new Error("uncaught")); await f.finish(); assert.deepEqual(f.errors, ["uncaught", d.text()]); }
  const f = fixture(); f.page.emit("response", response()); f.tick(); f.page.emit("console", diagnostic()); await f.finish(); assert.deepEqual(f.errors, [text]);
});
/** Run a synchronous case with explicit configuration and restore all parent env changes. */
function withE2eEnvironment(overrides, run) {
  const original = { ...process.env };
  try {
    Object.assign(process.env, {
      E2E_BASE_URL: "http://127.0.0.1:6101",
      API_PROXY_TARGET: "http://127.0.0.1:6102",
      FRONTEND_PORT: "6101",
      PORT: "6102",
      NODE_ENV: "development",
      // Vite records .env NODE_ENV here unless already initialized.
      VITE_USER_NODE_ENV: "development",
      CORS_ORIGINS: "http://localhost:6100",
      ...overrides,
    });
    return run();
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!Object.hasOwn(original, key)) delete process.env[key];
    }
    Object.assign(process.env, original);
  }
}

const invalidUrlError = { name: "TypeError", code: "ERR_INVALID_URL", message: "Invalid URL" };
const localHttpError = { name: "Error", message: "Runner-owned startup requires local HTTP URLs." };
const portError = { name: "Error", message: "E2E_BASE_URL / FRONTEND_PORT and API_PROXY_TARGET / PORT must agree." };
const environmentRejections = [
  ["missing frontend URL (empty exported value)", { E2E_BASE_URL: "" }, invalidUrlError],
  ["missing API URL (empty exported value)", { API_PROXY_TARGET: "" }, invalidUrlError],
  ["malformed frontend URL", { E2E_BASE_URL: "not-a-url" }, invalidUrlError],
  ["malformed API URL", { API_PROXY_TARGET: "not-a-url" }, invalidUrlError],
  ["HTTPS frontend", { E2E_BASE_URL: "https://127.0.0.1:6101" }, localHttpError],
  ["HTTPS API", { API_PROXY_TARGET: "https://localhost:6102" }, localHttpError],
  ["nonlocal frontend", { E2E_BASE_URL: "http://example.com:6101" }, localHttpError],
  ["nonlocal API", { API_PROXY_TARGET: "http://example.com:6102" }, localHttpError],
  ["non-loopback frontend IP", { E2E_BASE_URL: "http://192.0.2.1:6101" }, localHttpError],
  ["non-loopback API IP", { API_PROXY_TARGET: "http://192.0.2.1:6102" }, localHttpError],
  ["frontend URL port disagreement", { E2E_BASE_URL: "http://localhost:6103" }, portError],
  ["API URL port disagreement", { API_PROXY_TARGET: "http://localhost:6103" }, portError],
  ["frontend exported port disagreement", { FRONTEND_PORT: "6103" }, portError],
  ["API exported port disagreement", { PORT: "6103" }, portError],
  ["production environment", { NODE_ENV: "production" }, { name: "Error", message: "Do not run E2E startup against production." }],
];
for (const [name, overrides, expected] of environmentRejections) {
  test(`runner environment rejects ${name} with the precise error`, () => {
    withE2eEnvironment(overrides, () => {
      const parent = { ...process.env };
      assert.throws(() => e2eEnvironment(), expected);
      for (const key of new Set([...Object.keys(parent), ...Object.keys(process.env)])) {
        assert.ok(process.env[key] === parent[key], `Parent environment changed: ${key}`);
      }
    });
  });
}

for (const [name, host, frontendPort, apiPort] of [
  ["localhost", "localhost", "6101", "6102"],
  ["IPv4 loopback", "127.0.0.1", "6101", "6102"],
  ["IPv6 loopback", "[::1]", "6101", "6102"],
  ["implicit HTTP port", "localhost", "80", "80"],
]) {
  test(`runner environment accepts ${name} and preserves exported configuration precedence`, () => {
    const base = `http://${host}${frontendPort === "80" ? "" : `:${frontendPort}`}`;
    const api = `http://${host}${apiPort === "80" ? "" : `:${apiPort}`}`;
    const overrides = { E2E_BASE_URL: base, API_PROXY_TARGET: api, FRONTEND_PORT: frontendPort, PORT: apiPort, NODE_ENV: "test", TMPDIR: "/exported-temp" };
    withE2eEnvironment(overrides, () => {
      const parent = { ...process.env };
      const env = e2eEnvironment();
      for (const [key, value] of Object.entries(overrides)) assert.equal(env[key], value);
      assert.equal(env.CORS_ORIGINS, `http://localhost:6100,${base}`);
      for (const key of new Set([...Object.keys(parent), ...Object.keys(process.env)])) {
        assert.ok(process.env[key] === parent[key], `Parent environment changed: ${key}`);
      }
    });
  });
}

test("child TMPDIR is short on Linux, respects explicit override and leaves parent untouched", () => withE2eEnvironment({}, () => {
  const original = process.env.TMPDIR;
  try {
    delete process.env.TMPDIR;
    const env = e2eEnvironment();
    if (process.platform === "linux") assert.equal(env.TMPDIR, "/tmp");
    assert.equal(process.env.TMPDIR, undefined);
    process.env.TMPDIR = "/explicit-temp";
    assert.equal(e2eEnvironment().TMPDIR, "/explicit-temp");
  } finally { if (original === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = original; }
}));
