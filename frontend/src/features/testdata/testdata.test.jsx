/** Verify clicked operations and recoverable failures through the network boundary. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import TestDataPage from "./TestDataPage";
import * as client from "./client";
vi.mock("./client", async (original) => ({
  ...(await original()),
  read: vi.fn(),
  write: vi.fn(),
}));
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "owner", name: "Owner" },
    permissions: ["testdata", "data-requests"].flatMap((resource) =>
      ["View", "Create", "Edit", "Execute"].map((permission) => ({
        resource,
        permission,
      })),
    ),
    scopes: [],
  };
  return {
    useSession: () => ({
      loading: false,
      session,
      logout: vi.fn(),
      refresh: vi.fn(),
    }),
  };
});
const row = {
  id: "data",
  code: "DATA-1",
  name: "Synthetic reference",
  applicationId: "app",
  segmentId: "segment",
  environmentId: "env",
  ownerId: "owner",
  dataType: "Reference",
  sourceSystem: "Synthetic",
  sensitivity: "Internal",
  synthetic: true,
  maskingStatus: "Unmasked",
  provisioningStatus: "Draft",
  expirationDate: "2030-01-01T00:00:00Z",
  suiteIds: [],
  operations: [],
  usageHistory: [],
  readiness: { status: "NotReady", issues: ["Dataset unavailable"] },
  version: 1,
};
/** Reset response fixtures without mocking business rules. */
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  client.read.mockImplementation(async (path) =>
    path.endsWith("/data")
      ? row
      : { items: [row], total: 1, page: 1, pageSize: 20 },
  );
  client.write.mockResolvedValue(row);
});
/** Mount actual URL state. */
function mount(path = "/testdata") {
  return render(
    <MemoryRouter
      initialEntries={[path]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <TestDataPage />
    </MemoryRouter>,
  );
}
it("preserves full form values on server conflict", async () => {
  mount();
  await screen.findByRole("heading", { name: "Dataset inventory" });
  await userEvent.click(screen.getByRole("button", { name: "Create dataset" }));
  for (const label of [
    "Dataset code",
    "Dataset name",
    "Application UUID",
    "Segment UUID",
    "Environment UUID",
  ])
    await userEvent.type(
      screen.getByLabelText(label),
      label.includes("UUID")
        ? "11111111-1111-4111-8111-111111111111"
        : "fixture",
    );
  await userEvent.clear(screen.getByLabelText("Owner UUID"));
  await userEvent.type(
    screen.getByLabelText("Owner UUID"),
    "11111111-1111-4111-8111-111111111111",
  );
  client.write.mockRejectedValue(
    Object.assign(new Error("Version changed"), { status: 409 }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText(/Reload before retrying/);
  expect(screen.getByLabelText("Dataset name")).toHaveValue("fixture");
});
it.each(["Provision", "Mask", "Refresh", "Retire"])(
  "renders %s state/history after loading and recovers an action error",
  async (action) => {
    const lower = action.toLowerCase();
    let current = {
      ...row,
      provisioningStatus:
        action === "Provision" || action === "Retire" ? "Draft" : "Available",
      refreshDate: "2029-01-01T00:00:00Z",
    };
    const status = action === "Retire" ? "Retired" : "Available";
    const completed = {
      ...current,
      version: 2,
      provisioningStatus: status,
      maskingStatus: action === "Mask" ? "Masked" : "Unmasked",
      refreshDate: "2029-02-01T00:00:00Z",
      readiness: {
        status: action === "Retire" ? "NotReady" : "Ready",
        issues: action === "Retire" ? ["Dataset unavailable"] : [],
      },
      operations: [{ id: "op", action: lower, status, sourceVersion: 1 }],
    };
    client.read.mockImplementation(async (path) =>
      path.endsWith("/data")
        ? current
        : { items: [current], total: 1, page: 1, pageSize: 20 },
    );
    let settle;
    client.write.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          settle = { resolve, reject };
        }),
    );
    mount("/testdata?id=data");
    await screen.findByRole("heading", { name: row.name });
    await userEvent.click(
      screen.getByRole("button", { name: action, exact: true }),
    );
    expect(
      screen.getByRole("button", { name: action, exact: true }),
    ).toBeDisabled();
    expect(screen.queryByText(/source version 1/)).not.toBeInTheDocument();
    await act(async () => settle.reject(new Error("Operation unavailable")));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Operation unavailable",
    );
    expect(
      screen.getByRole("button", { name: action, exact: true }),
    ).toBeEnabled();
    expect(screen.queryByText(/source version 1/)).not.toBeInTheDocument();
    client.write.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          settle = { resolve };
        }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: action, exact: true }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: action, exact: true }),
    ).toBeDisabled();
    await act(async () => {
      current = completed;
      settle.resolve(completed);
    });
    await screen.findByText(`${lower} · ${status} · source version 1 ·`);
    const detail = screen
      .getByRole("heading", { name: row.name })
      .closest("section");
    expect(
      within(detail).getByText("version").nextElementSibling,
    ).toHaveTextContent("2");
    expect(
      within(detail).getByText("provisioningStatus").nextElementSibling,
    ).toHaveTextContent(status);
    expect(
      within(detail).getByText("maskingStatus").nextElementSibling,
    ).toHaveTextContent(completed.maskingStatus);
    expect(within(detail).getByText(/Readiness:/)).toHaveTextContent(
      completed.readiness.status,
    );
    expect(
      screen.getByText("Saved audited test-data operation."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Loading test data…")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: action, exact: true }),
    ).toBeEnabled();
    expect(client.write).toHaveBeenCalledWith(
      `/datasets/data/${lower}`,
      { version: 1 },
      "POST",
    );
  },
);
it.each([
  ["Fulfill", "Fulfilled"],
  ["Reject", "Rejected"],
  ["Cancel", "Cancelled"],
])("renders request %s terminal state and history", async (action, status) => {
  let current = { ...row, provisioningStatus: undefined, status: "Pending" };
  let resolve;
  client.read.mockImplementation(async (path) =>
    path.endsWith("/data")
      ? current
      : { items: [current], total: 1, page: 1, pageSize: 20 },
  );
  client.write.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  mount("/testdata?tab=requests&id=data");
  await screen.findByRole("heading", { name: row.name });
  await userEvent.click(screen.getByRole("button", { name: action }));
  expect(screen.getByRole("button", { name: action })).toBeDisabled();
  await act(async () => {
    current = {
      ...current,
      status,
      version: 2,
      datasetId: action === "Fulfill" ? "new-data" : undefined,
      operations: [
        { id: "op", action: action.toLowerCase(), status, sourceVersion: 1 },
      ],
    };
    resolve(current);
  });
  await screen.findByText(
    `${action.toLowerCase()} · ${status} · source version 1 ·`,
  );
  const detail = screen
    .getByRole("heading", { name: row.name })
    .closest("section");
  expect(
    within(detail).getByText("status").nextElementSibling,
  ).toHaveTextContent(status);
  expect(
    within(detail).getByText("version").nextElementSibling,
  ).toHaveTextContent("2");
  for (const name of ["Fulfill", "Reject", "Cancel"])
    expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText("Loading test data…")).not.toBeInTheDocument();
  if (action === "Fulfill")
    expect(
      screen.getByRole("link", { name: "Fulfilled dataset" }),
    ).toHaveAttribute("href", "/testdata?id=new-data");
  expect(client.write).toHaveBeenCalledWith(
    "/data-requests/data/action",
    { version: 1, action: action.toLowerCase() },
    "POST",
  );
});
it("shows error then empty on retry", async () => {
  client.read.mockRejectedValueOnce(new Error("Unavailable"));
  mount();
  await screen.findByText("Unavailable");
  client.read.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 });
  await userEvent.click(screen.getByRole("button", { name: "Reload" }));
  await screen.findByText("No test data matches these filters.");
});

