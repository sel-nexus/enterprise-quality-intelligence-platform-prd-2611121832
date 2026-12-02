import { useWorkspace } from "../context/WorkspaceContext";
import { navigation, visibleNavigation, commonFilters } from "./navigation";
import * as personal from "../features/profile/client";
import { notifications } from "../features/integrations/client";
/** Provide the minimum responsive identity shell without dangling feature navigation. */
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import PropTypes from "prop-types";
import { BrandLogo } from "../components/BrandLogo";
import { Button } from "../components/Button";
import { useSession } from "../context/SessionContext";
/** Keep identity, refresh, and persisted logout usable on small screens. */
export function Shell({ children }) {
  const location = useLocation();
  const workspace = useWorkspace();
  const params = new URLSearchParams(location.search);
  const supported = commonFilters(location.pathname);
  const [filterPage, setFilterPage] = useState(1);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    if (!window.matchMedia) {
      setDesktop(true);
      return;
    }
    const media = window.matchMedia("(min-width: 768px)");
    const update = () => setDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    setSearch(new URLSearchParams(location.search).get("q") ?? "");
  }, [location.search]);
  useEffect(() => {
    const label =
      navigation.find(
        ([path]) => path.split("?")[0] === location.pathname,
      )?.[1] ?? "Workspace";
    document.title = `${label} | EQIP`;
  }, [location.pathname]);
  const [viewName, setViewName] = useState("");
  async function saveView(bookmark) {
    setError(null);
    setBusy(true);
    try {
      const path = location.pathname + location.search;
      if (bookmark) await personal.addBookmark({ name: viewName, path });
      else
        await workspace.save({
          savedFilters: [
            ...(workspace.preferences.savedFilters ?? []),
            { name: viewName, path },
          ],
        });
      setViewName("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const { session, logout, refresh, readSignal } = useSession();
  const [unread, setUnread] = useState(null);
  const [notificationError, setNotificationError] = useState("");
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const abort = () => controller.abort();
    readSignal?.addEventListener("abort", abort, { once: true });
    if (readSignal?.aborted) abort();
    async function update() {
      if (!active || controller.signal.aborted) return;
      try {
        const result = await notifications({ pageSize: 1 }, controller.signal);
        if (active && !controller.signal.aborted) {
          setUnread(result.unreadCount);
          setNotificationError("");
        }
      } catch (e) {
        if (active && !controller.signal.aborted && e.name !== "AbortError")
          setNotificationError(e.message);
      }
    }
    update();
    const timer = setInterval(update, 15000);
    window.addEventListener("eqip:notifications-changed", update);
    return () => {
      active = false;
      controller.abort();
      readSignal?.removeEventListener("abort", abort);
      clearInterval(timer);
      window.removeEventListener("eqip:notifications-changed", update);
    };
  }, [session.user.id, readSignal]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  /** Retain current identity when logout fails, and expose a retryable error. */
  async function signOut() {
    setBusy(true);
    setError(null);
    try {
      await logout();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="shell">
      <aside className={`rail ${open ? "open" : ""}`} id="workspace-nav">
        <BrandLogo />
        <p>AI Native Enterprise Quality Platform</p>
        <nav aria-label="Workspace">
          {visibleNavigation(session).map(([path, label]) => (
            <Link
              key={path}
              to={path}
              aria-current={
                location.pathname === path.split("?")[0] ? "page" : undefined
              }
            >
              {label}
            </Link>
          ))}
        </nav>
      </aside>
      <div>
        <header className="shell-header">
          <Button
            variant="secondary"
            aria-expanded={open}
            aria-controls="workspace-nav"
            onClick={() => setOpen(!open)}
          >
            Navigation
          </Button>
          {workspace?.preferences?.notifications.showBell !== false && (
            <Link
              to="/integrations?tab=notifications"
              aria-label={`Notifications, ${unread ?? "loading"} unread`}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="M6 9a6 6 0 0 1 12 0v6l2 3H4l2-3Z M10 21h4" />
              </svg>{" "}
              {unread ?? "…"}
            </Link>
          )}
          {notificationError && (
            <span role="status">Notifications unavailable</span>
          )}
          <span>
            {session.user.name} · {session.user.role}
          </span>
          <Button variant="secondary" onClick={refresh}>
            Refresh session
          </Button>
          <Button variant="secondary" busy={busy} onClick={signOut}>
            {busy ? "Signing out…" : "Sign out"}
          </Button>
        </header>
        {workspace && (
          <section
            className="workspace-toolbar"
            aria-label="Workspace controls"
          >
            {workspace.error && <p role="alert">{workspace.error}</p>}
            <label className="workspace-segment">
              Active segment
              <select
                disabled={!supported.segment}
                value={params.get("segmentId") ?? ""}
                onChange={(e) =>
                  workspace.filters({
                    segmentId: e.target.value,
                    applicationId: "",
                  })
                }
              >
                <option value="">All assigned segments</option>
                {[
                  ...new Map(
                    session.scopes.map((s) => [s.segmentId, s]),
                  ).values(),
                ].map((s, i) => (
                  <option key={s.segmentId ?? i} value={s.segmentId}>
                    {s.segmentName}
                  </option>
                ))}
              </select>
            </label>
            <details
              className="workspace-filters"
              open={desktop || filtersOpen}
              onToggle={(e) => {
                if (!desktop) setFiltersOpen(e.currentTarget.open);
              }}
            >
              <summary>Filters</summary>
              <div className="workspace-filter-fields">
                <form
                  className="workspace-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    workspace.filters({
                      q: new FormData(e.currentTarget).get("q"),
                    });
                  }}
                >
                  <label>
                    Global search
                    <input
                      disabled={!supported.search}
                      name="q"
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      maxLength={100}
                    />
                  </label>
                  <Button
                    disabled={!supported.search}
                    type="submit"
                    variant="secondary"
                  >
                    <span className="workspace-search-label">
                      Search workspace
                    </span>
                    <span aria-hidden="true">Search</span>
                  </Button>
                </form>
                <label>
                  From date
                  <input
                    type="date"
                    disabled={!supported.dates.length}
                    value={params.get(supported.dates[0])?.slice(0, 10) ?? ""}
                    onChange={(e) =>
                      workspace.filters({ startDate: e.target.value })
                    }
                  />
                </label>
                <label>
                  Until date (exclusive)
                  <input
                    type="date"
                    disabled={!supported.dates.length}
                    value={params.get(supported.dates[1])?.slice(0, 10) ?? ""}
                    min={
                      params.get(supported.dates[0])?.slice(0, 10) ?? undefined
                    }
                    onChange={(e) =>
                      workspace.filters({ endDate: e.target.value })
                    }
                  />
                </label>
              </div>
            </details>
            <details className="workspace-advanced">
              <summary>Saved views &amp; workspace options</summary>
              <div className="workspace-options">
                <p className="workspace-support">
                  Unsupported here:{" "}
                  {[
                    !supported.segment && "segment",
                    !supported.search && "search",
                    !supported.dates.length && "date range",
                  ]
                    .filter(Boolean)
                    .join(", ") || "none"}
                  . Dates apply only to the feature sources that support them
                  (scheduling: automation summary).
                </p>
                <label>
                  Saved view name
                  <input
                    value={viewName}
                    onChange={(e) => setViewName(e.target.value)}
                    maxLength={100}
                  />
                </label>
                <Button
                  variant="secondary"
                  disabled={!viewName || !workspace.preferences}
                  busy={busy}
                  onClick={() => saveView(false)}
                >
                  Save active filters
                </Button>
                <Button
                  variant="secondary"
                  disabled={!viewName}
                  busy={busy}
                  onClick={() => saveView(true)}
                >
                  Bookmark active view
                </Button>
                {workspace.preferences?.savedFilters
                  .slice((filterPage - 1) * 10, filterPage * 10)
                  .map((v, i) => (
                    <Link key={i} to={v.path}>
                      {v.name}
                    </Link>
                  ))}
                <Button
                  variant="secondary"
                  disabled={filterPage <= 1}
                  onClick={() => setFilterPage((p) => p - 1)}
                >
                  Previous saved filters
                </Button>
                <Button
                  variant="secondary"
                  disabled={
                    filterPage * 10 >=
                    (workspace.preferences?.savedFilters.length ?? 0)
                  }
                  onClick={() => setFilterPage((p) => p + 1)}
                >
                  Next saved filters
                </Button>
                {workspace.preferences?.favoriteApplicationIds.map((id) => (
                  <Link key={id} to={"/applications?detail=" + id}>
                    Favorite application {id}
                  </Link>
                ))}
                {workspace.preferences?.favoriteSegmentIds.map((id) => (
                  <Link key={id} to={"/applications?segmentId=" + id}>
                    Favorite segment {id}
                  </Link>
                ))}
                {workspace.preferences?.ai.enabled &&
                  visibleNavigation(session).some(
                    ([path]) => path === "/agents",
                  ) && (
                    <Link to={"/agents?tab=agents"}>
                      Ask EQIP — {workspace.preferences.ai.verbosity}
                    </Link>
                  )}
                <details>
                  <summary>Workspace help</summary>
                  <p>
                    Filters are shareable URLs. Save personal views and defaults
                    in My Profile. All access is rechecked by the server; stale
                    edits require reload.
                  </p>
                  <Link to="/profile">Manage personal settings</Link>
                </details>
                <Button variant="secondary" onClick={workspace.reload}>
                  Refresh workspace data
                </Button>
              </div>
            </details>
          </section>
        )}
        {error && (
          <p role="alert" className="error page">
            {error}
          </p>
        )}
        <div
          key={workspace?.revision ?? 0}
          data-show-insights={
            workspace?.preferences?.dashboard.showInsights ?? true
          }
          data-density={
            workspace?.preferences?.dashboard.density ?? "comfortable"
          }
        >
          {children}
        </div>
      </div>
    </div>
  );
}
Shell.propTypes = { children: PropTypes.node.isRequired };
