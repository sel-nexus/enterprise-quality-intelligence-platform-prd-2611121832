/** Collect pending access intake without exposing any privileged signup action. */
import { useState } from "react";
import { Link } from "react-router-dom";
import { requestAccess } from "./client";
import { FormField } from "../../components/FormField";
import { Button } from "../../components/Button";
/** Submit a referenced role and segment for later administrator review. */
export default function AccessRequestPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [fields, setFields] = useState({});
  const [result, setResult] = useState(null);
  /** Validate per-field intake constraints before requesting server persistence. */
  async function submit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const invalid = {};
    if (data.name.trim().length < 2)
      invalid.name = "Enter at least two characters.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))
      invalid.email = "Enter a valid email address.";
    if (!data.requestedRole.trim())
      invalid.requestedRole = "Enter a recognized role.";
    if (!/^[0-9a-f-]{36}$/i.test(data.segmentId))
      invalid.segmentId =
        "Enter the segment ID supplied by your administrator.";
    if (data.reason.trim().length < 10)
      invalid.reason = "Explain the need in at least ten characters.";
    setFields(invalid);
    setError(null);
    if (Object.keys(invalid).length) return;
    setBusy(true);
    try {
      setResult(await requestAccess(data));
    } catch (failure) {
      setError(failure.message);
      setFields(
        Object.fromEntries(
          Object.entries(failure.fields ?? {}).map(([key, messages]) => [
            key,
            messages[0],
          ]),
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="page identity-grid" id="main">
      <section>
        <h1>Request EQIP access</h1>
        <p>
          Requests remain pending until an authorized administrator reviews
          them. Submitting does not create a sign-in account or grant
          permissions.
        </p>
        <p className="muted">
          Ask your administrator for the segment ID and role. For the synthetic
          Insurance segment, use 10000000-0000-4000-8000-000000000001 and Read
          Only User.
        </p>
        <Link to="/login">Return to sign in</Link>
      </section>
      {result ? (
        <section className="card stack" aria-live="polite">
          <h2>Request received</h2>
          <p>Status: {result.status}. No access has been granted.</p>
          <p>Request reference: {result.id}</p>
          <Link to="/login">Continue to sign in</Link>
        </section>
      ) : (
        <form
          className="card stack"
          onSubmit={submit}
          noValidate
          aria-label="Request access"
        >
          <FormField
            id="name"
            name="name"
            label="Full name"
            required
            maxLength={100}
            error={fields.name}
          />
          <FormField
            id="request-email"
            name="email"
            label="Email"
            type="email"
            required
            maxLength={254}
            error={fields.email}
          />
          <FormField
            id="requestedRole"
            name="requestedRole"
            label="Requested role"
            required
            maxLength={100}
            error={fields.requestedRole}
          />
          <FormField
            id="segmentId"
            name="segmentId"
            label="Segment ID"
            required
            error={fields.segmentId}
          />
          <FormField
            id="reason"
            name="reason"
            label="Business reason"
            multiline
            required
            maxLength={1000}
            error={fields.reason}
          />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <Button type="submit" busy={busy}>
            {busy ? "Submitting…" : "Submit access request"}
          </Button>
        </form>
      )}
    </main>
  );
}
