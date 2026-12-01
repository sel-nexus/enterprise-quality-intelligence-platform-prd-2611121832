/** Restore backend preferences and keep shareable active workspace filters in the URL. */
import { createContext, useContext, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "./SessionContext";
import { commonFilters } from "../layout/navigation";
import * as client from "../features/profile/client";
const Context = createContext(null);
/** Own persisted settings and refresh all mounted consumers after saves. */
export function WorkspaceProvider({ children }) {
  const { session } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [preferences, setPreferences] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  async function reload() {
    if (!session) return;
    setLoading(true);
    setError("");
    try {
      setPreferences(await client.preferences());
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    let active = true;
    setPreferences(null);
    setError("");
    if (session) {
      setLoading(true);
      client
        .preferences()
        .then((v) => {
          if (active) setPreferences(v);
        })
        .catch((e) => {
          if (active) setError(e.message);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [session?.user.id]);
  async function save(changes) {
    const value = await client.savePreferences({
      version: preferences.version,
      ...changes,
    });
    setPreferences(value);
    setRevision((v) => v + 1);
    return value;
  }
  function filters(changes) {
    const p = new URLSearchParams(location.search);
    const supported = commonFilters(location.pathname);
    for (const [k, v] of Object.entries(changes)) {
      if (
        (k === "segmentId" && !supported.segment) ||
        (k === "q" && !supported.search)
      )
        continue;
      const dateKey =
        k === "startDate"
          ? supported.dates[0]
          : k === "endDate"
            ? supported.dates[1]
            : null;
      if (["startDate", "endDate"].includes(k) && !dateKey) continue;
      const key = dateKey ?? k;
      const value = dateKey && v ? `${v}T00:00:00.000Z` : v;
      value ? p.set(key, value) : p.delete(key);
    }
    p.delete("page");
    for (const key of ["id", "detail", "scenarioId"]) p.delete(key);
    navigate(location.pathname + (p.size ? "?" + p : ""));
  }
  return (
    <Context.Provider
      value={{ preferences, error, loading, reload, save, filters, revision }}
    >
      {children}
    </Context.Provider>
  );
}
WorkspaceProvider.propTypes = { children: PropTypes.node.isRequired };
/** Read the workspace provider only inside its authenticated application tree. */
export function useWorkspace() {
  return useContext(Context);
}
