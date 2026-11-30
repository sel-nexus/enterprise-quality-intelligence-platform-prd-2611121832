/** Verify the integrations client uses the real shared HTTP serializer and error boundary. */
import { afterEach, expect, it, vi } from "vitest";
import * as client from "./client";
import { setCsrfToken } from "../../api/http";
afterEach(() => { vi.unstubAllGlobals(); setCsrfToken(null); });
it.each([
  [() => client.list({ q: "Work day", sort: "errorCount", direction: "desc", status: "" }), "/integrations?q=Work+day&sort=errorCount&direction=desc", "GET", undefined],
  [() => client.detail("id"), "/integrations/id", "GET", undefined],
  [() => client.history("id", { sort: "status", direction: "asc" }), "/integrations/id/history?sort=status&direction=asc", "GET", undefined],
  [() => client.configure("id", { version: 2, retryLimit: 0 }), "/integrations/id", "PATCH", { version: 2, retryLimit: 0 }],
  [() => client.sync("id", 2), "/integrations/id/sync", "POST", { version: 2 }],
  [() => client.notifications({ channel: "Email" }), "/notifications?channel=Email", "GET", undefined],
  [() => client.readState({ id: "n", version: 1, read: true }), "/notifications", "PATCH", { id: "n", version: 1, read: true }],
  [() => client.preferences(), "/notification-preferences", "GET", undefined],
  [() => client.savePreferences({ version: 1, channels: [], triggers: [] }), "/notification-preferences", "PATCH", { version: 1, channels: [], triggers: [] }],
])("serializes operation %# with cookies and mutation proof", async (operation, path, method, body) => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ persisted: true }) });
  vi.stubGlobal("fetch", fetch); setCsrfToken("proof");
  expect(await operation()).toEqual({ persisted: true });
  expect(fetch.mock.calls[0][0]).toBe(`/api/v1${path}`);
  expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: "include", method });
  if (body) {
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(body);
    expect(fetch.mock.calls[0][1].headers["X-CSRF-Token"]).toBe("proof");
  }
});
it.each([403, 404, 409, 422, 500])("preserves safe HTTP %s failure for UI recovery", async status => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({ error: { message: "Safe failure", fields: { version: ["Reload"] } } }) }));
  await expect(client.sync("id", 1)).rejects.toMatchObject({ message: "Safe failure", status, fields: { version: ["Reload"] } });
});
it("returns an actionable network failure rather than a false successful sync", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  await expect(client.sync("id", 1)).rejects.toThrow("Cannot reach EQIP");
});
