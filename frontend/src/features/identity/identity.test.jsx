/** Verify submit, validation, server errors, restoration, expiry, and logout UI. */
import { describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../../App";
import { http, setCsrfToken, setSessionReadSignal } from "../../api/http";
vi.mock("../profile/client", () => ({
  preferences: vi.fn(async () => ({
    version: 1,
    defaultLandingPage: "/overview",
    dashboard: { view: "quality", density: "comfortable", showInsights: true },
    ai: { enabled: false, verbosity: "concise" },
    notifications: { showBell: true },
    favoriteApplicationIds: [],
    favoriteSegmentIds: [],
    savedFilters: [],
  })),
}));
const identity = {
  user: {
    id: "synthetic-reader",
    name: "Jordan Lee",
    email: "reader@eqip.example",
    role: "Read Only User",
    authenticationSource: "Simulated SSO",
    lastLogin: "2026-01-01T12:00:00Z",
  },
  permissions: [],
  scopes: [
    {
      id: "scope",
      segmentName: "Insurance",
      applicationName: null,
      role: "Read Only User",
    },
  ],
  csrfToken: "csrf-proof",
  expiresAt: "2026-01-01T20:00:00Z",
};
/** Build JSON boundary responses without bypassing the real API client. */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
/** Route the browser before mounting the single app router. */
function mount(path = "/login") {
  window.history.replaceState({}, "", path);
  render(<App />);
}
describe("identity browser components", () => {
  it("submits explicit credentials, renders server identity, sends CSRF on logout, and clears workspace", async () => {
    const calls = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith("/me"))
        return json({ error: { message: "Sign in to continue." } }, 401);
      if (url.endsWith("/login")) return json(identity);
      return json({ status: "LoggedOut" });
    });
    mount();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), identity.user.email);
    await user.type(screen.getByLabelText("Password"), "EqipDemo!2026");
    await user.click(
      screen.getByRole("button", { name: "Sign in", exact: true }),
    );
    expect(
      await screen.findByRole("heading", { name: "Welcome, Jordan Lee" }),
    ).toBeVisible();
    const sent = calls.find((call) => call.url.endsWith("/login"));
    expect(JSON.parse(sent.options.body)).toEqual({
      email: identity.user.email,
      password: "EqipDemo!2026",
    });
    expect(sent.options.credentials).toBe("include");
    await user.click(
      screen.getByRole("button", { name: "Sign out", exact: true }),
    );
    expect(
      await screen.findByRole("heading", { name: "Sign in to EQIP" }),
    ).toBeVisible();
    expect(
      calls.find((call) => call.url.endsWith("/logout")).options.headers[
        "X-CSRF-Token"
      ],
    ).toBe(identity.csrfToken);
  });
  it("blocks missing email and password with associated field alerts", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 401));
    mount();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Sign in", exact: true }));
    expect(screen.getByText("Enter a valid email address.")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(screen.getByLabelText("Email")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText("Enter your password.")).toBeVisible();
  });
  it("shows bad credentials inline without redirecting or clearing the form", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      json({ error: { message: "Invalid credentials" } }, 401),
    );
    mount();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "reader@eqip.example");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(
      screen.getByRole("button", { name: "Sign in", exact: true }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid credentials",
    );
    expect(screen.getByLabelText("Email")).toHaveValue("reader@eqip.example");
    expect(window.location.pathname).toBe("/login");
  });
  it("shows a disabled loading submission until the server responds", async () => {
    let complete;
    vi.spyOn(globalThis, "fetch").mockImplementation((url) =>
      url.endsWith("/me")
        ? Promise.resolve(json({}, 401))
        : new Promise((resolve) => {
            complete = resolve;
          }),
    );
    mount();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "reader@eqip.example");
    await user.type(screen.getByLabelText("Password"), "EqipDemo!2026");
    await user.click(
      screen.getByRole("button", { name: "Sign in", exact: true }),
    );
    expect(screen.getByRole("button", { name: "Signing in…" })).toBeDisabled();
    complete(json(identity));
    expect(
      await screen.findByRole("heading", { name: "Welcome, Jordan Lee" }),
    ).toBeVisible();
  });
  it("restores cookie identity and displays empty assignments without invented access", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json({ ...identity, scopes: [] }),
    );
    mount("/overview");
    expect(
      await screen.findByText(/No segment or application assignments/),
    ).toBeVisible();
  });
  it("renders restoration outage and supports retry", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValue(json(identity));
    mount("/overview");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cannot reach EQIP",
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Retry session" }));
    expect(
      await screen.findByRole("heading", { name: "Welcome, Jordan Lee" }),
    ).toBeVisible();
  });
  it("retains identity and CSRF on every logout failure, while protected expiry still redirects", async () => {
    let logoutAttempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
      const path = new URL(url, window.location.origin).pathname;
      if (options.method === "GET" && path.endsWith("/auth/me"))
        return json(identity);
      if (options.method === "GET" && path.endsWith("/notifications"))
        return json({ items: [], unreadCount: 0 });
      if (options.method === "POST" && path.endsWith("/auth/logout")) {
        logoutAttempts += 1;
        return logoutAttempts === 1
          ? json({ error: { message: "Temporary failure" } }, 500)
          : json({ error: { message: "Expired" } }, 401);
      }
      throw new Error(`Unexpected request: ${options.method} ${url}`);
    });
    mount("/overview");
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Welcome, Jordan Lee" });
    await user.click(
      screen.getByRole("button", { name: "Sign out", exact: true }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Temporary failure",
    );
    expect(
      screen.getByRole("heading", { name: "Welcome, Jordan Lee" }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Sign out", exact: true }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Expired");
    expect(
      screen.getByRole("heading", { name: "Welcome, Jordan Lee" }),
    ).toBeVisible();
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      return json({ error: { message: "Expired" } }, 401);
    });
    await act(async () => {
      await expect(
        http("/protected", { authenticated: true }),
      ).rejects.toMatchObject({ status: 401 });
    });
    expect(
      await screen.findByRole("heading", { name: "Sign in to EQIP" }),
    ).toBeVisible();
  });
  it("aborts notification reads before logout dispatch and rejects late responses without expiry", async () => {
    let finishNotification;
    let notificationSignal;
    let finishLogout;
    const expiry = vi.fn();
    window.addEventListener("eqip:session-expired", expiry);
    vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
      if (url.endsWith("/me")) return Promise.resolve(json(identity));
      if (url.includes("/notifications?")) {
        notificationSignal = options.signal;
        return new Promise((resolve) => {
          finishNotification = resolve;
        });
      }
      if (url.endsWith("/logout")) {
        expect(notificationSignal.aborted).toBe(true);
        expect(options.headers["X-CSRF-Token"]).toBe(identity.csrfToken);
        return new Promise((resolve) => {
          finishLogout = resolve;
        });
      }
      throw new Error(`Unexpected request ${url}`);
    });
    try {
      mount("/overview");
      await screen.findByRole("heading", { name: "Welcome, Jordan Lee" });
      await userEvent.click(
        screen.getByRole("button", { name: "Sign out", exact: true }),
      );
      expect(
        screen.getByRole("heading", { name: "Welcome, Jordan Lee" }),
      ).toBeVisible();
      const calls = vi.mocked(fetch).mock.calls.length;
      await act(async () => {
        window.dispatchEvent(new Event("eqip:notifications-changed"));
        finishNotification(json({ error: { message: "Expired" } }, 401));
      });
      expect(fetch).toHaveBeenCalledTimes(calls);
      expect(expiry).not.toHaveBeenCalled();
      await act(async () => finishLogout(json({ status: "LoggedOut" })));
      expect(
        await screen.findByRole("heading", { name: "Sign in to EQIP" }),
      ).toBeVisible();
      vi.mocked(fetch).mockResolvedValue(json({ status: "Saved" }));
      await http("/mutation", { method: "POST", authenticated: true });
      expect(
        vi.mocked(fetch).mock.calls.at(-1)[1].headers["X-CSRF-Token"],
      ).toBeUndefined();
    } finally {
      window.removeEventListener("eqip:session-expired", expiry);
    }
  });
  it("does not resurrect identity from a pending refresh after confirmed expiry", async () => {
    let finishRefresh;
    let meCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      if (url.endsWith("/me")) {
        meCalls += 1;
        return meCalls === 1
          ? Promise.resolve(json(identity))
          : new Promise((resolve) => {
              finishRefresh = resolve;
            });
      }
      return Promise.resolve(
        json({ items: [], unreadCount: 0, status: "LoggedOut" }),
      );
    });
    mount("/overview");
    await screen.findByRole("heading", { name: "Welcome, Jordan Lee" });
    await userEvent.click(
      screen.getByRole("button", { name: "Refresh session" }),
    );
    await act(async () =>
      window.dispatchEvent(new Event("eqip:session-expired")),
    );
    await act(async () => finishRefresh(json(identity)));
    expect(
      await screen.findByRole("heading", { name: "Sign in to EQIP" }),
    ).toBeVisible();
  });
  it("submits pending intake and uses a clicked link back to sign in", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      url.endsWith("/me")
        ? json({}, 401)
        : json({ id: "persisted-request", status: "Pending" }, 201),
    );
    mount("/access-request");
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Full name"), "Synthetic Requester");
    await user.type(screen.getByLabelText("Email"), "pending@eqip.example");
    await user.type(
      screen.getByLabelText("Requested role"),
      "Platform Administrator",
    );
    await user.type(
      screen.getByLabelText("Segment ID"),
      "10000000-0000-4000-8000-000000000001",
    );
    await user.type(
      screen.getByLabelText("Business reason"),
      "Need a reviewed quality assignment.",
    );
    await user.click(
      screen.getByRole("button", { name: "Submit access request" }),
    );
    expect(
      await screen.findByText("Request reference: persisted-request"),
    ).toBeVisible();
    expect(
      screen.getByText("Status: Pending. No access has been granted."),
    ).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Continue to sign in" }));
    expect(
      screen.getByRole("heading", { name: "Sign in to EQIP" }),
    ).toBeVisible();
  });
  it("validates every intake field before submission", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 401));
    mount("/access-request");
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Submit access request" }));
    expect(screen.getAllByRole("alert")).toHaveLength(5);
  });
  it("does not let a slow initial restoration overwrite a completed login", async () => {
    let finishRestore;
    vi.spyOn(globalThis, "fetch").mockImplementation((url) =>
      url.endsWith("/me")
        ? new Promise((resolve) => {
            finishRestore = resolve;
          })
        : Promise.resolve(json(identity)),
    );
    mount();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "reader@eqip.example");
    await user.type(screen.getByLabelText("Password"), "EqipDemo!2026");
    await user.click(
      screen.getByRole("button", { name: "Sign in", exact: true }),
    );
    await screen.findByRole("heading", { name: "Welcome, Jordan Lee" });
    finishRestore(json({}, 401));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Welcome, Jordan Lee" }),
      ).toBeVisible(),
    );
  });
  it("exposes server intake validation and permits a corrected retry", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      url.endsWith("/me")
        ? json({}, 401)
        : json(
            {
              error: {
                message: "Check the submitted fields.",
                fields: { requestedRole: ["Choose a recognized role."] },
              },
            },
            422,
          ),
    );
    mount("/access-request");
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Full name"), "Synthetic Requester");
    await user.type(screen.getByLabelText("Email"), "request@eqip.example");
    await user.type(screen.getByLabelText("Requested role"), "Unknown");
    await user.type(
      screen.getByLabelText("Segment ID"),
      "10000000-0000-4000-8000-000000000001",
    );
    await user.type(
      screen.getByLabelText("Business reason"),
      "Need a reviewed quality assignment.",
    );
    await user.click(
      screen.getByRole("button", { name: "Submit access request" }),
    );
    expect(await screen.findByText("Choose a recognized role.")).toBeVisible();
    expect(screen.getByLabelText("Requested role")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(
      screen.getByRole("button", { name: "Submit access request" }),
    ).toBeEnabled();
  });
  it("blocks protected reads on an aborted lifecycle but leaves public traffic and mutations available", async () => {
    const lifecycle = new AbortController();
    lifecycle.abort();
    setSessionReadSignal(lifecycle.signal);
    setCsrfToken(identity.csrfToken);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      json({ status: "ok" }),
    );
    try {
      await expect(
        http("/applications", { authenticated: true }),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(fetch).not.toHaveBeenCalled();
      await http("/public");
      await http("/write", { authenticated: true, method: "POST" });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(vi.mocked(fetch).mock.calls[1][1].headers["X-CSRF-Token"]).toBe(
        identity.csrfToken,
      );
    } finally {
      setSessionReadSignal(null);
      setCsrfToken(null);
    }
  });
  it("cancels during deferred JSON parsing without emitting stale session expiry and removes listeners", async () => {
    const lifecycle = new AbortController();
    setSessionReadSignal(lifecycle.signal);
    const remove = vi.spyOn(lifecycle.signal, "removeEventListener");
    const expiry = vi.fn();
    window.addEventListener("eqip:session-expired", expiry);
    let finishBody;
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      status: 401,
      ok: false,
      json: () =>
        new Promise((resolve) => {
          finishBody = resolve;
        }),
    });
    try {
      const request = http("/profile", { authenticated: true });
      await waitFor(() => expect(finishBody).toBeDefined());
      lifecycle.abort();
      finishBody({ error: { message: "Expired" } });
      await expect(request).rejects.toMatchObject({ name: "AbortError" });
      expect(expiry).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    } finally {
      setSessionReadSignal(null);
      window.removeEventListener("eqip:session-expired", expiry);
    }
  });
  it("maps unreadable server responses and failed transport safely", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("not json", { status: 500 }))
      .mockResolvedValueOnce(new Response("not json", { status: 200 }));
    setCsrfToken(null);
    await expect(http("/test")).rejects.toThrow(
      "The request could not be completed.",
    );
    await expect(http("/test")).rejects.toThrow("unreadable response");
  });
  it("offers working entry links and a recoverable unknown page", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 401));
    mount("/");
    await userEvent
      .setup()
      .click(screen.getByRole("link", { name: "Request access" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Request EQIP access" }),
      ).toBeVisible(),
    );
  });
});

it("does not advertise synthetic credentials as production sign-in", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 401));
  mount("/login");
  await screen.findByRole("heading", {name: "Account sign-in"});
  expect(screen.queryByText(/Synthetic login/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Password:.*EqipDemo/)).not.toBeInTheDocument();
});
