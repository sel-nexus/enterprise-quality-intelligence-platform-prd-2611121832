/** Verify the scenario detail URL and credentialed HTTP error boundary. */
import { afterEach, it, expect, vi } from "vitest";
import { scenarioDetail } from "./client";
afterEach(() => vi.unstubAllGlobals());
it("fetches a detail URL independently of inventory pagination", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue({
      ok: true,
      json: async () => ({ id: "old", version: 3 }),
    });
  vi.stubGlobal("fetch", fetch);
  expect(await scenarioDetail("old")).toEqual({ id: "old", version: 3 });
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining("/capacity/scenarios/old"),
    expect.objectContaining({ method: "GET", credentials: "include" }),
  );
});
it.each([404, 403])(
  "preserves detail HTTP %s for the page error state",
  async (status) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue({
          ok: false,
          status,
          json: async () => ({ error: { message: "Scenario unavailable" } }),
        }),
    );
    await expect(scenarioDetail("hidden")).rejects.toMatchObject({
      status,
      message: "Scenario unavailable",
    });
  },
);
