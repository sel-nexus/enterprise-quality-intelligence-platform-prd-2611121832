import { preferences } from "../features/profile/client";
/** Restore server cookie sessions and clear UI identity on authenticated expiry. */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import * as client from "../features/identity/client";
import { setCsrfToken } from "../api/http";
const SessionContext = createContext(null);
/** Own current server identity, restoration failures, and lifecycle actions. */
export function SessionProvider({ children }) {
  const generation = useRef(0);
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
    setLoading(true);
    setError(null);
    try {
      accept(await client.me());
    } catch (failure) {
      accept(null);
      if (failure.status !== 401) setError(failure.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    let active = true;
    const initialGeneration = generation.current;
    client
      .me(false)
      .then((value) => {
        if (active && initialGeneration === generation.current) accept(value);
      })
      .catch((failure) => {
        if (
          active &&
          initialGeneration === generation.current &&
          failure.status !== 401
        )
          setError(failure.message);
      })
      .finally(() => {
        if (active && initialGeneration === generation.current)
          setLoading(false);
      });
    const expire = () => accept(null);
    window.addEventListener("eqip:session-expired", expire);
    return () => {
      active = false;
      window.removeEventListener("eqip:session-expired", expire);
    };
  }, []);
  /** Authenticate and apply only the server-returned role and assignments. */
  async function login(data) {
    generation.current += 1;
    const value = await client.login(data);
    setError(null);
    setLoading(false);
    setCsrfToken(value.csrfToken);
    const settings = await preferences();
    accept({ ...value, defaultLandingPage: settings.defaultLandingPage });
    return settings;
  }
  /** Clear identity only after persisted logout or confirmed expiry. */
  async function logout() {
    await client.logout();
    accept(null);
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
      value={{ session, loading, error, refresh, login, logout, updateProfile }}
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
