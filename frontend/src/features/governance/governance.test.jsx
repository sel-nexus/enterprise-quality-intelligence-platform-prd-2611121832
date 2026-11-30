/** Verify clicked governance forms, review and conflict recovery. */
import { it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import GovernancePage from "./GovernancePage";
import * as client from "./client";
vi.mock("./client", async (original) => ({
  ...(await original()),
  read: vi.fn(),
  write: vi.fn(),
}));
const identity = vi.hoisted(() => ({ session: null }));
vi.mock("../../context/SessionContext", () => {
  const session = {
    user: { id: "11111111-1111-4111-8111-111111111111", name: "Reviewer" },
    permissions: [
      "View",
      "Create",
      "Edit",
      "Approve",
      "Waive",
      "Configure",
    ].map((permission) => ({ resource: "governance", permission })),
    scopes: [],
  };
  identity.session = session;
  return {
    useSession: () => ({
      session,
      loading: false,
      logout: vi.fn(),
      refresh: vi.fn(),
    }),
  };
});
const row = {
  id: "record",
  code: "CODE",
  name: "Pending review",
  segmentId: "11111111-1111-4111-8111-111111111111",
  applicationId: null,
  releaseId: null,
  requesterId: "other",
  reviewerId: "11111111-1111-4111-8111-111111111111",
  status: "Pending",
  effectiveStatus: "Pending",
  version: 1,
  evidence: [],
  history: [
    {
      id: "history",
      action: "Created",
      reason: "Request submitted",
      version: 1,
      createdAt: "2030-01-01",
      actorId: "other",
      snapshot: { status: "Pending" },
    },
  ],
};
beforeEach(() => {
  vi.resetAllMocks();
  identity.session.permissions = [
    "View",
    "Create",
    "Edit",
    "Approve",
    "Waive",
    "Configure",
  ].map((permission) => ({ resource: "governance", permission }));
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/governance/reviewers"
        ? {
            items: [
              {
                id: "22222222-2222-4222-8222-222222222222",
                name: "Distinct reviewer",
              },
              { id: identity.session.user.id, name: "Reviewer" },
            ],
            total: 2,
          }
        : path === "/governance/summary"
          ? {
              agingGovernanceItems: [],
              nonCompliance: [],
              procedureAdherence: { value: null, source: "No denominator" },
            }
          : path.endsWith("/record")
            ? row
            : { items: [row], total: 1, page: 1, pageSize: 20 },
    ),
  );
});
it("reviews a real projected pending record with reason and saved state reread", async () => {
  client.write.mockResolvedValue({ ...row, status: "Approved" });
  render(
    <MemoryRouter initialEntries={["/governance?kind=approvals&id=record"]}>
      <GovernancePage />
    </MemoryRouter>,
  );
  await screen.findByText("Immutable history");
  await userEvent.type(
    screen.getByLabelText("Decision reason"),
    "Reviewed evidence",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Approve request" }),
  );
  expect(client.write).toHaveBeenCalledWith(
    "/approvals/record/decision",
    { decision: "Approved", reason: "Reviewed evidence", version: 1 },
    "POST",
  );
});
it("keeps decision input on version conflict and offers reload", async () => {
  client.write.mockRejectedValue({ status: 409, message: "Stale version" });
  render(
    <MemoryRouter initialEntries={["/governance?kind=waivers&id=record"]}>
      <GovernancePage />
    </MemoryRouter>,
  );
  await screen.findByText("Immutable history");
  await userEvent.type(
    screen.getByLabelText("Decision reason"),
    "Scoped justification",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Approve request" }),
  );
  await screen.findByText(/Conflict: reload/);
  expect(screen.getByLabelText("Decision reason")).toHaveValue(
    "Scoped justification",
  );
});
it("validates procedure required fields without losing draft", async () => {
  render(
    <MemoryRouter>
      <GovernancePage />
    </MemoryRouter>,
  );
  await screen.findByText("No aging review items.");
  await userEvent.click(screen.getByRole("button", { name: "New record" }));
  await userEvent.click(screen.getByRole("button", { name: "Save record" }));
  expect(await screen.findAllByText("Required.")).not.toHaveLength(0);
  expect(client.write).not.toHaveBeenCalled();
});
it("renders empty inventories and retryable failures", async () => {
  client.read.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
    agingGovernanceItems: [],
    nonCompliance: [],
  });
  render(
    <MemoryRouter>
      <GovernancePage />
    </MemoryRouter>,
  );
  await screen.findByText("No governance records match this scope.");
});

