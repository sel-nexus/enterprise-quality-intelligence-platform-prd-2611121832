/** Present explicit simulated SSO credentials with accessible validation. */
import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useSession } from "../../context/SessionContext";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
/** Authenticate through the backend and route to the current identity workspace. */
export default function LoginPage() {
  const { session, login } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fields, setFields] = useState({});
  if (session)
    return <Navigate to={session.defaultLandingPage ?? "/overview"} replace />;
  /** Validate required fields before submitting the explicit credential pair. */
  async function submit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const invalid = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))
      invalid.email = "Enter a valid email address.";
    if (!data.password) invalid.password = "Enter your password.";
    setFields(invalid);
    setError(null);
    if (Object.keys(invalid).length) return;
    setBusy(true);
    try {
      const settings = await login(data);
      navigate(settings?.defaultLandingPage ?? "/overview");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="page identity-grid" id="main">
      <section>
        <p className="muted">INTERNAL QUALITY WORKSPACE</p>
        <h1>Sign in to EQIP</h1>
        <p>
          Use your assigned identity. Roles and application access are resolved
          by the server, not selected here.
        </p>
        <p className="notice">
          Development simulation: no live enterprise identity provider is
          contacted.
        </p>
        <p className="muted">
          Synthetic login: reader@eqip.example or admin@eqip.example. Password:
          EqipDemo!2026.
        </p>
        <Link to="/access-request">Request access</Link>
      </section>
      <form
        className="card stack"
        onSubmit={submit}
        noValidate
        aria-label="Sign in"
      >
        <h2>Simulated SSO</h2>
        <FormField
          id="email"
          name="email"
          label="Email"
          type="email"
          autoComplete="username"
          required
          error={fields.email}
        />
        <FormField
          id="password"
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          error={fields.password}
        />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <Button type="submit" busy={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        <Link to="/">Back to EQIP entry</Link>
      </form>
    </main>
  );
}
