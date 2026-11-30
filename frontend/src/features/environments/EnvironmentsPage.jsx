/** Manage persisted environment inventory, readiness and exclusive reservations. */
import { useEffect, useState } from "react";
import { Navigate, Link, useSearchParams } from "react-router-dom";
import PropTypes from "prop-types";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { useSession } from "../../context/SessionContext";
import * as client from "./client";
const choices = {
  type: ["Prod", "Pre-Prod", "UAT", "QA", "SIT", "Dev"],
  availabilityStatus: ["Available", "Unavailable", "Maintenance", "Retired"],
  healthStatus: ["Healthy", "Degraded", "Unhealthy", "Unknown"],
  dataRefreshStatus: ["Current", "Pending", "Refreshing", "Failed", "Unknown"],
};
const inventoryColumns = ["Environment", "Type", "Health", "Availability", "Owner", "Users / capacity", "Updated"];
const labels = {
  code: "Environment code",
  name: "Environment name",
  segmentId: "Segment UUID",
  ownerId: "Owner UUID",
  applicationIds: "Application UUIDs (comma-separated)",
  activeUsers: "Active users",
  capacity: "Capacity",
  lastRefreshDate: "Last refresh (ISO UTC)",
  monitoringLink: "Monitoring link",
  dependencyIds: "Dependency UUIDs (comma-separated)",
  maintenanceWindows: "Maintenance windows (JSON)",
  incidentHistory: "Incident history (JSON)",
};
/** Present a full-field editor while retaining rejected values. */
function Editor({ initial, busy, errors, onSave, onCancel }) {
  const [form, setForm] = useState(initial);
  const [local, setLocal] = useState("");
  /** Normalize arrays, JSON and nullable values at the form boundary. */
  function submit(event) {
    event.preventDefault();
    try {
      const body = { ...form };
      for (const key of ["applicationIds", "dependencyIds"])
        body[key] = String(form[key] ?? "")
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean);
      for (const key of ["maintenanceWindows", "incidentHistory"])
        body[key] = JSON.parse(form[key] || "[]");
      for (const key of ["activeUsers", "capacity"])
        body[key] = Number(form[key]);
      for (const key of ["lastRefreshDate", "monitoringLink"])
        body[key] = form[key] || null;
      body.currentReleaseId = null;
      body.monitoringSimulated = true;
      setLocal("");
      onSave(body);
    } catch {
      setLocal("Enter valid JSON arrays for maintenance and incident history.");
    }
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>{initial.version ? "Edit environment" : "Create environment"}</h2>
      <p>
        Current release unavailable pending releases. Monitoring is explicitly
        simulated.
      </p>
      <div className="environment-form">
        {Object.entries(labels).map(([key, label]) => (
          <FormField
            key={key}
            id={`env-${key}`}
            label={label}
            value={form[key] ?? ""}
            error={
              Array.isArray(errors[key]) ? errors[key].join(" ") : errors[key]
            }
            multiline={["maintenanceWindows", "incidentHistory"].includes(key)}
            required={[
              "code",
              "name",
              "segmentId",
              "ownerId",
              "applicationIds",
              "capacity",
              "activeUsers",
            ].includes(key)}
            type={["capacity", "activeUsers"].includes(key) ? "number" : "text"}
            min={key === "capacity" ? 1 : 0}
            maxLength={4000}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        ))}
        {Object.entries(choices).map(([key, values]) => (
          <label className="field" key={key}>
            {key}
            <select
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            >
              {values.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {local && (
        <p role="alert" className="error">
          {local}
        </p>
      )}
      <div className="actions">
        <Button type="submit" disabled={busy}>
          Save environment
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel edit
        </Button>
      </div>
    </form>
  );
}
Editor.propTypes = {
  initial: PropTypes.object.isRequired,
  busy: PropTypes.bool.isRequired,
  errors: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
/** Check presentation grants; the backend independently enforces scope. */
function allowed(session, permission, row) {
  const has = (p) =>
    p.some((x) => x.resource === "environments" && x.permission === permission);
  return session.user.role === "Platform Administrator"
    ? has(session.permissions)
    : session.scopes.some(
        (x) =>
          (!row || x.segmentId === row.segmentId) &&
          (!row ||
            !x.applicationId ||
            row.applicationIds.includes(x.applicationId)) &&
          has(x.permissions),
      );
}
/** Create safe defaults without inventing business resources. */
function defaults(session) {
  return {
    code: "",
    name: "",
    type: "QA",
    segmentId: session.scopes[0]?.segmentId ?? "",
    ownerId: session.user.id,
    applicationIds: "",
    availabilityStatus: "Available",
    healthStatus: "Unknown",
    activeUsers: 0,
    capacity: 1,
    lastRefreshDate: "",
    dataRefreshStatus: "Unknown",
    dependencyIds: "",
    monitoringLink: "",
    maintenanceWindows: "[]",
    incidentHistory: "[]",
  };
}
/** Render the resource workspace and recoverable network/conflict states. */
export default function EnvironmentsPage() {
  const { session, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [history, setHistory] = useState(null);
  const reservations = history?.items ?? [];
  const columns = (params.get("columns") ?? inventoryColumns.join(",")).split(",");
  const density = params.get("density") === "compact" ? "compact" : "comfortable";
  const [editor, setEditor] = useState(null);
  const [error, setError] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(true);
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState("");
  const [reservation, setReservation] = useState({
    applicationId: "",
    users: 1,
    startTime: "",
    endTime: "",
    purpose: "",
  });
  const id = params.get("id");
  const filterKey = params.toString();
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    setPending(true);
    setError(null);
    const filters = Object.fromEntries([...params].filter(([k]) => !["id", "columns", "density"].includes(k) && !k.startsWith("reservation")));
    const reservationFilters = Object.fromEntries([...params].filter(([k]) => k.startsWith("reservation")).map(([k,v]) => [k.slice(11,12).toLowerCase() + k.slice(12),v]));
    Promise.all([
      client.read("/environments", filters, controller.signal),
      id ? client.read(`/environments/${id}`, {}, controller.signal) : null,
      id
        ? client.read("/reservations", { ...reservationFilters, environmentId: id }, controller.signal)
        : null,
    ])
      .then(([inventory, row, history]) => {
        setData(inventory);
        setDetail(row);
        setHistory(history);
        if (row)
          setReservation((v) => ({
            ...v,
            applicationId: v.applicationId || row.applicationIds[0] || "",
          }));
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, [session, filterKey, reload]);
  /** Keep filters shareable and reset pagination on changes. */
  function filter(key, value) {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    if (key.startsWith("reservation")) {
      if (key !== "reservationPage") next.delete("reservationPage");
    } else if (!["page", "columns", "density"].includes(key)) next.delete("page");
    if (key === "id") next.delete("reservationPage");
    setParams(next);
  }
  /** Retain editor inputs after validation, and report conflicts without overwriting. */
  async function mutate(path, body, method = "POST") {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const result = await client.write(path, body, method);
      setMessage("Saved to PostgreSQL.");
      setReload((v) => v + 1);
      return result;
    } catch (e) {
      setError(e);
      setErrors(e.fields ?? {});
      return null;
    } finally {
      setBusy(false);
    }
  }
  /** Submit all environment fields using the expected version. */
  async function save(body) {
    const result = await mutate(
      editor.version ? `/environments/${detail.id}` : "/environments",
      body,
      editor.version ? "PATCH" : "POST",
    );
    if (result) {
      setEditor(null);
      filter("id", result.id);
    }
  }
  /** Reserve UTC instants without converting timezone-free strings implicitly. */
  async function reserve(event) {
    event.preventDefault();
    await mutate("/reservations", {
      ...reservation,
      users: Number(reservation.users),
      environmentId: detail.id,
      ownerId: session.user.id,
      version: detail.version,
    });
  }
  if (loading)
    return (
      <main className="page" id="main">
        <p role="status">Restoring session…</p>
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  return (
    <Shell>
      <main className="page stack" id="main">
        <header>
          <h1>Environments</h1>
          <p>
            Resource health, readiness and exclusive time-window reservations.
            Monitoring simulated; workflow state persisted.
          </p>
        </header>
        {message && <p role="status">{message}</p>}
        {error && (
          <section role="alert" className="error">
            <p>
              {error.status === 409 ? "Conflict: " : ""}
              {error.message}
            </p>
            <Button
              variant="secondary"
              onClick={async () => {
                if (editor?.version && detail) {
                  try {
                    const fresh = await client.read(
                      `/environments/${detail.id}`,
                    );
                    setDetail(fresh);
                    setEditor((current) => ({
                      ...current,
                      version: fresh.version,
                    }));
                  } catch (failure) {
                    setError(failure);
                    return;
                  }
                }
                setReload((v) => v + 1);
              }}
            >
              Reload and retry
            </Button>
          </section>
        )}
        <div className="application-kpis">
          {[
            ["Inventory", data?.total],
            ["Healthy", data?.kpis.healthy],
            ["Unavailable", data?.kpis.unavailable],
            ["Capacity", data?.kpis.capacity],
            ["Active users", data?.kpis.activeUsers],
          ].map(([label, v]) => (
            <article className="card" key={label}>
              <h2>{label}</h2>
              <strong>{v ?? "Unavailable"}</strong>
            </article>
          ))}
        </div>
        <section
          className="card environment-form"
          aria-label="Environment filters"
        >
          <FormField
            id="environment-search"
            label="Search environments"
            value={params.get("q") ?? ""}
            onChange={(e) => filter("q", e.target.value)}
          />
          <FormField
            id="environment-segment"
            label="Filter segment UUID"
            value={params.get("segmentId") ?? ""}
            onChange={(e) => filter("segmentId", e.target.value)}
          />
          <FormField
            id="environment-application"
            label="Filter application UUID"
            value={params.get("applicationId") ?? ""}
            onChange={(e) => filter("applicationId", e.target.value)}
          />
          {Object.entries(choices)
            .filter(([k]) => k !== "dataRefreshStatus")
            .map(([key, values]) => (
              <label className="field" key={key}>
                Filter {key}
                <select
                  value={params.get(key) ?? ""}
                  onChange={(e) => filter(key, e.target.value)}
                >
                  <option value="">All</option>
                  {values.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            ))}
        </section>
        {allowed(session, "Create") && (
          <Button onClick={() => setEditor(defaults(session))}>
            New environment
          </Button>
        )}
        {editor && (
          <Editor
            key={editor.code + String(editor.version)}
            initial={editor}
            busy={busy}
            errors={errors}
            onSave={save}
            onCancel={() => setEditor(null)}
          />
        )}
        {pending ? (
          <p role="status">Loading environments…</p>
        ) : (
          <section className="card stack">
            <h2>Environment inventory</h2>
            <div className="actions">
              <fieldset>
                <legend>Columns</legend>
                {inventoryColumns.slice(1).map(column => (
                  <label key={column}>
                    <input type="checkbox" checked={columns.includes(column)} onChange={() => filter("columns", inventoryColumns.filter(c => c === "Environment" || (c === column ? !columns.includes(c) : columns.includes(c))).join(","))} />
                    {column}
                  </label>
                ))}
              </fieldset>
              <label className="field">Density
                <select value={density} onChange={e => filter("density",e.target.value)}>
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </select>
              </label>
            </div>
            {!data?.items.length ? (
              <p>No environments match. Create a resource or clear filters.</p>
            ) : (
              <div className="table-scroll">
                <table className={`repository-table ${density}`}>
                  <thead>
                    <tr>
                      {inventoryColumns.filter(v => v === "Environment" || columns.includes(v)).map((v) => (
                        <th scope="col" key={v}>
                          {v}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link
                            to={`?${new URLSearchParams({ ...Object.fromEntries(params), id: row.id })}`}
                          >
                            {row.name}
                          </Link>
                          <p>{row.code}</p>
                        </td>
                        {columns.includes("Type") && <td>{row.type}</td>}
                        {columns.includes("Health") && <td>{row.healthStatus}</td>}
                        {columns.includes("Availability") && <td>{row.availabilityStatus}</td>}
                        {columns.includes("Owner") && <td>{row.owner.name}</td>}
                        {columns.includes("Users / capacity") && <td>{row.activeUsers} / {row.capacity}</td>}
                        {columns.includes("Updated") && <td>{new Date(row.updatedAt).toLocaleString()}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="actions">
              <Button
                variant="secondary"
                disabled={!data || data.page <= 1}
                onClick={() => filter("page", String(data.page - 1))}
              >
                Previous
              </Button>
              <span>
                Page {data?.page ?? 1} · {data?.total ?? 0} resources
              </span>
              <Button
                variant="secondary"
                disabled={!data || data.page * data.pageSize >= data.total}
                onClick={() => filter("page", String(data.page + 1))}
              >
                Next
              </Button>
            </div>
          </section>
        )}
        {detail && !pending && (
          <section className="card stack">
            <h2>{detail.name} detail</h2>
            <p>
              UUID {detail.id} · Version {detail.version} · Segment{" "}
              {detail.segment.name} · Owner {detail.owner.name}
            </p>
            <p>
              Release: unavailable pending releases · Data:{" "}
              {detail.dataRefreshStatus} · Last refresh:{" "}
              {detail.lastRefreshDate ?? "Unavailable"}
            </p>
            {detail.monitoringLink && (
              <a href={detail.monitoringLink} target="_blank" rel="noreferrer">
                Simulated monitoring reference
              </a>
            )}
            <h3>Linked applications</h3>
            {detail.applications.map((app) => (
              <Link key={app.id} to={`/applications?applicationId=${app.id}`}>
                {app.name}
              </Link>
            ))}
            <h3>Dependencies</h3>
            {detail.dependencies.length ? (
              detail.dependencies.map((x) => (
                <Link key={x.id} to={`?id=${x.id}`}>
                  {x.name}: {x.healthStatus}
                </Link>
              ))
            ) : (
              <p>No dependencies</p>
            )}
            <h3>Maintenance windows</h3>
            {detail.maintenanceWindows.map((w, i) => (
              <p key={i}>
                {w.startTime} – {w.endTime}: {w.reason}
              </p>
            ))}
            <h3>Incident history</h3>
            {detail.incidentHistory.length ? (
              detail.incidentHistory.map((x) => (
                <p key={x.code}>
                  {x.code}: {x.summary} · {x.status} · {x.occurredAt}
                </p>
              ))
            ) : (
              <p>No incidents</p>
            )}
            <div className="actions">
              {allowed(session, "Edit", detail) && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    setEditor({
                      ...Object.fromEntries(
                        Object.keys(defaults(session)).map((k) => [
                          k,
                          detail[k],
                        ]),
                      ),
                      applicationIds: detail.applicationIds.join(","),
                      dependencyIds: detail.dependencyIds.join(","),
                      maintenanceWindows: JSON.stringify(
                        detail.maintenanceWindows,
                      ),
                      incidentHistory: JSON.stringify(detail.incidentHistory),
                      version: detail.version,
                    })
                  }
                >
                  Edit environment
                </Button>
              )}
              {allowed(session, "Execute", detail) && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    mutate(`/environments/${detail.id}/validate`, {
                      version: detail.version,
                    })
                  }
                >
                  Validate readiness
                </Button>
              )}
            </div>
            <h3>Persisted readiness</h3>
            {detail.readiness.length ? (
              detail.readiness.map((x) => (
                <p key={x.id}>
                  {x.status} · source version {x.environmentVersion} ·{" "}
                  {x.createdAt} ·{" "}
                  {x.findings.issues.join("; ") || "All checks pass"}
                </p>
              ))
            ) : (
              <p>Not validated</p>
            )}
            {allowed(session, "Execute", detail) &&
              allowed(session, "Create", detail) && (
                <form className="stack" onSubmit={reserve}>
                  <h3>Reserve environment</h3>
                  <label className="field">
                    Reservation application
                    <select
                      value={reservation.applicationId}
                      onChange={(e) =>
                        setReservation({
                          ...reservation,
                          applicationId: e.target.value,
                        })
                      }
                    >
                      {detail.applications.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {[
                    ["users", "Reservation users"],
                    ["startTime", "Reservation start (ISO UTC)"],
                    ["endTime", "Reservation end (ISO UTC)"],
                    ["purpose", "Reservation purpose"],
                  ].map(([key, label]) => (
                    <FormField
                      key={key}
                      id={`reservation-${key}`}
                      label={label}
                      required
                      error={
                        Array.isArray(errors[key])
                          ? errors[key].join(" ")
                          : errors[key]
                      }
                      value={reservation[key]}
                      type={key === "users" ? "number" : "text"}
                      min="1"
                      onChange={(e) =>
                        setReservation({
                          ...reservation,
                          [key]: e.target.value,
                        })
                      }
                    />
                  ))}
                  <Button type="submit" disabled={busy}>
                    Reserve window
                  </Button>
                </form>
              )}
            <h3>Reservations</h3>
            <section className="environment-form" aria-label="Reservation filters">
              <label className="field">Reservation status filter
                <select value={params.get("reservationStatus") ?? ""} onChange={e => filter("reservationStatus",e.target.value)}>
                  <option value="">All</option><option>Reserved</option><option>Cancelled</option>
                </select>
              </label>
              {[["ApplicationId","Reservation application filter UUID"],["OwnerId","Reservation owner filter UUID"],["StartDate","Reservation from (ISO UTC)"],["EndDate","Reservation until (ISO UTC)"]].map(([key,label]) => (
                <FormField key={key} id={`reservation-filter-${key}`} label={label} value={params.get(`reservation${key}`) ?? ""} onChange={e => filter(`reservation${key}`,e.target.value)} />
              ))}
              <label className="field">Reservations per page
                <select value={params.get("reservationPageSize") ?? "20"} onChange={e => filter("reservationPageSize",e.target.value)}>
                  {[10,20,50,100].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </section>
            {reservations.length ? (
              reservations.map((x) => (
                <article key={x.id}>
                  <p>
                    {x.startTime} – {x.endTime} · {x.users} users · {x.purpose}{" "}
                    · {x.status}
                  </p>
                  {x.status === "Reserved" &&
                    allowed(session, "Edit", detail) &&
                    (x.ownerId === session.user.id ||
                      session.user.role === "Platform Administrator") && (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          mutate(`/reservations/${x.id}/cancel`, {
                            version: x.version,
                          })
                        }
                      >
                        Cancel reservation
                      </Button>
                    )}
                </article>
              ))
            ) : (
              <p>No reservations</p>
            )}
            <nav className="actions" aria-label="Reservation pagination">
              <Button variant="secondary" disabled={!history || (history.page ?? 1) <= 1} onClick={() => filter("reservationPage",String(history.page - 1))}>Previous reservations</Button>
              <span aria-live="polite">Reservation page {history?.page ?? 1} · {history?.total ?? 0} reservations</span>
              <Button variant="secondary" disabled={!history || (history.page ?? 1) * (history.pageSize ?? 20) >= (history.total ?? 0)} onClick={() => filter("reservationPage",String((history.page ?? 1) + 1))}>Next reservations</Button>
            </nav>
          </section>
        )}
      </main>
    </Shell>
  );
}
