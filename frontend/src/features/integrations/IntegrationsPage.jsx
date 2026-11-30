/** Present persisted simulations, configuration, attempt history and personal notification controls. */
import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import * as client from "./client";
/** Manage own read state and delivery preferences, with conflict drafts preserved. */
export function NotificationControls() {
  const [params, setParams] = useSearchParams();
  const notificationQuery = Object.fromEntries(
    [...params]
      .filter(([key]) => key.startsWith("notification"))
      .map(([key, value]) => [key.slice(12), value]),
  );
  function notificationFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set("notification" + key, value);
    else next.delete("notification" + key);
    if (key !== "page") next.delete("notificationpage");
    setParams(next);
  }
  const [data, setData] = useState(null);
  const [prefs, setPrefs] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [fields, setFields] = useState({});
  async function load() {
    try {
      const [n, p] = await Promise.all([
        client.notifications({ pageSize: 20, ...notificationQuery }),
        client.preferences(),
      ]);
      setData(n);
      setPrefs(p);
      setError("");
    } catch (e) {
      setFields(e.fields || {});
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
  }, [JSON.stringify(notificationQuery)]);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setFields({});
    try {
      setPrefs(
        await client.savePreferences({
          version: prefs.version,
          channels: prefs.channels,
          triggers: prefs.triggers,
        }),
      );
      setMessage("Notification preferences saved");
      window.dispatchEvent(new Event("eqip:notifications-changed"));
    } catch (e) {
      setFields(e.fields || {});
      setError(
        e.status === 409
          ? "Preferences changed. Reload before resubmitting."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  async function mark(row) {
    setBusy(true);
    try {
      await client.readState({
        id: row.id,
        version: row.version,
        read: !row.readAt,
      });
      await load();
      window.dispatchEvent(new Event("eqip:notifications-changed"));
    } catch (e) {
      setFields(e.fields || {});
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="notifications-heading">
      <h2 id="notifications-heading">My notifications</h2>
      {error && <p role="alert">{error}</p>}
      <Button variant="secondary" onClick={load}>
        Reload notifications
      </Button>
      <div className="environment-form">
        {[
          [
            "sort",
            "Sort notifications",
            ["createdAt", "trigger", "channel"],
            "createdAt",
          ],
          ["direction", "Notification direction", ["asc", "desc"], "desc"],
          [
            "channel",
            "Notification channel",
            ["", "InApp", "Email", "Microsoft Teams", "Slack"],
            "",
          ],
          ["trigger", "Notification trigger", ["", ...client.triggers], ""],
          ["unread", "Read status", ["", "true", "false"], ""],
        ].map(([key, label, values, fallback]) => (
          <label key={key}>
            {label}
            <select
              value={notificationQuery[key] || fallback}
              onChange={(e) => notificationFilter(key, e.target.value)}
            >
              {values.map((value) => (
                <option key={value} value={value}>
                  {value || "All"}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {!data ? (
        <p role="status">Loading notifications…</p>
      ) : (
        <>
          <p role="status">{data.unreadCount} unread in-app alerts</p>
          {!data.items.length && <p>No notifications in your current scope.</p>}
          <ul>
            {data.items.map((row) => (
              <li key={row.id}>
                {row.trigger} · {row.channel} · {row.deliveryStatus} (simulated){" "}
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => mark(row)}
                >
                  {row.readAt ? "Mark unread" : "Mark read"}
                </Button>
              </li>
            ))}
          </ul>
          <Button
            variant="secondary"
            disabled={!data.page || data.page <= 1}
            onClick={() => notificationFilter("page", String(data.page - 1))}
          >
            Previous notification page
          </Button>
          <Button
            variant="secondary"
            disabled={!data.page || data.page * data.pageSize >= data.total}
            onClick={() => notificationFilter("page", String(data.page + 1))}
          >
            Next notification page
          </Button>
        </>
      )}
      {prefs && (
        <form onSubmit={save}>
          <h3>Notification preferences</h3>
          <p>
            External delivery is simulated. Future workflow triggers activate
            only when their owning features exist.
          </p>
          <fieldset>
            <legend>Channels</legend>
            {["InApp", "Email", "Microsoft Teams", "Slack"].map((channel) => (
              <label key={channel}>
                <input
                  type="checkbox"
                  checked={prefs.channels.includes(channel)}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      channels: e.target.checked
                        ? [...prefs.channels, channel]
                        : prefs.channels.filter((x) => x !== channel),
                    })
                  }
                />
                {channel}
              </label>
            ))}
          </fieldset>
          <fieldset
            aria-invalid={!!fields.triggers}
            aria-describedby={fields.triggers ? "triggers-error" : undefined}
          >
            <legend>Enabled triggers</legend>
            {client.triggers.map((trigger) => (
              <label key={trigger}>
                <input
                  type="checkbox"
                  checked={prefs.triggers.includes(trigger)}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      triggers: e.target.checked
                        ? [...prefs.triggers, trigger]
                        : prefs.triggers.filter((x) => x !== trigger),
                    })
                  }
                />
                {trigger}
              </label>
            ))}
          </fieldset>
          {fields.triggers && (
            <p id="triggers-error" role="alert">
              {fields.triggers.join(" ")}
            </p>
          )}
          {fields.channels && <p role="alert">{fields.channels.join(" ")}</p>}
          <Button busy={busy}>Save notification preferences</Button>
          <p role="status">{message}</p>
        </form>
      )}
    </section>
  );
}
/** Preserve inherited Vital Integrity and URL-backed catalog filters and selected history. */
export default function IntegrationsPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [records, setRecords] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [fields, setFields] = useState({});
  const id = params.get("id");
  const serialized = params.toString();
  async function load() {
    setError("");
    setFields({});
    try {
      const q = Object.fromEntries(
        [...params].filter(([key]) => !key.startsWith("notification")),
      );
      delete q.id;
      delete q.tab;
      delete q.historyPage;
      delete q.historySort;
      delete q.historyDirection;
      const rows = await client.list(q);
      setResult(rows);
      if (id) {
        const [row, h] = await Promise.all([
          client.detail(id),
          client.history(id, {
            page: params.get("historyPage") || 1,
            sort: params.get("historySort") || "createdAt",
            direction: params.get("historyDirection") || "desc",
          }),
        ]);
        setSelected(row);
        setRecords(h);
        setDraft({
          ownerId: row.ownerId,
          connectionStatus: ["Ready", "Disabled"].includes(row.connectionStatus)
            ? row.connectionStatus
            : "Ready",
          syncFrequency: row.syncFrequency,
          authenticationMethod: row.authenticationMethod,
          dataObjects: row.dataObjects,
          retryLimit: row.retryLimit,
          retryDelayMs: row.retryDelayMs,
          simulationScenario: row.simulationScenario,
        });
      } else {
        setSelected(null);
        setRecords(null);
      }
    } catch (e) {
      setFields(e.fields || {});
      setError(e.message);
    }
  }
  useEffect(() => {
    if (session) load();
  }, [serialized, session?.user.id]);
  useEffect(() => {
    if (!selected || !["Queued", "Running"].includes(selected.connectionStatus))
      return;
    const timer = setInterval(() => load(), 1000);
    return () => clearInterval(timer);
  }, [selected?.connectionStatus, id]);
  function filter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (!["page", "id", "historyPage"].includes(key)) next.delete("page");
    setParams(next);
  }
  function allowed(permission) {
    return (
      session?.permissions?.some(
        (p) => p.resource === "integrations" && p.permission === permission,
      ) ||
      session?.scopes?.some(
        (x) =>
          x.segmentId === selected?.segmentId &&
          (!x.applicationId || x.applicationId === selected?.applicationId) &&
          x.permissions.some(
            (p) => p.resource === "integrations" && p.permission === permission,
          ),
      )
    );
  }
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setFields({});
    try {
      await client.configure(id, { ...draft, version: selected.version });
      await load();
      setMessage("Simulation configuration saved");
    } catch (e) {
      setFields(e.fields || {});
      setError(
        e.status === 409
          ? "Configuration changed. Reload before resubmitting; your draft is retained."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  async function sync() {
    setBusy(true);
    try {
      await client.sync(id, selected.version);
      setMessage("Simulated sync queued");
      await load();
    } catch (e) {
      setFields(e.fields || {});
      setError(
        e.status === 409 ? "Sync conflict. Reload before retrying." : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  if (loading)
    return (
      <main id="main">
        <p role="status">Loading session…</p>
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main id="main" className="page integrations-page">
        <h1>Integrations</h1>
        <p>
          All catalog connections, SSO and outbound channels are simulated. No
          credentials or live third-party calls. Outcomes are stored in
          PostgreSQL.
        </p>
        {error && <p role="alert">{error}</p>}
        <p role="status">{message}</p>
        <Button variant="secondary" onClick={load}>
          Reload integrations
        </Button>
        <div className="environment-form">
          {[
            ["q", "Search integrations"],
            ["segmentId", "Segment UUID"],
            ["applicationId", "Application UUID"],
            ["ownerId", "Owner UUID"],
          ].map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                value={params.get(key) || ""}
                onChange={(e) => filter(key, e.target.value)}
              />
            </label>
          ))}
          <label>
            Status
            <select
              value={params.get("status") || ""}
              onChange={(e) => filter("status", e.target.value)}
            >
              {["", "Ready", "Disabled", "Queued", "Running", "Failed"].map(
                (x) => (
                  <option key={x} value={x}>
                    {x || "All statuses"}
                  </option>
                ),
              )}
            </select>
          </label>
          {[
            [
              "sort",
              "Sort integrations",
              ["name", "createdAt", "lastSync", "errorCount"],
              "name",
            ],
            ["direction", "Sort direction", ["asc", "desc"], "asc"],
          ].map(([key, label, values, fallback]) => (
            <label key={key}>
              {label}
              <select
                value={params.get(key) || fallback}
                onChange={(e) => filter(key, e.target.value)}
              >
                {values.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          ))}
          <label>
            System type
            <input
              value={params.get("systemType") || ""}
              onChange={(e) => filter("systemType", e.target.value)}
            />
          </label>
        </div>
        {!result ? (
          <p role="status">Loading catalog…</p>
        ) : (
          <>
            <p>{result.total} integrations</p>
            {!result.items.length && (
              <p>
                No matching integrations. Clear filters to broaden the catalog.
              </p>
            )}
            <div className="table-scroll">
              <table>
                <caption>Simulated integration catalog</caption>
                <thead>
                  <tr>
                    {[
                      "Name",
                      "Type",
                      "Owner",
                      "Connection status",
                      "Last sync",
                      "Frequency",
                      "Errors",
                    ].map((x) => (
                      <th key={x} scope="col">
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <button onClick={() => filter("id", row.id)}>
                          {row.name}
                        </button>
                      </td>
                      <td>{row.systemType}</td>
                      <td>{row.owner.name}</td>
                      <td>{row.connectionStatus}</td>
                      <td>{row.lastSync || "Never"}</td>
                      <td>{row.syncFrequency}</td>
                      <td>{row.errorCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button
              variant="secondary"
              disabled={result.page <= 1}
              onClick={() => filter("page", String(result.page - 1))}
            >
              Previous page
            </Button>
            <Button
              variant="secondary"
              disabled={result.page * result.pageSize >= result.total}
              onClick={() => filter("page", String(result.page + 1))}
            >
              Next page
            </Button>
          </>
        )}
        {selected && draft && (
          <section aria-labelledby="detail-heading">
            <h2 id="detail-heading">
              {selected.name} configuration and history
            </h2>
            <p>
              Version {selected.version} · {selected.connectionStatus} ·
              Authentication: {selected.authenticationMethod}
            </p>
            <p>Data objects synced: {selected.dataObjects.join(", ")}</p>
            <p>
              Retry rules: {selected.retryLimit} retries,{" "}
              {selected.retryDelayMs} ms base backoff
            </p>
            <form onSubmit={submit}>
              <fieldset
                disabled={
                  !allowed("Configure") ||
                  busy ||
                  ["Queued", "Running"].includes(selected.connectionStatus)
                }
              >
                <legend>Simulated connection configuration</legend>
                <label>
                  Owner UUID
                  <input
                    aria-invalid={!!fields.ownerId}
                    aria-describedby={
                      fields.ownerId ? "config-ownerId-error" : undefined
                    }
                    value={draft.ownerId}
                    onChange={(e) =>
                      setDraft({ ...draft, ownerId: e.target.value })
                    }
                  />
                </label>
                {[
                  [
                    "connectionStatus",
                    "Connection status",
                    ["Ready", "Disabled"],
                  ],
                  [
                    "syncFrequency",
                    "Sync frequency",
                    ["OnDemand", "Hourly", "Daily", "Weekly"],
                  ],
                  [
                    "authenticationMethod",
                    "Authentication method",
                    [
                      "Simulated OAuth2",
                      "Simulated SAML",
                      "Simulated API Token",
                      "None",
                    ],
                  ],
                  [
                    "simulationScenario",
                    "Simulation scenario",
                    ["success", "transient", "failure"],
                  ],
                ].map(([key, label, values]) => (
                  <label key={key}>
                    {label}
                    <select
                      aria-invalid={!!fields[key]}
                      aria-describedby={
                        fields[key] ? `config-${key}-error` : undefined
                      }
                      value={draft[key]}
                      onChange={(e) =>
                        setDraft({ ...draft, [key]: e.target.value })
                      }
                    >
                      {values.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <label>
                  Data objects (comma separated)
                  <input
                    aria-invalid={!!fields.dataObjects}
                    aria-describedby={
                      fields.dataObjects
                        ? "config-dataObjects-error"
                        : undefined
                    }
                    value={draft.dataObjects.join(", ")}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        dataObjects: e.target.value
                          .split(",")
                          .map((x) => x.trim()),
                      })
                    }
                  />
                </label>
                {[
                  ["retryLimit", "Retry limit", 0, 4],
                  ["retryDelayMs", "Retry delay ms", 1, 60000],
                ].map(([key, label, min, max]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min={min}
                      max={max}
                      aria-invalid={!!fields[key]}
                      aria-describedby={
                        fields[key] ? `config-${key}-error` : undefined
                      }
                      value={draft[key]}
                      onChange={(e) =>
                        setDraft({ ...draft, [key]: Number(e.target.value) })
                      }
                    />
                  </label>
                ))}
                {Object.entries(fields).map(([key, errors]) => (
                  <p key={key} id={`config-${key}-error`} role="alert">
                    {key}: {errors.join(" ")}
                  </p>
                ))}
                <Button busy={busy}>Save configuration</Button>
              </fieldset>
            </form>
            <Button
              disabled={
                busy ||
                !allowed("Execute") ||
                ["Disabled", "Queued", "Running"].includes(
                  selected.connectionStatus,
                )
              }
              onClick={sync}
            >
              {selected.connectionStatus === "Failed"
                ? "Retry failed sync"
                : "Sync simulated connection"}
            </Button>
            <h3>Sync history</h3>
            {[
              [
                "historySort",
                "Sort history",
                ["createdAt", "status"],
                "createdAt",
              ],
              [
                "historyDirection",
                "History direction",
                ["asc", "desc"],
                "desc",
              ],
            ].map(([key, label, values, fallback]) => (
              <label key={key}>
                {label}
                <select
                  value={params.get(key) || fallback}
                  onChange={(e) => filter(key, e.target.value)}
                >
                  {values.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            ))}
            {!records?.items.length ? (
              <p>No sync history yet.</p>
            ) : (
              <ol>
                {records.items.map((row) => (
                  <li key={row.id}>
                    <strong>{row.status}</strong> · Attempt {row.attempt} ·{" "}
                    {row.createdAt}
                    <p>{row.error}</p>
                    <pre>{JSON.stringify(row.output, null, 2)}</pre>
                    {row.snapshots.map((snapshot) => (
                      <p key={snapshot.id}>
                        {snapshot.source} {snapshot.resourceType} ·{" "}
                        {snapshot.skill} · {snapshot.availableFte} available FTE
                        / {snapshot.committedFte} committed · Staged, simulated
                      </p>
                    ))}
                  </li>
                ))}
              </ol>
            )}
            {records && (
              <>
                <Button
                  variant="secondary"
                  disabled={records.page <= 1}
                  onClick={() =>
                    filter("historyPage", String(records.page - 1))
                  }
                >
                  Previous history page
                </Button>
                <Button
                  variant="secondary"
                  disabled={records.page * records.pageSize >= records.total}
                  onClick={() =>
                    filter("historyPage", String(records.page + 1))
                  }
                >
                  Next history page
                </Button>
              </>
            )}
            <h3>Audit logs</h3>
            <ul>
              {selected.auditLogs?.map((row) => (
                <li key={row.id}>
                  {row.action} · {row.createdAt} · Actor {row.actorId}
                </li>
              ))}
            </ul>
          </section>
        )}
        <NotificationControls />
      </main>
    </Shell>
  );
}
