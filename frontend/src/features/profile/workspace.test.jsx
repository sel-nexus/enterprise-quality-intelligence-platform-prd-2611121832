/** Verify real providers and shell consumers without live network or browser storage. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { SessionProvider, useSession } from "../../context/SessionContext";
import { WorkspaceProvider } from "../../context/WorkspaceContext";
import { Shell } from "../../layout/Shell";
import ProfilePage from "./ProfilePage";
import * as personal from "./client";
import * as identity from "../identity/client";
import { notifications } from "../integrations/client";
import { listApplications } from "../applications/client";
vi.mock("./client");
vi.mock("../identity/client");
vi.mock("../integrations/client", () => ({ notifications: vi.fn() }));
vi.mock("../applications/client", () => ({ listApplications: vi.fn() }));
const session = {
  user: { id: "own", name: "Original Name", role: "Read Only User" },
  permissions: [],
  scopes: [
    {
      segmentId: "segment",
      segmentName: "Assigned",
      permissions: [
        { resource: "applications", permission: "View" },
        { resource: "repository", permission: "View" },
      ],
    },
  ],
};
const prefs = {
  version: 1,
  defaultLandingPage: "/profile",
  dashboard: { view: "adoption", density: "compact", showInsights: false },
  ai: { enabled: true, verbosity: "detailed" },
  notifications: { showBell: false },
  favoriteApplicationIds: [],
  favoriteSegmentIds: [],
  savedFilters: [],
};
beforeEach(() => {
  vi.resetAllMocks();
  identity.me.mockResolvedValue(session);
  personal.preferences.mockResolvedValue(prefs);
  notifications.mockResolvedValue({ unreadCount: 0 });
  listApplications.mockResolvedValue({ items: [], total: 0 });
  personal.profile.mockResolvedValue({
    id: "own",
    name: "Original Name",
    email: "own@example.test",
    role: "Read Only User",
    contactEmail: "",
    contactPhone: "",
    version: 1,
  });
  personal.bookmarks.mockResolvedValue({ items: [], total: 0 });
  personal.savePreferences.mockImplementation(async (body) => ({
    ...prefs,
    ...body,
    version: 2,
  }));
});
/** Display URL state as a consumer visible to the test. */
function Location() {
  const l = useLocation();
  return <output aria-label="Current URL">{l.pathname + l.search}</output>;
}
/** Compose production providers rather than mocking their state updates. */
function ProtectedShell() {
  const { session } = useSession();
  return session ? (
    <Shell>
      <Location />
    </Shell>
  ) : (
    <p>Restoring</p>
  );
}
function mount(path, profile = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider>
        <WorkspaceProvider>
          {profile ? <ProfilePage /> : <ProtectedShell />}
        </WorkspaceProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
}
describe("workspace preferences and shell", () => {
  it.each(["profile", "bookmarks"])(
    "cancels pending %s before logout and never launches dependent applications",
    async (pending) => {
      let finishRead;
      let finishLogout;
      personal[pending].mockImplementation(
        () =>
          new Promise((resolve) => {
            finishRead = resolve;
          }),
      );
      identity.logout.mockImplementation(() => {
        const signal =
          pending === "profile"
            ? personal.profile.mock.calls[0][0]
            : personal.bookmarks.mock.calls[0][1];
        expect(signal.aborted).toBe(true);
        return new Promise((resolve) => {
          finishLogout = resolve;
        });
      });
      const view = mount("/profile", true);
      await screen.findByText("Original Name · Read Only User");
      await userEvent.click(
        screen.getByRole("button", { name: "Sign out", exact: true }),
      );
      await act(async () =>
        finishRead(
          pending === "profile"
            ? { id: "own", name: "Late name" }
            : { items: [] },
        ),
      );
      expect(listApplications).not.toHaveBeenCalled();
      expect(screen.getByText("Original Name · Read Only User")).toBeVisible();
      await act(async () => finishLogout());
      expect(screen.queryByText("Original Name · Read Only User")).toBeNull();
      view.unmount();
    },
  );
  it("resumes reads with a fresh signal after logout failure and keeps the error and identity", async () => {
    identity.logout.mockRejectedValueOnce(new Error("Logout unavailable"));
    mount("/profile", true);
    await screen.findByDisplayValue("Original Name");
    const oldSignal = personal.profile.mock.calls[0][0];
    await userEvent.click(
      screen.getByRole("button", { name: "Sign out", exact: true }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Logout unavailable",
    );
    expect(screen.getByText("Original Name · Read Only User")).toBeVisible();
    await waitFor(() =>
      expect(personal.profile.mock.calls.length).toBeGreaterThan(1),
    );
    const freshSignal = personal.profile.mock.calls.at(-1)[0];
    expect(oldSignal.aborted).toBe(true);
    expect(freshSignal).not.toBe(oldSignal);
    expect(freshSignal.aborted).toBe(false);
  });
  it("invalidates a pending session refresh before successful logout so late identity cannot return", async () => {
    let finishRefresh;
    identity.me.mockResolvedValueOnce(session).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
    );
    identity.logout.mockResolvedValue(undefined);
    mount("/applications");
    await screen.findByText("Original Name · Read Only User");
    await userEvent.click(
      screen.getByRole("button", { name: "Refresh session" }),
    );
    await waitFor(() => expect(finishRefresh).toBeDefined());
    const refreshSignal = identity.me.mock.calls.at(-1)[1];
    await userEvent.click(
      screen.getByRole("button", { name: "Sign out", exact: true }),
    );
    expect(refreshSignal.aborted).toBe(true);
    await act(async () => finishRefresh(session));
    expect(screen.queryByText("Original Name · Read Only User")).toBeNull();
  });
  it("keeps mobile filters and advanced options collapsed while retaining URL values", async () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    try {
      mount("/repository?q=claims&startDate=2026-01-02T00%3A00%3A00.000Z");
      await screen.findByText("Original Name · Read Only User");
      const filters = screen.getByText("Filters").closest("details");
      const advanced = screen
        .getByText("Saved views & workspace options")
        .closest("details");
      expect(filters).not.toHaveAttribute("open");
      expect(advanced).not.toHaveAttribute("open");
      const toggle = screen.getByText("Filters");
      toggle.focus();
      await userEvent.click(toggle);
      expect(filters).toHaveAttribute("open");
      expect(
        screen.getByRole("searchbox", { name: "Global search" }),
      ).toHaveValue("claims");
      expect(screen.getByLabelText("From date")).toHaveValue("2026-01-02");
      await userEvent.click(
        screen.getByText("Saved views & workspace options"),
      );
      expect(
        screen.getByRole("button", { name: "Save active filters" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Refresh workspace data" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /Ask EQIP/ })).toBeNull();
      await userEvent.click(screen.getByText("Workspace help"));
      expect(
        screen.getByRole("link", { name: "Manage personal settings" }),
      ).toHaveAttribute("href", "/profile");
      await userEvent.click(toggle);
      expect(filters).not.toHaveAttribute("open");
      expect(screen.getByLabelText("Current URL")).toHaveTextContent(
        "q=claims",
      );
    } finally {
      window.matchMedia = original;
    }
  });
  it("sets route titles and moves the active navigation state after navigation", async () => {
    mount("/applications");
    await screen.findByText("Original Name · Read Only User");
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    expect(document.title).toBe("Application Master | EQIP");
    expect(
      nav.getByRole("link", { name: "Application Master" }),
    ).toHaveAttribute("aria-current", "page");
    await userEvent.click(nav.getByRole("link", { name: "Test repository" }));
    expect(document.title).toBe("Test repository | EQIP");
    expect(nav.getByRole("link", { name: "Test repository" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      nav.getByRole("link", { name: "Application Master" }),
    ).not.toHaveAttribute("aria-current");
  });
  it("filters navigation using current grants and restores bell/density preferences", async () => {
    mount("/applications");
    await screen.findByText("Original Name · Read Only User");
    const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
    expect(
      nav.getByRole("link", { name: "Application Master" }),
    ).toBeInTheDocument();
    expect(
      nav.getByRole("link", { name: "In-sprint quality" }),
    ).toBeInTheDocument();
    expect(nav.queryByRole("link", { name: "Administration" })).toBeNull();
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /Notifications,/ })).toBeNull(),
    );
    expect(screen.getByLabelText("From date")).toBeDisabled();
    await userEvent.click(screen.getByText("Saved views & workspace options"));
    expect(screen.getByText(/Unsupported here:/)).toHaveTextContent(
      "date range",
    );
  });
  it("consumes segment/search URL changes and resets stale detail/page", async () => {
    mount("/applications?page=4&detail=old");
    await screen.findByText("Original Name · Read Only User");
    await userEvent.selectOptions(
      screen.getByLabelText("Active segment"),
      "segment",
    );
    await userEvent.type(screen.getByLabelText("Global search"), "claims");
    await userEvent.click(
      screen.getByRole("button", { name: "Search workspace" }),
    );
    expect(screen.getByLabelText("Current URL")).toHaveTextContent(
      "/applications?segmentId=segment&q=claims",
    );
  });
  it("maps capacity dates into its actual UTC from/to vocabulary", async () => {
    mount("/capacity");
    await screen.findByText("Original Name · Read Only User");
    const input = screen.getByLabelText("From date");
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(input, { target: { value: "2026-01-02" } });
    await waitFor(() =>
      expect(screen.getByLabelText("Current URL")).toHaveTextContent(
        "from=2026-01-02T00%3A00%3A00.000Z",
      ),
    );
    expect(screen.getByLabelText("Global search")).toBeDisabled();
  });
  it("retains bookmark actions, saved-view pagination and refresh behind options", async () => {
    personal.preferences.mockResolvedValue({
      ...prefs,
      favoriteApplicationIds: ["favorite"],
      favoriteSegmentIds: ["segment"],
      savedFilters: Array.from({ length: 11 }, (_, i) => ({
        name: `View ${i + 1}`,
        path: `/repository?q=view${i + 1}`,
      })),
    });
    mount("/repository?q=claims&segmentId=segment");
    await screen.findByText("Original Name · Read Only User");
    await userEvent.click(screen.getByText("Saved views & workspace options"));
    expect(
      screen.getByRole("link", { name: "Favorite application favorite" }),
    ).toHaveAttribute("href", "/applications?detail=favorite");
    expect(
      screen.getByRole("link", { name: "Favorite segment segment" }),
    ).toHaveAttribute("href", "/applications?segmentId=segment");
    await userEvent.click(
      screen.getByRole("button", { name: "Next saved filters" }),
    );
    expect(screen.getByRole("link", { name: "View 11" })).toHaveAttribute(
      "href",
      "/repository?q=view11",
    );
    expect(
      screen.getByRole("button", { name: "Next saved filters" }),
    ).toBeDisabled();
    await userEvent.click(
      screen.getByRole("button", { name: "Previous saved filters" }),
    );
    expect(screen.getByRole("link", { name: "View 1" })).toBeInTheDocument();
    await userEvent.type(
      screen.getByLabelText("Saved view name"),
      "Claims bookmark",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Bookmark active view" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Saved view name")).toHaveValue(""),
    );
    expect(personal.addBookmark).toHaveBeenCalledWith({
      name: "Claims bookmark",
      path: "/repository?q=claims&segmentId=segment",
    });
    personal.preferences.mockRejectedValueOnce(
      new Error("Workspace refresh unavailable"),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Refresh workspace data" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Workspace refresh unavailable",
    );
  });
  it("exposes failed view saves without clearing the entered name or URL", async () => {
    personal.savePreferences.mockRejectedValueOnce(
      new Error("Reload stale preferences"),
    );
    mount("/applications?q=claims");
    await screen.findByText("Original Name · Read Only User");
    await userEvent.click(screen.getByText("Saved views & workspace options"));
    await userEvent.type(
      screen.getByLabelText("Saved view name"),
      "Retry view",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Save active filters" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Reload stale preferences",
    );
    expect(screen.getByLabelText("Saved view name")).toHaveValue("Retry view");
    expect(screen.getByLabelText("Current URL")).toHaveTextContent(
      "/applications?q=claims",
    );
  });
  it("updates the header immediately from a saved own profile and reloads the form", async () => {
    personal.saveProfile.mockResolvedValue({
      id: "own",
      name: "Confirmed Name",
      email: "own@example.test",
      role: "Read Only User",
      contactEmail: "",
      contactPhone: "",
      version: 2,
    });
    mount("/profile", true);
    await screen.findByDisplayValue("Original Name");
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Confirmed Name");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByText("Confirmed Name · Read Only User");
    personal.profile.mockResolvedValue({
      id: "own",
      name: "Reloaded Name",
      email: "own@example.test",
      role: "Read Only User",
      contactEmail: "",
      contactPhone: "",
      version: 3,
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Reload profile and preferences" }),
    );
    await screen.findByDisplayValue("Reloaded Name");
  });
  it("persists active filters and restores server preferences on a new mount", async () => {
    const first = mount("/applications?q=claims");
    await screen.findByText("Original Name · Read Only User");
    await userEvent.click(screen.getByText("Saved views & workspace options"));
    await userEvent.type(
      screen.getByLabelText("Saved view name"),
      "Claims saved",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Save active filters" }),
    );
    await screen.findByRole("link", { name: "Claims saved" });
    const saved = personal.savePreferences.mock.calls[0][0];
    expect(saved.savedFilters).toEqual([
      { name: "Claims saved", path: "/applications?q=claims" },
    ]);
    first.unmount();
    personal.preferences.mockResolvedValue({ ...prefs, ...saved });
    mount("/applications?q=claims");
    await screen.findByText("Original Name · Read Only User");
    await userEvent.click(screen.getByText("Saved views & workspace options"));
    expect(
      await screen.findByRole("link", { name: "Claims saved" }),
    ).toHaveAttribute("href", "/applications?q=claims");
  });
});
