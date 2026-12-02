import { preferences } from "../features/profile/client";
/** Restore server cookie sessions and clear UI identity on authenticated expiry. */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import * as client from "../features/identity/client";
import { setCsrfToken, setSessionReadSignal } from "../api/http";
const SessionContext = createContext(null);
/** Own current server identity, restoration failures, and lifecycle actions. */
export function SessionProvider({ children }) {
  const generation = useRef(0);
  const reads = useRef(new AbortController());
  const signingOut = useRef(false);
  const [readSignal, setReadSignal] = useState(reads.current.signal);
  /** Invalidate stale continuations before changing the server session. */
  function cancelReads() {
    generation.current += 1;
    reads.current.abort();
  }
  /** Resume reads only with a fresh lifecycle, never an aborted signal. */
  function resumeReads() {
    reads.current = new AbortController();
    setSessionReadSignal(reads.current.signal);
    setReadSignal(reads.current.signal);
  }
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  /** Commit a public projection and its CSRF proof in memory only. */
  function accept(value) {
    setSession(value);
    setCsrfToken(value?.csrfToken ?? null);
  }
  /** Refresh identity; distinguish unauthenticated state from server outage. */
  async function refresh() {
    if (signingOut.current) return;
    const current = generation.current;
    setLoading(true);
    setError(null);
    try {
      const value = await client.me(true, reads.current.signal);
      if (current === generation.current) accept(value);
    } catch (failure) {
      if (current !== generation.current || failure.name === "AbortError")
        return;
      accept(null);
      if (failure.status !== 401) setError(failure.message);
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    let active = true;
    resumeReads();
    const initialGeneration = generation.current;
    client
      .me(false, reads.current.signal)
      .then((value) => {
        if (active && initialGeneration === generation.current) accept(value);
      })
      .catch((failure) => {
        if (
          active &&
          initialGeneration === generation.current &&
          failure.status !== 401 &&
          failure.name !== "AbortError"
        )
          setError(failure.message);
      })
      .finally(() => {
        if (active && initialGeneration === generation.current)
          setLoading(false);
      });
    const expire = () => {
      cancelReads();
      accept(null);
      setLoading(false);
    };
    window.addEventListener("eqip:session-expired", expire);
    return () => {
      active = false;
      cancelReads();
      setSessionReadSignal(null);
      window.removeEventListener("eqip:session-expired", expire);
    };
  }, []);
  /** Authenticate and apply only the server-returned role and assignments. */
  async function login(data) {
    if (signingOut.current) throw new Error("Sign out is still in progress.");
    cancelReads();
    resumeReads();
    const current = generation.current;
    const value = await client.login(data);
    if (current !== generation.current)
      throw new DOMException("Login cancelled", "AbortError");
    setError(null);
    setLoading(false);
    setCsrfToken(value.csrfToken);
    const settings = await preferences(reads.current.signal);
    if (current !== generation.current)
      throw new DOMException("Login cancelled", "AbortError");
    accept({ ...value, defaultLandingPage: settings.defaultLandingPage });
    return settings;
  }
  /** Clear identity only after persisted logout or confirmed expiry. */
  async function logout() {
    if (signingOut.current) return;
    signingOut.current = true;
    cancelReads();
    setLoading(false);
    try {
      await client.logout();
      accept(null);
    } catch (failure) {
      resumeReads();
      throw failure;
    } finally {
      signingOut.current = false;
    }
  }
  /** Apply only the server-confirmed own display name without replacing authority. */
  function updateProfile(profile) {
    setSession((value) =>
      value && value.user.id === profile.id
        ? { ...value, user: { ...value.user, name: profile.name } }
        : value,
    );
  }
  return (
    <SessionContext.Provider
      value={{
        session,
        loading,
        error,
        readSignal,
        refresh,
        login,
        logout,
        updateProfile,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}
SessionProvider.propTypes = { children: PropTypes.node.isRequired };
/** Read identity lifecycle operations from the single provider. */
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("Session provider is required");
  return value;
}
