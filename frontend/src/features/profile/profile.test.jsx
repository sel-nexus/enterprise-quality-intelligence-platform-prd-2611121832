/** Test personal workflows, persisted-response rendering and recoverable UI failures. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ProfilePage from "./ProfilePage";
import { listApplications } from "../applications/client";
import * as client from "./client";
vi.mock("./client");
vi.mock("../applications/client", () => ({
  listApplications: vi.fn(async () => ({ items: [] })),
}));
vi.mock("../../context/SessionContext", () => ({
  useSession: () => ({
    session: {
      user: { id: "own", name: "Own Name", role: "Read Only User" },
      scopes: [],
    },
    loading: false,
    updateProfile: vi.fn(),
  }),
}));
const workspace = {
  preferences: {
    version: 1,
    defaultLandingPage: "/overview",
    dashboard: { view: "quality", density: "comfortable", showInsights: true },
    ai: { enabled: true, verbosity: "concise" },
    notifications: { showBell: true },
    favoriteApplicationIds: [],
    favoriteSegmentIds: [],
    savedFilters: [],
  },
  save: vi.fn(),
  reload: vi.fn(),
};
vi.mock("../../context/WorkspaceContext", () => ({
  useWorkspace: () => workspace,
}));
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
const own = {
  id: "own",
  name: "Own Name",
  email: "own@eqip.example",
  role: "Read Only User",
  contactEmail: "",
  contactPhone: "",
  version: 1,
};
beforeEach(() => {
  vi.resetAllMocks();
  listApplications.mockResolvedValue({ items: [] });
  client.profile.mockResolvedValue(own);
  client.bookmarks.mockResolvedValue({ items: [] });
  workspace.save.mockResolvedValue(workspace.preferences);
});
function mount() {
  return render(
    <MemoryRouter>
      <ProfilePage />
    </MemoryRouter>,
  );
}
describe("personal profile workflows", () => {
  it.each(["profile", "bookmarks"])(
    "does not launch applications when pending %s resolves after unmount",
    async (pending) => {
      let finish;
      client[pending].mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const view = mount();
      await waitFor(() => expect(client[pending]).toHaveBeenCalled());
      const signal =
        pending === "profile"
          ? client.profile.mock.calls[0][0]
          : client.bookmarks.mock.calls[0][1];
      view.unmount();
      expect(signal.aborted).toBe(true);
      await act(async () =>
        finish(pending === "profile" ? own : { items: [] }),
      );
      expect(listApplications).not.toHaveBeenCalled();
    },
  );
  it("aborts an in-flight application read on unmount", async () => {
    let finish;
    listApplications.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = mount();
    await waitFor(() => expect(listApplications).toHaveBeenCalled());
    const signal = listApplications.mock.calls[0][1];
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () =>
      finish({ items: [{ id: "late", name: "Late app" }] }),
    );
    expect(screen.queryByText("Late app")).toBeNull();
  });
  it("saves own editable fields and renders server confirmation", async () => {
    client.saveProfile.mockResolvedValue({
      ...own,
      name: "Changed",
      version: 2,
    });
    mount();
    await screen.findByDisplayValue("Own Name");
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Changed");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByText("Saved on the server.");
    expect(client.saveProfile.mock.calls[0][0]).toEqual({
      version: 1,
      name: "Changed",
      contactEmail: "",
      contactPhone: "",
    });
    expect(screen.queryByLabelText("Role")).toBeNull();
  });
  it("saves dashboard AI notification and landing settings through the backend", async () => {
    mount();
    await screen.findByDisplayValue("Own Name");
    await userEvent.selectOptions(
      screen.getByLabelText("Default landing page"),
      "/profile",
    );
    await userEvent.selectOptions(
      screen.getByLabelText("Dashboard view"),
      "adoption",
    );
    await userEvent.click(screen.getByLabelText("Show notification bell"));
    await userEvent.click(
      screen.getByRole("button", { name: "Save preferences" }),
    );
    await screen.findByText("Saved on the server.");
    expect(workspace.save.mock.calls[0][0]).toMatchObject({
      defaultLandingPage: "/profile",
      dashboard: { view: "adoption" },
      notifications: { showBell: false },
    });
  });
  it("renders saved back/reload links and deletes only the selected owned bookmark", async () => {
    client.bookmarks
      .mockResolvedValueOnce({
        items: [
          {
            id: "owned",
            name: "Claims view",
            path: "/overview?q=claims",
            version: 3,
          },
        ],
      })
      .mockResolvedValue({ items: [] });
    client.removeBookmark.mockResolvedValue(null);
    mount();
    expect(
      (await screen.findByRole("link", { name: "Claims view" })).getAttribute(
        "href",
      ),
    ).toBe("/overview?q=claims");
    await userEvent.click(
      screen.getByRole("button", { name: "Delete bookmark Claims view" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Claims view" })).toBeNull(),
    );
    expect(client.removeBookmark.mock.calls[0]).toEqual(["owned", 3]);
  });
  it.each([409, 403, 500])(
    "keeps draft and reports save error %s",
    async (status) => {
      client.saveProfile.mockRejectedValue(
        Object.assign(new Error("Server unavailable"), { status }),
      );
      mount();
      await screen.findByDisplayValue("Own Name");
      await userEvent.click(
        screen.getByRole("button", { name: "Save profile" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        status === 409 ? "Reload" : "Server unavailable",
      );
      expect(screen.getByLabelText("Name")).toHaveValue("Own Name");
    },
  );
  it("reports load failure and retries successfully", async () => {
    client.profile.mockRejectedValueOnce(new Error("Cannot reach server"));
    mount();
    await screen.findByRole("alert");
    await userEvent.click(
      screen.getByRole("button", { name: "Reload profile and preferences" }),
    );
    await screen.findByDisplayValue("Own Name");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("reload resets edited fields to server state", async () => {
    mount();
    await screen.findByDisplayValue("Own Name");
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Unsaved");
    client.profile.mockResolvedValue({ ...own, name: "Server refresh" });
    await userEvent.click(
      screen.getByRole("button", { name: "Reload profile and preferences" }),
    );
    await screen.findByDisplayValue("Server refresh");
  });
  it("pages application favorites beyond the first 100 and saves a later selection", async () => {
    listApplications
      .mockResolvedValueOnce({
        items: [{ id: "first", name: "First app" }],
        total: 101,
      })
      .mockResolvedValue({
        items: [{ id: "later", name: "Later app" }],
        total: 101,
      });
    mount();
    await screen.findByLabelText("First app");
    await userEvent.click(
      screen.getByRole("button", { name: "Next applications" }),
    );
    await userEvent.click(await screen.findByLabelText("Later app"));
    await userEvent.click(
      screen.getByRole("button", { name: "Save preferences" }),
    );
    await waitFor(() =>
      expect(workspace.save).toHaveBeenCalledWith(
        expect.objectContaining({ favoriteApplicationIds: ["later"] }),
      ),
    );
  });
});
