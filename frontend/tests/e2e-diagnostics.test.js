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
test("child TMPDIR is short on Linux, respects explicit override and leaves parent untouched", () => {
  const original = process.env.TMPDIR;
  try {
    delete process.env.TMPDIR;
    const env = e2eEnvironment();
    if (process.platform === "linux") assert.equal(env.TMPDIR, "/tmp");
    assert.equal(process.env.TMPDIR, undefined);
    process.env.TMPDIR = "/explicit-temp";
    assert.equal(e2eEnvironment().TMPDIR, "/explicit-temp");
  } finally { if (original === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = original; }
});
