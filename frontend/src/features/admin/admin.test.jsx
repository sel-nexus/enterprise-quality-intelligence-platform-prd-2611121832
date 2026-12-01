/** Verify administration workflows through visible controls and error states. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import AdminPage, { UserForm, RoleEditor } from "./AdminPage";
import * as api from "./client";
vi.mock("./client", async () => {
  const actual = await vi.importActual("./client");
  return { ...actual, read: vi.fn(), write: vi.fn(), choices: vi.fn() };
});
vi.mock("../../context/SessionContext", () => {
  const value = {
    session: {
      user: { id: "actor", role: "Platform Administrator", name: "Alex" },
      permissions: [{ resource: "admin", permission: "Administer" }],
      scopes: [],
    },
    loading: false,
  };
  return { useSession: () => value };
});
vi.mock("../../layout/Shell", () => ({ Shell: ({ children }) => children }));
const roles = [
  { id: "reader", name: "Read Only User", version: 1, permissions: [] },
];
beforeEach(() => {
  vi.clearAllMocks();
  api.choices.mockResolvedValue([]);
  api.read.mockImplementation(async (path) =>
    path === "/roles"
      ? {
          items: roles,
          classes: ["View", "Administer"],
          resources: ["applications"],
        }
      : path === "/segments"
        ? { items: [{ id: "seg", name: "Insurance" }] }
        : path === "/applications"
          ? { items: [] }
          : { items: [], total: 0, page: 1, pageSize: 20 },
  );
});
it("submits full safe user fields and explicit assignment edits", async () => {
  const save = vi.fn(),
    u = userEvent.setup();
  render(
    <UserForm
      user={null}
      roles={roles}
      segments={[{ id: "seg", name: "Insurance" }]}
      applications={[]}
      onSave={save}
      onCancel={() => {}}
      errors={{}}
    />,
  );
  await u.type(screen.getByLabelText("Name"), "Synthetic User");
  await u.type(screen.getByLabelText("Email"), "synthetic@eqip.example");
  await u.type(screen.getByLabelText("Initial password"), "SyntheticPass!123");
  await u.click(screen.getByRole("button", { name: "Add assignment" }));
  await u.click(screen.getByRole("button", { name: "Save user" }));
  expect(save.mock.calls[0][0]).toMatchObject({
    name: "Synthetic User",
    email: "synthetic@eqip.example",
    roleId: "reader",
    scopes: [{ segmentId: "seg", applicationId: null, roleId: "reader" }],
  });
  expect(save.mock.calls[0][0].passwordHash).toBeUndefined();
});
it("maintains a complete role matrix and sends versioned grants", async () => {
  const save = vi.fn(),
    u = userEvent.setup();
  render(
    <RoleEditor
      role={roles[0]}
      classes={[
        "View",
        "Create",
        "Edit",
        "Delete",
        "Approve",
        "Waive",
        "Export",
        "Configure",
        "Execute",
        "Administer",
      ]}
      resources={["applications"]}
      policy={{
        editable: true,
        heldPermissions: [{ resource: "applications", permission: "View" }],
        ownRoleIds: [],
      }}
      onSave={save}
    />,
  );
  expect(screen.getAllByRole("checkbox")).toHaveLength(10);
  await u.click(screen.getByLabelText("applications View"));
  await u.click(screen.getByRole("button", { name: "Save permissions" }));
  expect(save.mock.calls[0][0]).toEqual({
    version: 1,
    permissions: [{ resource: "applications", permission: "View" }],
  });
});
it("loads users and exposes persisted create and success workflow", async () => {
  api.write.mockResolvedValue({ id: "new" });
  const u = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/admin?tab=users"]}>
      <AdminPage />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "Create user" });
  await u.click(screen.getByRole("button", { name: "Create user" }));
  await u.type(screen.getByLabelText("Name"), "Created User");
  await u.type(screen.getByLabelText("Email"), "created@eqip.example");
  await u.type(screen.getByLabelText("Initial password"), "SyntheticPass!123");
  await u.click(screen.getByRole("button", { name: "Save user" }));
  await screen.findByText("Change saved and audited.");
  expect(api.write.mock.calls[0][0]).toBe("/users");
});
it("shows loading then retryable denied state without fabricated data", async () => {
  let reject;
  api.read.mockImplementation(
    () =>
      new Promise((_, r) => {
        reject = r;
      }),
  );
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>,
  );
  expect(
    screen.getByText("Loading administration records…"),
  ).toBeInTheDocument();
  reject(new Error("Administration access is denied."));
  await screen.findByText("Administration access is denied.");
  expect(
    screen.getByRole("button", { name: "Retry / reload" }),
  ).toBeInTheDocument();
});
it("keeps retention controls bounded and records conflict feedback", async () => {
  api.write.mockRejectedValue(
    Object.assign(new Error("Stale"), { status: 409 }),
  );
  const u = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/admin?tab=configuration&kind=retention"]}>
      <AdminPage />
    </MemoryRouter>,
  );
  await screen.findByLabelText("Retention days (30–3650)");
  await u.type(screen.getByLabelText("Label"), "Audit retention");
  await u.click(screen.getByRole("button", { name: "Save configuration" }));
  await screen.findByText(/Conflict: reload the record/);
  expect(api.write.mock.calls[0][1]).toMatchObject({
    key: "audit-history",
    retentionDays: 365,
    version: 0,
  });
});
it("routes delegated configuration to its owning typed workflow", async () => {
  render(
    <MemoryRouter
      initialEntries={["/admin?tab=configuration&kind=quality-gates"]}
    >
      <AdminPage />
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("link", {
      name: "Open quality-gates configuration",
    }),
  ).toHaveAttribute("href", "/releases?tab=gates");
});
it("reviews access with reason and submits a persisted rejection", async () => {
  api.read.mockResolvedValue({
    id: "request",
    name: "Applicant",
    email: "applicant@eqip.example",
    version: 1,
    role: { name: "Read Only User" },
    items: [
      {
        id: "request",
        name: "Applicant",
        email: "applicant@eqip.example",
        status: "Pending",
        version: 1,
        reason: "Scope request",
        role: { name: "Read Only User" },
      },
    ],
    total: 1,
  });
  api.write.mockResolvedValue({});
  const u = userEvent.setup();
  render(
    <MemoryRouter initialEntries={["/admin?tab=access-review"]}>
      <AdminPage />
    </MemoryRouter>,
  );
  await u.click(
    await screen.findByRole("button", { name: "Review Applicant" }),
  );
  await u.type(
    screen.getByLabelText("Decision reason"),
    "Insufficient justification",
  );
  await u.click(screen.getByRole("button", { name: "Reject access" }));
  await waitFor(() =>
    expect(api.write.mock.calls[0][1]).toEqual({
      version: 1,
      decision: "Rejected",
      reason: "Insufficient justification",
    }),
  );
});
it("renders actual categorized audit evidence", async () => {
  api.read.mockResolvedValue({
    items: [
      {
        id: "event",
        action: "UserChanged",
        category: "Access",
        createdAt: "2030-01-01",
        actorId: "actor",
        entityId: "entity",
        changedFields: ["scopes"],
        requestId: "correlation",
      },
    ],
    total: 1,
  });
  render(
    <MemoryRouter initialEntries={["/admin?tab=audit"]}>
      <AdminPage />
    </MemoryRouter>,
  );
  await screen.findByText("UserChanged");
  expect(screen.getByText("correlation")).toBeInTheDocument();
});

it("restores a role detail from URL independently of list selection", async () => {
  api.read.mockImplementation(async (path) =>
    path === "/roles/reader"
      ? roles[0]
      : { items: roles, classes: ["View"], resources: ["applications"] },
  );
  render(
    <MemoryRouter initialEntries={["/admin?tab=roles&id=reader"]}>
      <AdminPage />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText("Permissions: Read Only User"),
  ).toBeInTheDocument();
});
it("edits global notification channels and text, not personal preferences", async () => {
  const u = userEvent.setup();
  api.write.mockResolvedValue({});
  render(
    <MemoryRouter
      initialEntries={["/admin?tab=configuration&kind=notifications"]}
    >
      <AdminPage />
    </MemoryRouter>,
  );
  await screen.findByLabelText("Message template");
  await u.click(screen.getByLabelText("Email", { exact: true }));
  await u.click(
    screen.getByRole("button", { name: "Save notification template" }),
  );
  expect(api.write.mock.calls[0]).toEqual([
    "/configuration/notifications",
    {
      trigger: "Test Execution Failed",
      enabled: true,
      channels: ["InApp", "Email"],
      message: "{trigger}: {entityId}",
      version: 0,
    },
    "POST",
  ]);
});
it("sends URL-backed directory filters with page size and ordering", async () => {
  render(
    <MemoryRouter
      initialEntries={[
        "/admin?tab=users&status=Disabled&pageSize=50&sort=email&direction=asc",
      ]}
    >
      <AdminPage />
    </MemoryRouter>,
  );
  await screen.findByText("User repository");
  expect(api.read.mock.calls[0][1]).toMatchObject({
    status: "Disabled",
    pageSize: "50",
    sort: "email",
    direction: "asc",
  });
});

it.each(["feature-flags", "notifications"])(
  "fetches off-page %s detail independently and saves its version",
  async (kind) => {
    const u = userEvent.setup();
    const detail =
      kind === "notifications"
        ? {
            id: "outside",
            trigger: "Capacity Alert",
            channels: ["InApp"],
            message: "Off-page message",
            enabled: false,
            version: 7,
          }
        : {
            id: "outside",
            key: "repository-import",
            label: "Off-page label",
            enabled: false,
            version: 7,
          };
    api.read.mockImplementation(async (path) =>
      path === "/configuration/" + kind + "/outside"
        ? detail
        : { items: [], total: 0 },
    );
    api.write.mockResolvedValue({});
    render(
      <MemoryRouter
        initialEntries={[
          "/admin?tab=configuration&kind=" +
            kind +
            "&id=outside&page=99&q=absent",
        ]}
      >
        <AdminPage />
      </MemoryRouter>,
    );
    if (kind === "notifications")
      expect(
        await screen.findByDisplayValue("Off-page message"),
      ).toBeInTheDocument();
    else
      expect(
        await screen.findByDisplayValue("Off-page label"),
      ).toBeInTheDocument();
    await u.click(
      screen.getByRole("button", {
        name:
          kind === "notifications"
            ? "Save notification template"
            : "Save configuration",
      }),
    );
    expect(api.write.mock.calls[0][1]).toMatchObject({
      version: 7,
      enabled: false,
    });
  },
);
it("disables all matrix mutation controls for an admin reader", async () => {
  const save = vi.fn(),
    u = userEvent.setup();
  render(
    <RoleEditor
      role={roles[0]}
      classes={["View", "Edit"]}
      resources={["applications"]}
      policy={{
        editable: false,
        heldPermissions: [{ resource: "applications", permission: "View" }],
        ownRoleIds: [],
      }}
      onSave={save}
    />,
  );
  for (const control of screen.getAllByRole("checkbox"))
    expect(control).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Save permissions" }),
  ).toBeDisabled();
  await u.click(screen.getByLabelText("applications View"));
  await u.click(screen.getByRole("button", { name: "Save permissions" }));
  expect(save).not.toHaveBeenCalled();
});
it("matches exact held grants and own-role restrictions rather than resource-level inference", () => {
  render(
    <RoleEditor
      role={{
        id: "own",
        name: "Quality Engineer",
        version: 3,
        permissions: [{ resource: "repository", permission: "View" }],
      }}
      classes={["View", "Create", "Edit"]}
      resources={["repository", "applications"]}
      policy={{
        editable: true,
        heldPermissions: [
          { resource: "repository", permission: "View" },
          { resource: "repository", permission: "Edit" },
          { resource: "applications", permission: "View" },
        ],
        ownRoleIds: ["own"],
      }}
      onSave={vi.fn()}
    />,
  );
  expect(screen.getByLabelText("repository View")).toBeEnabled();
  expect(screen.getByLabelText("repository Edit")).toBeDisabled();
  expect(screen.getByLabelText("repository Create")).toBeDisabled();
  expect(screen.getByLabelText("applications View")).toBeDisabled();
});
it("does not enable mutation classes on read-only target roles", () => {
  render(
    <RoleEditor
      role={roles[0]}
      classes={["View", "Export", "Edit"]}
      resources={["repository"]}
      policy={{
        editable: true,
        heldPermissions: ["View", "Export", "Edit"].map((permission) => ({
          resource: "repository",
          permission,
        })),
        ownRoleIds: [],
      }}
      onSave={vi.fn()}
    />,
  );
  expect(screen.getByLabelText("repository View")).toBeEnabled();
  expect(screen.getByLabelText("repository Export")).toBeEnabled();
  expect(screen.getByLabelText("repository Edit")).toBeDisabled();
});