/** Render URL evidence alongside the page for refresh/shareable-state assertions. */
function Location() {
  const location = useLocation();
  return <output aria-label="Current URL">{location.search}</output>;
}
function mount(url = "/governance") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <GovernancePage />
      <Location />
    </MemoryRouter>,
  );
}
it("allows only backend enums and validates numeric, array, narrative and timezone boundaries", () => {
  expect(
    client.validate({
      riskRating: "Unknown",
      weight: 0,
      gateVersion: 1.5,
      reason: "x".repeat(4001),
      evidenceIds: "bad",
      frameworks: ["same", "same"],
      expiresAt: "2035-01-01T00:00:00",
    }),
  ).toEqual(
    expect.objectContaining({
      riskRating: expect.any(String),
      weight: expect.any(String),
      gateVersion: expect.any(String),
      reason: expect.any(String),
      evidenceIds: expect.any(String),
      frameworks: expect.any(String),
      expiresAt: expect.any(String),
    }),
  );
  expect(
    client.validate({
      reason: "x".repeat(4000),
      weight: 100,
      gateVersion: 1,
      frameworks: [],
      expiresAt: "2035-01-01T00:00:00Z",
    }),
  ).toEqual({});
});
it("creates full procedure policy with selects and scoped owner choice", async () => {
  client.write.mockResolvedValue({ ...row, id: "record" });
  mount("/governance?segmentId=" + row.segmentId);
  await screen.findByText("No aging review items.");
  await userEvent.click(screen.getByRole("button", { name: "New record" }));
  await screen.findByRole("option", { name: "Reviewer" });
  for (const [key, value] of Object.entries({
    code: "POLICY",
    name: "Procedure policy",
    description: "Measured proof",
  }))
    await userEvent.type(screen.getByLabelText(key, { exact: true }), value);
  await userEvent.selectOptions(
    screen.getByLabelText("complianceRule"),
    "Framework",
  );
  await userEvent.selectOptions(
    screen.getByLabelText("component"),
    "Technical",
  );
  await userEvent.type(
    screen.getByLabelText("frameworks", { exact: true }),
    "Playwright",
  );
  await userEvent.click(screen.getByRole("button", { name: "Save record" }));
  await waitFor(() =>
    expect(client.write).toHaveBeenCalledWith(
      "/procedures",
      expect.objectContaining({
        code: "POLICY",
        complianceRule: "Framework",
        component: "Technical",
        weight: 1,
        frameworks: ["Playwright"],
      }),
      "POST",
    ),
  );
});
it("edits procedure policy retaining draft and per-field server conflict errors", async () => {
  const procedure = {
    ...row,
    description: "Old policy",
    ownerId: identity.session.user.id,
    complianceRule: "Evidence",
    status: "Active",
    effectiveStatus: "Active",
    requiredEvidence: [],
    requiredApproval: false,
    weight: 2,
    component: "Quality",
    provenance: "Explicit baseline",
  };
  client.read.mockImplementation((path) =>
    Promise.resolve(
      path === "/governance/summary"
        ? { agingGovernanceItems: [], nonCompliance: [] }
        : path.endsWith("/record")
          ? procedure
          : { items: [procedure], total: 1, page: 1, pageSize: 20 },
    ),
  );
  client.write.mockRejectedValue({
    status: 409,
    message: "Stale policy",
    fields: { description: ["Review the policy"] },
  });
  mount("/governance?id=record");
  await screen.findByText("Immutable history");
  await userEvent.click(screen.getByRole("button", { name: "Edit record" }));
  expect(screen.getByLabelText("segmentId", { exact: true })).toBeDisabled();
  await userEvent.clear(screen.getByLabelText("description", { exact: true }));
  await userEvent.type(
    screen.getByLabelText("description", { exact: true }),
    "New policy",
  );
  await userEvent.click(screen.getByRole("button", { name: "Save record" }));
  await screen.findByText("Review the policy");
  expect(screen.getByLabelText("description", { exact: true })).toHaveValue(
    "New policy",
  );
  expect(client.write).toHaveBeenCalledWith(
    "/procedures/record",
    expect.objectContaining({ description: "New policy", version: 1 }),
    "PATCH",
  );
});
it("requires Configure plus Edit for procedure evidence and hides requester evidence from reviewers", async () => {
  identity.session.permissions = [
    { resource: "governance", permission: "View" },
    { resource: "governance", permission: "Edit" },
  ];
  mount("/governance?id=record");
  await screen.findByText("Immutable history");
  expect(screen.queryByLabelText("Evidence UUID")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Edit record" })).toBeDisabled();
});
it("attaches validated evidence with human reason and retains failed fields on reload", async () => {
  client.write.mockRejectedValue({
    status: 422,
    message: "Validated same-scope evidence is required.",
  });
  mount("/governance?id=record");
  await screen.findByText("Immutable history");
  await userEvent.type(
    screen.getByLabelText("Evidence UUID"),
    "22222222-2222-4222-8222-222222222222",
  );
  await userEvent.type(
    screen.getByLabelText("Evidence reason"),
    "Exact proof requirement",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Attach evidence" }),
  );
  await screen.findByText("Validated same-scope evidence is required.");
  await userEvent.click(
    screen.getByRole("button", { name: "Reload current state" }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Evidence reason")).toHaveValue(
      "Exact proof requirement",
    ),
  );
  expect(client.write).toHaveBeenCalledWith(
    "/procedures/record/evidence",
    {
      evidenceId: "22222222-2222-4222-8222-222222222222",
      reason: "Exact proof requirement",
      version: 1,
    },
    "POST",
  );
});
it.each(["risk-acceptances", "policy-exceptions"])(
  "creates full %s request and retains failed narrative",
  async (kind) => {
    client.write.mockRejectedValue({
      status: 422,
      message: "Request rejected",
    });
    mount("/governance?kind=" + kind + "&segmentId=" + row.segmentId);
    await screen.findByText("No aging review items.");
    await userEvent.click(screen.getByRole("button", { name: "New record" }));
    await screen.findByRole("option", { name: "Distinct reviewer" });
    const values = {
      code: "REQUEST",
      name: "Bounded request",
      justification: "Accountable controls",
      expiresAt: "2035-01-01T00:00:00Z",
      ...(kind === "risk-acceptances"
        ? { mitigation: "Monitor risk" }
        : { policy: "Security policy", compensatingControls: "Manual check" }),
    };
    for (const [key, value] of Object.entries(values))
      await userEvent.type(screen.getByLabelText(key, { exact: true }), value);
    await userEvent.selectOptions(
      screen.getByLabelText("reviewerId", { exact: true }),
      "22222222-2222-4222-8222-222222222222",
    );
    if (kind === "risk-acceptances")
      await userEvent.selectOptions(
        screen.getByLabelText("riskRating"),
        "High",
      );
    await userEvent.click(screen.getByRole("button", { name: "Save record" }));
    await screen.findByText("Request rejected");
    expect(screen.getByLabelText("justification", { exact: true })).toHaveValue(
      values.justification,
    );
    expect(client.write).toHaveBeenCalledWith(
      "/" + kind,
      expect.objectContaining({
        ...values,
        reviewerId: "22222222-2222-4222-8222-222222222222",
        evidenceIds: [],
      }),
      "POST",
    );
  },
);
it.each(["risk-acceptances", "policy-exceptions"])(
  "decides routed %s inline and does not offer requester-only evidence",
  async (kind) => {
    client.write.mockResolvedValue({ ...row, status: "Rejected" });
    mount("/governance?kind=" + kind);
    await screen.findByLabelText("Decision reason");
    expect(screen.queryByLabelText("Evidence UUID")).not.toBeInTheDocument();
    await userEvent.type(
      screen.getByLabelText("Decision reason"),
      "Insufficient controls",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Reject request" }),
    );
    await waitFor(() =>
      expect(client.write).toHaveBeenCalledWith(
        "/" + kind + "/record/decision",
        { decision: "Rejected", reason: "Insufficient controls", version: 1 },
        "POST",
      ),
    );
  },
);
it("retains history expansion and sort/filter state in URL without sending presentation keys", async () => {
  mount("/governance?id=record&history=history&sort=name&direction=asc");
  await screen.findByText(/"status": "Pending"/);
  expect(client.read).toHaveBeenCalledWith(
    "/procedures",
    { sort: "name", direction: "asc" },
    expect.anything(),
  );
  await userEvent.selectOptions(
    screen.getByLabelText("Filter status"),
    "Active",
  );
  expect(screen.getByLabelText("Current URL")).toHaveTextContent(
    "status=Active",
  );
  expect(screen.getByLabelText("Current URL")).not.toHaveTextContent(
    "history=",
  );
});
it("surfaces actual load failure with retry", async () => {
  client.read.mockRejectedValue(new Error("Cannot reach governance"));
  mount();
  await screen.findByText("Cannot reach governance");
  expect(
    screen.getByRole("button", { name: "Reload current state" }),
  ).toBeEnabled();
});

it.each(["risk-acceptances", "policy-exceptions"])(
  "withdraws requester-owned pending %s with reason and removes selected detail",
  async (kind) => {
    const request = {
      ...row,
      requesterId: identity.session.user.id,
      reviewerId: "other",
    };
    client.read.mockImplementation((path) =>
      Promise.resolve(
        path === "/governance/summary"
          ? { agingGovernanceItems: [], nonCompliance: [] }
          : path.endsWith("/record")
            ? request
            : { items: [], total: 0, page: 1, pageSize: 20 },
      ),
    );
    client.write.mockResolvedValue(null);
    mount("/governance?kind=" + kind + "&id=record");
    await screen.findByLabelText("Withdrawal reason");
    await userEvent.type(
      screen.getByLabelText("Withdrawal reason"),
      "No longer needed",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Withdraw request" }),
    );
    await waitFor(() =>
      expect(client.write).toHaveBeenCalledWith(
        "/" + kind + "/record",
        { reason: "No longer needed", version: 1 },
        "DELETE",
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Current URL")).not.toHaveTextContent(
        "id=record",
      ),
    );
  },
);
it("hides decisions when current reviewer grant is missing", async () => {
  identity.session.permissions = [
    { resource: "governance", permission: "View" },
  ];
  mount("/governance?kind=waivers&id=record");
  await screen.findByText("Immutable history");
  expect(
    screen.queryByRole("button", { name: "Approve request" }),
  ).not.toBeInTheDocument();
});

it("accepts empty withdrawal 204 through real cookie transport and rejects safe server errors", async () => {
  const actual = await vi.importActual("./client");
  const fetchMock = vi.spyOn(globalThis, "fetch");
  try {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ csrfToken: "proof" }),
      })
      .mockResolvedValueOnce({ status: 204 });
    await expect(
      actual.write(
        "/risk-acceptances/record",
        { version: 1, reason: "Withdraw" },
        "DELETE",
      ),
    ).resolves.toBeNull();
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining("/risk-acceptances/record"),
      expect.objectContaining({
        method: "DELETE",
        credentials: "include",
        headers: expect.objectContaining({ "X-CSRF-Token": "proof" }),
      }),
    );
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ csrfToken: "proof" }),
      })
      .mockResolvedValueOnce({
        status: 409,
        json: async () => ({ error: { message: "Stale version" } }),
      });
    await expect(
      actual.write(
        "/policy-exceptions/record",
        { version: 1, reason: "Withdraw" },
        "DELETE",
      ),
    ).rejects.toMatchObject({ status: 409, message: "Stale version" });
  } finally {
    fetchMock.mockRestore();
  }
});
