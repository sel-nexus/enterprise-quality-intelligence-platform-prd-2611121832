/** Provide the minimum responsive identity shell without dangling feature navigation. */
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import PropTypes from "prop-types";
import { BrandLogo } from "../components/BrandLogo";
import { Button } from "../components/Button";
import { useSession } from "../context/SessionContext";
/** Keep identity, refresh, and persisted logout usable on small screens. */
export function Shell({ children }) {
  const location = useLocation();
  const { session, logout, refresh } = useSession();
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
          <Link to="/governance" aria-current={location.pathname === "/governance" ? "page" : undefined}>Governance</Link>
          <Link
            to="/releases"
            aria-current={
              location.pathname === "/releases" ? "page" : undefined
            }
          >
            Release readiness
          </Link>
          <Link
            to="/testdata"
            aria-current={
              location.pathname === "/testdata" ? "page" : undefined
            }
          >
            Test data operations
          </Link>
          <Link
            to="/environments"
            aria-current={
              location.pathname === "/environments" ? "page" : undefined
            }
          >
            Environments
          </Link>
          <Link
            to="/scheduling"
            aria-current={
              location.pathname === "/scheduling" ? "page" : undefined
            }
          >
            Scheduling and automation
          </Link>
          <Link
            to="/executions"
            aria-current={
              location.pathname === "/executions" ? "page" : undefined
            }
          >
            HTH executions
          </Link>
          <Link
            to="/overview"
            aria-current={
              location.pathname === "/overview" ? "page" : undefined
            }
          >
            My access overview
          </Link>
          <Link
            to="/applications"
            aria-current={
              location.pathname === "/applications" ? "page" : undefined
            }
          >
            Application Master
          </Link>
          <Link
            to="/application-assets"
            aria-current={
              location.pathname === "/application-assets" ? "page" : undefined
            }
          >
            Connected application assets
          </Link>
          <Link
            to="/repository"
            aria-current={
              location.pathname === "/repository" ? "page" : undefined
            }
          >
            Test repository
          </Link>
          <Link
            to="/sprint"
            aria-current={location.pathname === "/sprint" ? "page" : undefined}
          >
            In-sprint quality
          </Link>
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
        {error && (
          <p role="alert" className="error page">
            {error}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
Shell.propTypes = { children: PropTypes.node.isRequired };