it("sorts with URL-backed server filters", async () => {
  const alpha = {
    ...row,
    id: "alpha",
    name: "Alpha reference",
    code: "DATA-A",
  };
  const zulu = { ...row, id: "zulu", name: "Zulu reference", code: "DATA-Z" };
  // A wrong sort, direction or page returns decoys, not the expected rows.
  client.read.mockImplementation(async (path, filters) => ({
    items:
      path === "/datasets" &&
      filters.sort === "name" &&
      filters.direction === "asc" &&
      filters.page === "1"
        ? [alpha, zulu]
        : [row, zulu, alpha],
    total: 3,
    page: Number(filters.page ?? 1),
    pageSize: 20,
  }));
  mount("/testdata?page=3");
  await screen.findByRole("link", { name: row.name });
  expect(
    within(screen.getByRole("table"))
      .getAllByRole("link")
      .map((link) => link.textContent),
  ).toEqual([row.name, zulu.name, alpha.name]);
  await screen.findByRole("heading", { name: "Dataset inventory" });
  await userEvent.selectOptions(screen.getByLabelText("Sort by"), "name");
  await userEvent.selectOptions(screen.getByLabelText("Sort direction"), "asc");
  await userEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(client.read).toHaveBeenCalledWith(
      "/datasets",
      expect.objectContaining({ sort: "name", direction: "asc", page: "1" }),
      expect.anything(),
    ),
  );
  await waitFor(() =>
    expect(
      within(screen.getByRole("table"))
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([alpha.name, zulu.name]),
  );
  expect(
    screen.queryByRole("link", { name: row.name }),
  ).not.toBeInTheDocument();
  for (const [name, id] of [
    [alpha.name, alpha.id],
    [zulu.name, zulu.id],
  ]) {
    const url = new URL(
      screen.getByRole("link", { name }).getAttribute("href"),
      "http://localhost/testdata",
    );
    expect(url.searchParams.get("sort")).toBe("name");
    expect(url.searchParams.get("direction")).toBe("asc");
    expect(url.searchParams.get("page")).toBe("1");
    expect(url.searchParams.get("id")).toBe(id);
  }
});
it("blocks invalid fields and preserves them without a request", async () => {
  mount();
  await screen.findByRole("heading", { name: "Dataset inventory" });
  await userEvent.click(screen.getByRole("button", { name: "Create dataset" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByLabelText("Dataset name")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(screen.getByLabelText("Application UUID")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(client.write).not.toHaveBeenCalled();
});
it("cancels confirmations without mutation and validates renewal inline", async () => {
  mount("/testdata?id=data");
  await screen.findByRole("heading", { name: row.name });
  window.confirm.mockReturnValue(false);
  await userEvent.click(
    screen.getByRole("button", { name: "Retire", exact: true }),
  );
  expect(client.write).not.toHaveBeenCalled();
  await userEvent.type(
    screen.getByLabelText("Renew expiration (ISO UTC, refresh only)"),
    "invalid",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Refresh", exact: true }),
  );
  expect(
    screen.getByLabelText("Renew expiration (ISO UTC, refresh only)"),
  ).toHaveAttribute("aria-invalid", "true");
});
it("refreshes fulfilled request detail and links its new dataset", async () => {
  const fulfilled = {
    ...row,
    status: "Fulfilled",
    datasetId: "new-data",
    version: 2,
    operations: [
      { id: "op", action: "fulfill", status: "Fulfilled", sourceVersion: 1 },
    ],
  };
  let changed = false;
  client.read.mockImplementation(async (path) =>
    path.endsWith("/data")
      ? changed
        ? fulfilled
        : { ...row, status: "Pending" }
      : { items: [], total: 0, page: 1, pageSize: 20 },
  );
  client.write.mockImplementation(async () => {
    changed = true;
    return fulfilled;
  });
  mount("/testdata?tab=requests&id=data");
  await screen.findByRole("heading", { name: row.name });
  await userEvent.click(screen.getByRole("button", { name: "Fulfill" }));
  expect(
    await screen.findByRole("link", { name: "Fulfilled dataset" }),
  ).toHaveAttribute("href", "/testdata?id=new-data");
  expect(
    screen.queryByRole("button", { name: "Fulfill" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/fulfill · Fulfilled/)).toBeInTheDocument();
});
it("normalizes nested field errors and validates every full field", () => {
  expect(
    client.fieldErrors({
      "suiteIds.0": ["Invalid UUID"],
      sensitivity: "Choose sensitivity",
    }),
  ).toEqual({ suiteIds: "Invalid UUID", sensitivity: "Choose sensitivity" });
  expect(
    client.validate({
      ...row,
      synthetic: "yes",
      dataType: "bad",
      sensitivity: "bad",
      requirementKeys: "same,same",
      suiteIds: "bad",
      expirationDate: "bad",
    }),
  ).toEqual(
    expect.objectContaining({
      synthetic: expect.any(String),
      dataType: expect.any(String),
      sensitivity: expect.any(String),
      requirementKeys: expect.any(String),
      suiteIds: expect.any(String),
      expirationDate: expect.any(String),
    }),
  );
});
