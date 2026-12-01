/** Verify exact category/source/filter navigation and fail-closed inventory controls. */
import { beforeEach, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { InventoryExport } from "./InventoryExport";
let permissions;
vi.mock("../../context/SessionContext", () => ({
  useSession: () => ({ session: { permissions, scopes: [] } }),
}));
beforeEach(() => {
  permissions = [
    "reporting",
    "repository",
    "applications",
    "execution",
    "demand",
    "capacity",
    "intelligence",
  ].flatMap((resource) =>
    ["View", "Export"].map((permission) => ({ resource, permission })),
  );
});
/** Display destination URL for a real router navigation. */
function Destination() {
  const location = useLocation();
  return <p>{location.search}</p>;
}
/** Mount the shared control in a navigable router. */
function mount(category, query, inventoryKind) {
  render(
    <MemoryRouter>
      <Routes>
        <Route
          path="/"
          element={
            <InventoryExport
              category={category}
              params={new URLSearchParams(query)}
              inventoryKind={inventoryKind}
            />
          }
        />
        <Route path="/reports" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  );
}
it.each([
  ["test-repository", "suites", "tab=suites&q=name-only&page=2"],
  [
    "test-repository",
    "tests",
    "q=name-only&status=Active&automationStatus=Manual",
  ],
  ["demand-capacity", "demand", "q=initiative&status=New"],
  ["demand-capacity", "capacity", "from=2026-01-01T00%3A00%3A00Z"],
])(
  "preserves %s / %s category and source after click",
  async (category, kind, query) => {
    mount(category, query, kind);
    await userEvent.click(
      screen.getByRole("link", { name: "Export inventory" }),
    );
    const target = new URLSearchParams(
      screen.getByText(/category=/).textContent,
    );
    expect(target.get("category")).toBe(category);
    expect(target.get("inventoryKind")).toBe(kind);
    expect(target.has("page")).toBe(false);
    for (const [key, value] of new URLSearchParams(query))
      if (!["tab", "page"].includes(key)) expect(target.get(key)).toBe(value);
  },
);
it.each([
  ["test-repository", "suites", "status=Active"],
  ["test-repository", "tests", "startDate=2026-01-01"],
  ["application", undefined, "lifecycleStage=Production"],
  ["demand-capacity", "capacity", "q=name"],
  ["execution", undefined, "suiteId=foreign"],
])("disables unsupported active %s source filters", (category, kind, query) => {
  mount(category, query, kind);
  expect(
    screen.getByRole("button", { name: "Export unavailable" }),
  ).toBeDisabled();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
it("requires independent source View and reporting Export", () => {
  permissions = permissions.filter(
    (p) => !(p.resource === "repository" && p.permission === "View"),
  );
  mount("test-repository", "", "suites");
  expect(
    screen.getByRole("button", { name: "Export unavailable" }),
  ).toBeDisabled();
});
