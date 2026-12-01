/** Verify real providers and shell consumers without live network or browser storage. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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
    expect(
      await screen.findByRole("link", { name: "Claims saved" }),
    ).toHaveAttribute("href", "/applications?q=claims");
  });
});
