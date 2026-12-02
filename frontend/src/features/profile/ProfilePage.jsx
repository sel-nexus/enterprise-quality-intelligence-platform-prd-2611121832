/** Manage own details, readonly role context and persisted personal workspace settings. */
import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useSession } from "../../context/SessionContext";
import { useWorkspace } from "../../context/WorkspaceContext";
import { Shell } from "../../layout/Shell";
import { visibleNavigation } from "../../layout/navigation";
import { Button } from "../../components/Button";
import * as client from "./client";
import { listApplications } from "../applications/client";
/** Provide retryable load, conflict and save states without browser business storage. */
export default function ProfilePage() {
  const {
    session,
    loading: sessionLoading,
    updateProfile,
    readSignal,
  } = useSession();
  const workspace = useWorkspace();
  const [applications, setApplications] = useState([]);
  const [appPage, setAppPage] = useState(1);
  const [appTotal, setAppTotal] = useState(0);
  const [bookmarkPage, setBookmarkPage] = useState(1);
  const [bookmarkTotal, setBookmarkTotal] = useState(0);
  const [filterPage, setFilterPage] = useState(1);
  const [profileDraft, setProfileDraft] = useState(null);
  const [profile, setProfile] = useState(null);
  const [bookmarks, setBookmarks] = useState([]);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const loadController = useRef(null);
  const mounted = useRef(false);
  /** Cancel superseded reads and stop the dependent application request after cleanup. */
  async function load() {
    if (!mounted.current || !session || readSignal?.aborted) return;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const abort = () => controller.abort();
    readSignal?.addEventListener("abort", abort, { once: true });
    const current = () => mounted.current && !controller.signal.aborted;
    setError("");
    try {
      const [p, b] = await Promise.all([
        client.profile(controller.signal),
        client.bookmarks(
          { page: bookmarkPage, pageSize: 20 },
          controller.signal,
        ),
      ]);
      if (!current()) return;
      setProfile(p);
      setProfileDraft(p);
      setBookmarks(b.items);
      setBookmarkTotal(b.total ?? b.items.length);
      try {
        const apps = await listApplications(
          { page: appPage, pageSize: 100 },
          controller.signal,
        );
        if (!current()) return;
        setApplications(apps.items);
        setAppTotal(apps.total ?? apps.items.length);
      } catch (failure) {
        if (
          current() &&
          failure.name !== "AbortError" &&
          failure.status !== 403
        )
          setError(failure.message);
      }
    } catch (e) {
      if (current() && e.name !== "AbortError") setError(e.message);
    } finally {
      readSignal?.removeEventListener("abort", abort);
    }
  }
  useEffect(() => {
    mounted.current = true;
    if (session) load();
    return () => {
      mounted.current = false;
      loadController.current?.abort();
    };
  }, [session?.user.id, appPage, bookmarkPage, readSignal]);
  useEffect(() => {
    if (workspace?.preferences) setDraft(workspace.preferences);
  }, [workspace?.preferences]);
  async function action(work) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await work();
      setStatus("Saved on the server.");
    } catch (e) {
      setError(
        e.status === 409
          ? "This record changed. Reload before saving again."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  if (sessionLoading)
    return (
      <main id="main" className="page" role="status">
        Restoring session…
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page stack">
        <h1>My Profile</h1>
        <p>
          Role assignments are managed by your administrator, never by personal
          settings.
        </p>
        {(error || workspace?.error) && (
          <p role="alert">{error || workspace.error}</p>
        )}
        <Button
          variant="secondary"
          onClick={() => {
            load();
            workspace.reload();
          }}
        >
          Reload profile and preferences
        </Button>
        {status && <p role="status">{status}</p>}
        {!profile && <p role="status">Loading profile…</p>}
        {profile && (
          <form
            className="card stack"
            aria-label="Profile details"
            onSubmit={(e) => {
              e.preventDefault();
              action(async () => {
                const p = await client.saveProfile({
                  version: profile.version,
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                });
                setProfile(p);
                setProfileDraft(p);
                updateProfile(p);
              });
            }}
          >
            <h2>Profile details</h2>
            <p>
              Login: {profile.email} · Role: {profile.role}
            </p>
            <label>
              Name
              <input
                name="name"
                value={profileDraft?.name ?? ""}
                onChange={(e) =>
                  setProfileDraft({ ...profileDraft, name: e.target.value })
                }
                required
                maxLength={100}
              />
            </label>
            <label>
              Contact email
              <input
                name="contactEmail"
                type="email"
                value={profileDraft?.contactEmail ?? ""}
                onChange={(e) =>
                  setProfileDraft({
                    ...profileDraft,
                    contactEmail: e.target.value,
                  })
                }
              />
            </label>
            <label>
              Contact phone
              <input
                name="contactPhone"
                value={profileDraft?.contactPhone ?? ""}
                onChange={(e) =>
                  setProfileDraft({
                    ...profileDraft,
                    contactPhone: e.target.value,
                  })
                }
                maxLength={30}
              />
            </label>
            <Button type="submit" busy={busy}>
              Save profile
            </Button>
          </form>
        )}
        {!draft && <p role="status">Loading preferences…</p>}
        {draft && (
          <form
            className="card stack"
            aria-label="Workspace preferences"
            onSubmit={(e) => {
              e.preventDefault();
              action(() =>
                workspace.save({
                  defaultLandingPage: draft.defaultLandingPage,
                  dashboard: draft.dashboard,
                  ai: draft.ai,
                  notifications: draft.notifications,
                  favoriteApplicationIds: draft.favoriteApplicationIds,
                  favoriteSegmentIds: draft.favoriteSegmentIds,
                  savedFilters: draft.savedFilters,
                }),
              );
            }}
          >
            <h2>Workspace preferences</h2>
            <Link to="/integrations?tab=notifications">
              Manage notification delivery channels and triggers
            </Link>
            <label>
              Default landing page
              <select
                value={draft.defaultLandingPage}
                onChange={(e) =>
                  setDraft({ ...draft, defaultLandingPage: e.target.value })
                }
              >
                {visibleNavigation(session).map(([path, label]) => (
                  <option key={path} value={path}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Dashboard view
              <select
                value={draft.dashboard.view}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dashboard: { ...draft.dashboard, view: e.target.value },
                  })
                }
              >
                {[
                  "executive",
                  "segment",
                  "application",
                  "quality",
                  "adoption",
                  "automation",
                ].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Dashboard density
              <select
                value={draft.dashboard.density}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dashboard: { ...draft.dashboard, density: e.target.value },
                  })
                }
              >
                <option>comfortable</option>
                <option>compact</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.dashboard.showInsights}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dashboard: {
                      ...draft.dashboard,
                      showInsights: e.target.checked,
                    },
                  })
                }
              />
              Show dashboard insights
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.ai.enabled}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    ai: { ...draft.ai, enabled: e.target.checked },
                  })
                }
              />
              Enable assistant shortcut
            </label>
            <label>
              Assistant verbosity
              <select
                value={draft.ai.verbosity}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    ai: { ...draft.ai, verbosity: e.target.value },
                  })
                }
              >
                <option>concise</option>
                <option>detailed</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.notifications.showBell}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    notifications: { showBell: e.target.checked },
                  })
                }
              />
              Show notification bell
            </label>
            <fieldset>
              <legend>Favorite segments</legend>
              {[
                ...new Map(
                  session.scopes.map((s) => [s.segmentId, s]),
                ).values(),
              ].map((s) => (
                <label key={s.segmentId}>
                  <input
                    type="checkbox"
                    checked={draft.favoriteSegmentIds.includes(s.segmentId)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        favoriteSegmentIds: e.target.checked
                          ? [...draft.favoriteSegmentIds, s.segmentId]
                          : draft.favoriteSegmentIds.filter(
                              (id) => id !== s.segmentId,
                            ),
                      })
                    }
                  />
                  {s.segmentName}
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>Favorite applications</legend>
              {applications.map((s) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    checked={draft.favoriteApplicationIds.includes(s.id)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        favoriteApplicationIds: e.target.checked
                          ? [
                              ...new Set([
                                ...draft.favoriteApplicationIds,
                                s.id,
                              ]),
                            ]
                          : draft.favoriteApplicationIds.filter(
                              (id) => id !== s.id,
                            ),
                      })
                    }
                  />
                  {s.name}
                </label>
              ))}
            </fieldset>
            <Button
              type="button"
              variant="secondary"
              disabled={appPage <= 1}
              onClick={() => setAppPage((p) => p - 1)}
            >
              Previous applications
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={appPage * 100 >= appTotal}
              onClick={() => setAppPage((p) => p + 1)}
            >
              Next applications
            </Button>
            <Button type="submit" busy={busy}>
              Save preferences
            </Button>
            <h3>Saved filters</h3>
            {!draft.savedFilters.length && (
              <p>
                No saved filters. Save the active view from the workspace
                header.
              </p>
            )}
            {draft.savedFilters
              .slice((filterPage - 1) * 10, filterPage * 10)
              .map((v, i) => (
                <div key={i}>
                  <Link to={v.path}>{v.name}</Link>
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        savedFilters: draft.savedFilters.filter(
                          (_, n) => n !== (filterPage - 1) * 10 + i,
                        ),
                      })
                    }
                  >
                    Remove saved filter {v.name}
                  </Button>
                </div>
              ))}
          </form>
        )}
        <Button
          variant="secondary"
          disabled={filterPage <= 1}
          onClick={() => setFilterPage((p) => p - 1)}
        >
          Previous saved filters
        </Button>
        <Button
          variant="secondary"
          disabled={filterPage * 10 >= (draft?.savedFilters.length ?? 0)}
          onClick={() => setFilterPage((p) => p + 1)}
        >
          Next saved filters
        </Button>
        <section className="card stack">
          <h2>Bookmarks</h2>
          {!bookmarks.length && (
            <p>
              No bookmarks yet. Bookmark the active workspace from its header.
            </p>
          )}
          <Button
            variant="secondary"
            disabled={bookmarkPage <= 1}
            onClick={() => setBookmarkPage((p) => p - 1)}
          >
            Previous bookmarks
          </Button>
          <Button
            variant="secondary"
            disabled={bookmarkPage * 20 >= bookmarkTotal}
            onClick={() => setBookmarkPage((p) => p + 1)}
          >
            Next bookmarks
          </Button>
          {bookmarks.map((b) => (
            <div key={b.id}>
              <Link to={b.path}>{b.name}</Link>
              <Button
                variant="secondary"
                busy={busy}
                onClick={() =>
                  action(async () => {
                    await client.removeBookmark(b.id, b.version);
                    await load();
                  })
                }
              >
                Delete bookmark {b.name}
              </Button>
            </div>
          ))}
        </section>
      </main>
    </Shell>
  );
}
