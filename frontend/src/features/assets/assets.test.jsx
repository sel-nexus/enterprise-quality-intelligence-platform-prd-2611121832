/** Exercise asset navigation, full forms, backend-client contracts and async failures. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AssetWorkspace } from "./AssetsPage";
import * as client from "./client";
import * as applications from "../applications/client";
vi.mock("../applications/client");
const session = {
  user: { name: "Admin", role: "Platform Administrator" },
  csrfToken: "csrf-proof",
  permissions: ["View", "Create", "Edit", "Delete"].map((permission) => ({
    resource: "applications",
    permission,
  })),
  scopes: [],
};
const row = {
  kind: "apis",
  id: "api-id",
  name: "Claims API",
  code: "API-1",
  applicationId: "app-id",
  type: "API",
  protocol: "REST",
  endpoint: "https://simulation.example/api",
  ownerId: "user-id",
  status: "Active",
  version: 1,
  updatedAt: "2026-01-01T00:00:00Z",
};
/** Render with one router and injected non-secret session projection. */
function page(query = "kind=apis", user = session) {
  render(
    <MemoryRouter
      initialEntries={[`/application-assets?${query}`]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AssetWorkspace session={user} />
    </MemoryRouter>,
  );
}
beforeEach(() => {
  vi.spyOn(client, "getAsset").mockResolvedValue(row);
  applications.listApplications.mockResolvedValue({
    items: [{ id: "app-id", name: "Claims", segmentId: "segment" }],
  });
  applications.listSegments.mockResolvedValue({
    items: [{ id: "segment", name: "Insurance" }],
  });
});
afterEach(() => vi.restoreAllMocks());
describe("asset workspace", () => {
  it("fetches shareable detail outside a filtered page and preserves it across pagination", async () => {
    vi.spyOn(client, "listAssets").mockResolvedValue({ items: [], total: 40, page: 2, pageSize: 20 });
    page("kind=apis&q=does-not-match&page=2&detail=api-id");
    expect(await screen.findByRole("heading", { name: "Claims API" })).toBeInTheDocument();
    expect(screen.getByText(/No assets match/)).toBeInTheDocument();
    expect(client.getAsset).toHaveBeenCalledWith("apis", "api-id", expect.any(AbortSignal));
    await userEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByRole("heading", { name: "Claims API" })).toBeInTheDocument();
  });
  it.each([403, 404])("shows detail %s without stale maintenance and retries independently", async (status) => {
    vi.spyOn(client, "listAssets").mockResolvedValue({ items: [row], total: 1, page: 1, pageSize: 20 });
    client.getAsset.mockRejectedValueOnce(Object.assign(new Error(status === 403 ? "Asset scope access denied." : "Asset not found."), { status }));
    page("kind=apis&detail=api-id");
    expect(await screen.findByRole("button", { name: "Reload detail" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit asset" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reload detail" }));
    expect(await screen.findByRole("button", { name: "Edit asset" })).toBeInTheDocument();
  });

  it("shows loading, persisted detail, edits and requeries saved data", async () => {
    let resolve;
    vi.spyOn(client, "listAssets")
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      )
      .mockResolvedValue({
        items: [{ ...row, name: "Updated API", version: 2 }],
        total: 1,
        page: 1,
        pageSize: 20,
      });
    vi.spyOn(client, "patchAsset").mockImplementation(async () => {
      client.getAsset.mockResolvedValue({ ...row, name: "Updated API", version: 2 });
      return { ...row, version: 2 };
    });
    page("kind=apis&detail=api-id");
    expect(screen.getByText("Loading assets…")).toBeInTheDocument();
    resolve({ items: [row], total: 1, page: 1, pageSize: 20 });
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit asset" }),
    );
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Updated API");
    await userEvent.click(screen.getByRole("button", { name: "Save asset" }));
    expect(await screen.findByText("Asset saved.")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "Updated API" }),
    ).toBeInTheDocument();
  });
  it.each(["technologies", "contacts", "dependencies", "apis"])(
    "submits complete %s create fields and announces success",
    async (kind) => {
      vi.spyOn(client, "listAssets").mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
      });
      let submitted;
      vi.spyOn(client, "createAsset").mockImplementation(
        async (_kind, body) => {
          submitted = body;
          return { id: "created", ...body };
        },
      );
      page(`kind=${kind}&applicationId=app-id`);
      await userEvent.click(
        await screen.findByRole("button", { name: "Create asset" }),
      );
      const values =
        kind === "apis"
          ? {
              Name: "New API",
              Code: "NEW-API",
              "Owner user ID": "user-id",
              "Endpoint (simulation reference)":
                "https://simulation.example/api",
            }
          : kind === "technologies"
            ? { Name: "React", "Technology version": "19", Framework: "React" }
            : kind === "contacts"
              ? {
                  Name: "Jordan",
                  Role: "QE",
                  Email: "jordan@eqip.example",
                  Phone: "+1 555 0100",
                }
              : {
                  "Target application ID": "target-id",
                  Description: "Runtime dependency",
                };
      for (const [label, value] of Object.entries(values))
        await userEvent.type(screen.getByLabelText(label), value);
      await userEvent.click(screen.getByRole("button", { name: "Save asset" }));
      expect(await screen.findByText("Asset saved.")).toBeInTheDocument();
      expect(submitted.kind).toBe(kind);
      if (kind === "contacts" || kind === "technologies")
        expect(submitted.applicationIds).toEqual(["app-id"]);
      if (kind === "contacts") expect(submitted.userId).toBeNull();
    },
  );
  it("preserves rejected edits, associates field errors and reloads after conflicts", async () => {
    vi.spyOn(client, "listAssets").mockResolvedValue({
      items: [row],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    vi.spyOn(client, "patchAsset")
      .mockRejectedValueOnce(
        Object.assign(new Error("Invalid owner"), {
          status: 422,
          fields: { ownerId: ["Owner is not assigned"] },
        }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error("Stale"), { status: 409 }),
      );
    page("kind=apis&detail=api-id");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit asset" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save asset" }));
    expect(
      await screen.findByText("Owner is not assigned"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Owner user ID")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save asset" }));
    expect(await screen.findByText(/Conflict: reload/)).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Claims API");
    await userEvent.click(
      screen.getByRole("button", { name: "Reload assets" }),
    );
    expect(
      await screen.findByRole("button", { name: "Edit asset" }),
    ).toBeInTheDocument();
  });
  it("confirms deletion, handles relation denial and then requeries empty state", async () => {
    vi.spyOn(client, "listAssets").mockResolvedValue({
      items: [row],
      total: 1,
      page: 1,
      pageSize: 20,
    });
    vi.spyOn(client, "deleteAsset")
      .mockRejectedValueOnce(
        Object.assign(new Error("Related"), { status: 409 }),
      )
      .mockImplementationOnce(async () => {
        client.listAssets.mockResolvedValue({
          items: [],
          total: 0,
          page: 1,
          pageSize: 20,
        });
      });
    page("kind=apis&detail=api-id");
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete asset" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Keep asset" }));
    expect(
      screen.queryByRole("button", { name: "Confirm delete" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete asset" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm delete" }),
    );
    expect(await screen.findByText(/Conflict: reload/)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm delete" }),
    );
    expect(await screen.findByText("Asset deleted.")).toBeInTheDocument();
    expect(await screen.findByText(/No assets match/)).toBeInTheDocument();
  });
  it("navigates tabs, search, filters, pages and hides reader maintenance actions", async () => {
    vi.spyOn(client, "listAssets").mockResolvedValue({
      items: [row],
      total: 2,
      page: 1,
      pageSize: 1,
    });
    page();
    await screen.findByText("Claims API");
    await userEvent.type(screen.getByLabelText("Search assets"), "Claims");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(client.listAssets.mock.calls.at(-1)[1].q).toBe("Claims"),
    );
    await userEvent.selectOptions(
      screen.getByLabelText("Application"),
      "app-id",
    );
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(client.listAssets.mock.calls.at(-1)[1].page).toBe("2"),
    );
    await userEvent.click(
      screen.getByRole("link", { name: "Technologies & Frameworks" }),
    );
    await waitFor(() =>
      expect(client.listAssets.mock.calls.at(-1)[0]).toBe("technologies"),
    );
  });
  it("shows retryable transport errors and reader empty scope", async () => {
    vi.spyOn(client, "listAssets")
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
    page("kind=apis", {
      ...session,
      user: { name: "Reader", role: "Read Only User" },
      permissions: [],
      scopes: [],
    });
    expect(await screen.findByText("Offline")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Reload assets" }),
    );
    expect(await screen.findByText(/No assets match/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create asset" }),
    ).not.toBeInTheDocument();
  });
});
describe("asset HTTP client", () => {
  it("accepts only 204 deletion success and exposes denied/network errors", async () => {
    vi.spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Related" } }), {
          status: 409,
        }),
      )
      .mockRejectedValueOnce(new Error("network"));
    await expect(
      client.deleteAsset("apis", "id", 1, "csrf"),
    ).resolves.toBeUndefined();
    await expect(
      client.deleteAsset("apis", "id", 1, "csrf"),
    ).rejects.toMatchObject({ status: 409, message: "Related" });
    await expect(client.deleteAsset("apis", "id", 1, "csrf")).rejects.toThrow(
      "Cannot reach EQIP",
    );
  });
});
