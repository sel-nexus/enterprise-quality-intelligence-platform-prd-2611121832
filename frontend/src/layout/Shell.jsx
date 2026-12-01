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
  const { session, logout, refresh } = useSession();
  const [unread,setUnread]=useState(null);
  const [notificationError,setNotificationError]=useState("");
  useEffect(()=>{let active=true;async function update(){try{const result=await notifications({pageSize:1});if(active){setUnread(result.unreadCount);setNotificationError("");}}catch(e){if(active)setNotificationError(e.message);}}update();const timer=setInterval(update,15000);window.addEventListener("eqip:notifications-changed",update);return()=>{active=false;clearInterval(timer);window.removeEventListener("eqip:notifications-changed",update);};},[session.user.id]);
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
          <Link to="/admin" aria-current={location.pathname==="/admin"?"page":undefined}>Administration</Link>
          <Link to="/admin?tab=audit">EQE Log</Link>
          <Link to="/demand" aria-current={location.pathname === "/demand" ? "page" : undefined}>Demand Management</Link>
          <Link to="/graph" aria-current={location.pathname === "/graph" ? "page" : undefined}>Enterprise Knowledge Graph</Link>
          <Link to="/agents" aria-current={location.pathname === "/agents" ? "page" : undefined}>AI Agent Workforce</Link>
          <Link to="/intelligence" aria-current={location.pathname === "/intelligence" ? "page" : undefined}>Quality intelligence</Link>
          <Link to="/production" aria-current={location.pathname === "/production" ? "page" : undefined}>Production quality</Link>
          <Link to="/integrations" aria-current={location.pathname === "/integrations" ? "page" : undefined}>Integrations and notifications</Link>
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
            My quality dashboard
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
          <Link to="/integrations?tab=notifications" aria-label={`Notifications, ${unread??"loading"} unread`}><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 9a6 6 0 0 1 12 0v6l2 3H4l2-3Z M10 21h4"/></svg> {unread??"…"}</Link>
          {notificationError&&<span role="status">Notifications unavailable</span>}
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
