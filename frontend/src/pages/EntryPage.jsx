/** Explain the internal, simulated identity entry point without a marketing site. */
import { Link } from "react-router-dom";
import { BrandLogo } from "../components/BrandLogo";
/** Route users to working sign-in and pending intake journeys. */
export default function EntryPage() {
  return (
    <main className="page stack" id="main">
      <BrandLogo />
      <p className="muted">AI Native Enterprise Quality Platform</p>
      <h1>Enterprise quality starts with trusted access.</h1>
      <p>
        EQIP connects quality teams through governed identities and scoped
        workspaces. This development environment uses synthetic accounts and
        simulated SSO; your session and access requests persist in PostgreSQL.
      </p>
      <nav className="stack" aria-label="Get started">
        <Link to="/login">Sign in to EQIP</Link>
        <Link to="/access-request">Request access</Link>
      </nav>
    </main>
  );
}
