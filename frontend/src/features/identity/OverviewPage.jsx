/** Render current persisted identity and assignments rather than fabricated dashboard metrics. */
import { Navigate } from "react-router-dom";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
/** Gate the workspace and expose loading, outage, and empty assignment states. */
export default function OverviewPage() {
  const { session, loading, error, refresh } = useSession();
  if (loading)
    return (
      <main className="page" aria-live="polite">
        Restoring your session…
      </main>
    );
  if (error)
    return (
      <main className="page stack">
        <p role="alert">{error}</p>
        <Button onClick={refresh}>Retry session</Button>
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main className="page stack" id="main">
        <section>
          <p className="muted">YOUR SCOPED WORKSPACE</p>
          <h1>Welcome, {session.user.name}</h1>
          <p>
            Your assigned role is {session.user.role}. The server resolves
            access on every request.
          </p>
        </section>
        <section className="card">
          <h2>Identity and session</h2>
          <dl>
            <dt>Email</dt>
            <dd>{session.user.email}</dd>
            <dt>Authentication</dt>
            <dd>{session.user.authenticationSource}</dd>
            <dt>Last login</dt>
            <dd>
              {session.user.lastLogin
                ? new Date(session.user.lastLogin).toLocaleString()
                : "Not recorded"}
            </dd>
            <dt>Session expires</dt>
            <dd>{new Date(session.expiresAt).toLocaleString()}</dd>
          </dl>
        </section>
        <section className="card">
          <h2>Assigned scope</h2>
          {session.scopes.length ? (
            <ul>
              {session.scopes.map((scope) => (
                <li key={scope.id}>
                  {scope.segmentName} ·{" "}
                  {scope.applicationName ?? "Segment assignment"} · {scope.role}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              No segment or application assignments. Contact your administrator;
              access is denied by default.
            </p>
          )}
          {session.permissions.length > 0 && (
            <p>
              Platform permissions:{" "}
              {session.permissions
                .map((grant) => `${grant.resource}: ${grant.permission}`)
                .join(", ")}
            </p>
          )}
        </section>
      </main>
    </Shell>
  );
}
