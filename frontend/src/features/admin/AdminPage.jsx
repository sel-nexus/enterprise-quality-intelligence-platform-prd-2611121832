/** Preserve Vital Integrity while presenting governed access and operational evidence. */
import { useEffect, useState } from "react";
import { Navigate, useSearchParams, Link, useLocation } from "react-router-dom";
import PropTypes from "prop-types";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
import { Button } from "../../components/Button";
import * as api from "./client";
const tabs = [
  "users",
  "roles",
  "configuration",
  "audit",
  "health",
  "access-review",
];
/** Render stable labeled fields with associated server validation feedback. */
function Field({
  name,
  label,
  value,
  onChange,
  type = "text",
  options,
  errors = {},
  required = false,
}) {
  const id = "admin-" + name,
    message = errors[name]?.join(" ");
  return (
    <label htmlFor={id}>
      {label}
      {options ? (
        <select
          id={id}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          required={required}
          aria-required={required}
          aria-invalid={!!message}
          aria-describedby={message ? id + "-error" : undefined}
        >
          {options.map((x) => (
            <option key={x.value ?? x} value={x.value ?? x}>
              {x.label ?? x}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type={type}
          value={value ?? ""}
          required={required}
          aria-required={required}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!message}
          aria-describedby={message ? id + "-error" : undefined}
        />
      )}{" "}
      {message && (
        <span role="alert" id={id + "-error"}>
          {message}
        </span>
      )}
    </label>
  );
}
Field.propTypes = {
  name: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  value: PropTypes.any,
  onChange: PropTypes.func.isRequired,
  type: PropTypes.string,
  options: PropTypes.array,
  errors: PropTypes.object,
  required: PropTypes.bool,
};
/** Edit complete identity attributes and explicit assignment rows without raw JSON. */
export function UserForm({
  user,
  roles,
  segments,
  applications,
  onSave,
  onCancel,
  busy,
  errors,
}) {
  const [data, setData] = useState(() =>
    user
      ? {
          ...user,
          scopes: user.scopes.map((x) => ({
            segmentId: x.segmentId,
            applicationId: x.applicationId,
            roleId: x.roleId,
          })),
          password: "",
        }
      : {
          name: "",
          email: "",
          roleId:
            roles.find((x) => x.name === "Read Only User")?.id ?? roles[0]?.id,
          status: "Pending",
          authenticationSource: "Simulated SSO",
          manager: "",
          vendorIndicator: false,
          accessReviewDate: "",
          password: "",
          scopes: [],
        },
  );
  const change = (key, value) => setData((old) => ({ ...old, [key]: value }));
  const options = roles
    .filter((x) => x.name !== "Platform Administrator")
    .map((x) => ({ value: x.id, label: x.name }));
  /** Submit only declared identity fields; blank password never resets a credential. */
  function submit(e) {
    e.preventDefault();
    const body = {
      name: data.name,
      email: data.email,
      roleId: data.roleId,
      status: data.status,
      authenticationSource: data.authenticationSource,
      manager: data.manager || null,
      vendorIndicator: data.vendorIndicator,
      accessReviewDate: data.accessReviewDate
        ? new Date(
            data.accessReviewDate.endsWith("Z")
              ? data.accessReviewDate
              : data.accessReviewDate + ":00Z",
          ).toISOString()
        : null,
      scopes: data.scopes,
      ...(data.password ? { password: data.password } : {}),
      ...(user ? { version: user.version } : {}),
    };
    onSave(body);
  }
  return (
    <form className="card admin-form" onSubmit={submit}>
      <h2>{user ? "Edit user" : "Create user"}</h2>
      <div className="admin-fields">
        <Field
          name="name"
          label="Name"
          value={data.name}
          onChange={(v) => change("name", v)}
          errors={errors}
          required
        />
        <Field
          name="email"
          label="Email"
          type="email"
          value={data.email}
          onChange={(v) => change("email", v)}
          errors={errors}
          required
        />
        <Field
          name="roleId"
          label="Primary role"
          options={roles.map((x) => ({ value: x.id, label: x.name }))}
          value={data.roleId}
          onChange={(v) => change("roleId", v)}
          errors={errors}
        />
        <Field
          name="status"
          label="Status"
          options={["Pending", "Active", "Disabled"]}
          value={data.status}
          onChange={(v) => change("status", v)}
          errors={errors}
        />
        <Field
          name="authenticationSource"
          label="Authentication source"
          options={["Simulated SSO", "Local"]}
          value={data.authenticationSource}
          onChange={(v) => change("authenticationSource", v)}
          errors={errors}
        />
        <Field
          name="manager"
          label="Manager"
          value={data.manager}
          onChange={(v) => change("manager", v)}
          errors={errors}
        />
        <Field
          name="accessReviewDate"
          label="Access review date (UTC)"
          type="datetime-local"
          value={data.accessReviewDate?.slice(0, 16) ?? ""}
          onChange={(v) => change("accessReviewDate", v)}
          errors={errors}
        />
        <Field
          name="password"
          label={user ? "New password (optional)" : "Initial password"}
          type="password"
          value={data.password}
          onChange={(v) => change("password", v)}
          errors={errors}
          required={!user}
        />
        <label>
          <input
            type="checkbox"
            checked={data.vendorIndicator}
            onChange={(e) => change("vendorIndicator", e.target.checked)}
          />{" "}
          Vendor partner
        </label>
      </div>
      <fieldset>
        <legend>Segment and application assignments</legend>
        {data.scopes.map((scope, i) => (
          <div className="admin-assignment" key={i}>
            <label>
              Segment {i + 1}
              <select
                value={scope.segmentId}
                onChange={(e) =>
                  change(
                    "scopes",
                    data.scopes.map((x, j) =>
                      i === j
                        ? {
                            ...x,
                            segmentId: e.target.value,
                            applicationId: null,
                          }
                        : x,
                    ),
                  )
                }
              >
                {segments.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Application {i + 1}
              <select
                value={scope.applicationId ?? ""}
                onChange={(e) =>
                  change(
                    "scopes",
                    data.scopes.map((x, j) =>
                      i === j
                        ? { ...x, applicationId: e.target.value || null }
                        : x,
                    ),
                  )
                }
              >
                <option value="">All applications in segment</option>
                {applications
                  .filter((x) => x.segmentId === scope.segmentId)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Assignment role {i + 1}
              <select
                value={scope.roleId}
                onChange={(e) =>
                  change(
                    "scopes",
                    data.scopes.map((x, j) =>
                      i === j ? { ...x, roleId: e.target.value } : x,
                    ),
                  )
                }
              >
                {options.map((x) => (
                  <option key={x.value} value={x.value}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                change(
                  "scopes",
                  data.scopes.filter((_, j) => j !== i),
                )
              }
            >
              Remove assignment {i + 1}
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="secondary"
          disabled={!segments.length}
          onClick={() =>
            change("scopes", [
              ...data.scopes,
              {
                segmentId: segments[0]?.id,
                applicationId: null,
                roleId: options[0]?.value,
              },
            ])
          }
        >
          Add assignment
        </Button>
        {errors.scopes && <p role="alert">{errors.scopes.join(" ")}</p>}
      </fieldset>
      {user && (
        <dl>
          <dt>User ID</dt>
          <dd>{user.id}</dd>
          <dt>Last login</dt>
          <dd>{user.lastLogin ?? "Never"}</dd>
          <dt>Permission level</dt>
          <dd>
            {user.permissionLevel
              ?.map((g) => g.resource + ": " + g.permission)
              .join(" · ")}
          </dd>
        </dl>
      )}
      <p>
        Access changes immediately revoke existing sessions. Active access
        requires a future review date.
      </p>
      <div className="toolbar">
        <Button type="submit" busy={busy}>
          Save user
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
UserForm.propTypes = {
  user: PropTypes.object,
  roles: PropTypes.array.isRequired,
  segments: PropTypes.array.isRequired,
  applications: PropTypes.array.isRequired,
  onSave: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  busy: PropTypes.bool,
  errors: PropTypes.object,
};
/** Present the complete ten-class matrix and retain optimistic role versions. */
export function RoleEditor({
  role,
  classes,
  resources,
  onSave,
  busy,
  policy = { editable: false, heldPermissions: [], ownRoleIds: [] },
}) {
  const [grants, setGrants] = useState(role.permissions);
  /** Match the server's exact delegation, own-role and read-only constraints. */
  function allowed(resource, permission) {
    const original = role.permissions.some(
      (g) => g.resource === resource && g.permission === permission,
    );
    return (
      policy.editable &&
      !busy &&
      policy.heldPermissions.some(
        (g) => g.resource === resource && g.permission === permission,
      ) &&
      (!["Auditor", "Read Only User"].includes(role.name) ||
        ["View", "Export"].includes(permission)) &&
      (!policy.ownRoleIds.includes(role.id) || original) &&
      !(
        role.name === "Platform Administrator" &&
        resource === "admin" &&
        ["View", "Administer", "Configure"].includes(permission)
      )
    );
  }
  function toggle(resource, permission) {
    if (!allowed(resource, permission)) return;
    setGrants((old) =>
      old.some((g) => g.resource === resource && g.permission === permission)
        ? old.filter(
            (g) => g.resource !== resource || g.permission !== permission,
          )
        : [...old, { resource, permission }],
    );
  }
  return (
    <section className="card">
      <h2>Permissions: {role.name}</h2>
      <p>
        Only held permissions can be delegated. Your own role cannot gain
        privileges.
      </p>
      <div className="table-wrap">
        <table>
          <caption>Role permission matrix</caption>
          <thead>
            <tr>
              <th scope="col">Resource</th>
              {classes.map((c) => (
                <th scope="col" key={c}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {resources.map((resource) => (
              <tr key={resource}>
                <th scope="row">{resource}</th>
                {classes.map((permission) => (
                  <td key={permission}>
                    <input
                      type="checkbox"
                      disabled={!allowed(resource, permission)}
                      aria-label={resource + " " + permission}
                      checked={grants.some(
                        (g) =>
                          g.resource === resource &&
                          g.permission === permission,
                      )}
                      onChange={() => toggle(resource, permission)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button
        busy={busy}
        disabled={!policy.editable}
        onClick={() =>
          policy.editable &&
          onSave({
            version: role.version,
            permissions: grants.map(({ resource, permission }) => ({
              resource,
              permission,
            })),
          })
        }
      >
        Save permissions
      </Button>
    </section>
  );
}
RoleEditor.propTypes = {
  policy: PropTypes.object,
  role: PropTypes.object.isRequired,
  classes: PropTypes.array.isRequired,
  resources: PropTypes.array.isRequired,
  onSave: PropTypes.func.isRequired,
  busy: PropTypes.bool,
};
/** Maintain bounded reference, feature flag, test-type and retention settings. */
function SettingForm({ kind, setting, onSave, busy, errors }) {
  const [data, setData] = useState(
    setting ?? {
      key: kind === "retention" ? "audit-history" : "",
      label: "",
      enabled: true,
      value:
        kind === "test-types"
          ? api.testTypes[0]
          : kind === "reference-data"
            ? api.referenceValues[0]
            : "",
      retentionDays: 365,
      version: 0,
    },
  );
  const change = (k, v) => setData((old) => ({ ...old, [k]: v }));
  return (
    <form
      className="card admin-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          key: ["test-types", "reference-data"].includes(kind)
            ? api.policyKey(data.value)
            : data.key,
          label: data.label,
          enabled: data.enabled,
          version: data.version,
          ...(kind === "retention"
            ? { retentionDays: Number(data.retentionDays) }
            : kind === "feature-flags"
              ? {}
              : { value: data.value || null }),
        });
      }}
    >
      <h2>
        {setting ? "Edit" : "Add"} {kind}
      </h2>
      <div className="admin-fields">
        <Field
          name="key"
          label="Setting key"
          value={
            ["test-types", "reference-data"].includes(kind)
              ? api.policyKey(data.value)
              : data.key
          }
          options={kind === "feature-flags" ? api.runtimeFlags : undefined}
          onChange={(v) => change("key", v)}
          errors={errors}
          required
        />
        <Field
          name="label"
          label="Label"
          value={data.label}
          onChange={(v) => change("label", v)}
          errors={errors}
          required
        />
        {kind === "retention" ? (
          <Field
            name="retentionDays"
            label="Retention days (30–3650)"
            type="number"
            value={data.retentionDays}
            onChange={(v) => change("retentionDays", v)}
            errors={errors}
          />
        ) : (
          kind !== "feature-flags" && (
            <Field
              name="value"
              label="Reference value"
              value={data.value}
              options={
                kind === "test-types" ? api.testTypes : api.referenceValues
              }
              onChange={(v) => change("value", v)}
              errors={errors}
            />
          )
        )}
        <label>
          <input
            type="checkbox"
            checked={data.enabled}
            onChange={(e) => change("enabled", e.target.checked)}
          />{" "}
          Enabled
        </label>
      </div>
      <p>
        Retention records a policy only. It never purges historical evidence.
        Operational flags default to enabled when absent. Disabled test types
        and classifications reject new repository writes; historical evidence
        remains visible.
      </p>
      <Button type="submit" busy={busy}>
        Save configuration
      </Button>
    </form>
  );
}
SettingForm.propTypes = {
  kind: PropTypes.string.isRequired,
  setting: PropTypes.object,
  onSave: PropTypes.func.isRequired,
  busy: PropTypes.bool,
  errors: PropTypes.object,
};
/** Edit global delivery templates without changing personal notification preferences. */
function TemplateForm({ setting, onSave, busy }) {
  const [data, setData] = useState(
    setting ?? {
      trigger: api.notificationTriggers[0],
      enabled: true,
      channels: ["InApp"],
      message: "{trigger}: {entityId}",
      version: 0,
    },
  );
  return (
    <form
      className="card admin-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          trigger: data.trigger,
          enabled: data.enabled,
          channels: data.channels,
          message: data.message,
          version: data.version,
        });
      }}
    >
      <h2>Global notification template</h2>
      <Field
        name="trigger"
        label="Notification trigger"
        options={api.notificationTriggers}
        value={data.trigger}
        onChange={(trigger) => setData({ ...data, trigger })}
        required
      />
      <Field
        name="message"
        label="Message template"
        value={data.message}
        onChange={(message) => setData({ ...data, message })}
        required
      />
      <p>
        Plain text tokens: {"{trigger}"}, {"{entityId}"}, {"{resource}"}.
        Personal preferences may further restrict these channels. External
        delivery remains simulated.
      </p>
      <fieldset>
        <legend>Allowed global channels</legend>
        {api.notificationChannels.map((channel) => (
          <label key={channel}>
            <input
              type="checkbox"
              checked={data.channels.includes(channel)}
              onChange={(e) =>
                setData({
                  ...data,
                  channels: e.target.checked
                    ? [...data.channels, channel]
                    : data.channels.filter((c) => c !== channel),
                })
              }
            />
            {channel}
          </label>
        ))}
      </fieldset>
      <label>
        <input
          type="checkbox"
          checked={data.enabled}
          onChange={(e) => setData({ ...data, enabled: e.target.checked })}
        />
        Template enabled
      </label>
      <Button type="submit" busy={busy} disabled={!data.channels.length}>
        Save notification template
      </Button>
    </form>
  );
}
TemplateForm.propTypes = {
  setting: PropTypes.object,
  onSave: PropTypes.func.isRequired,
  busy: PropTypes.bool,
};
/** Require a reviewer reason and confirmed identity before approval. */
function ReviewForm({ request, onSave, busy }) {
  const [reason, setReason] = useState(""),
    [userId, setUserId] = useState(""),
    [password, setPassword] = useState(""),
    [review, setReview] = useState("");
  return (
    <form className="card admin-form" onSubmit={(e) => e.preventDefault()}>
      <h2>Review {request.name}</h2>
      <p>
        {request.email} · {request.role?.name} · {request.reason}
      </p>
      <Field
        name="reason"
        label="Decision reason"
        value={reason}
        onChange={setReason}
        required
      />
      <Field
        name="userId"
        label="Matching existing user ID (if any)"
        value={userId}
        onChange={setUserId}
      />
      <Field
        name="password"
        label="Initial password for new identity"
        type="password"
        value={password}
        onChange={setPassword}
      />
      <Field
        name="review"
        label="Future access review date"
        type="datetime-local"
        value={review}
        onChange={setReview}
      />
      <div className="toolbar">
        {["Approved", "Rejected"].map((decision) => (
          <Button
            key={decision}
            busy={busy}
            disabled={reason.trim().length < 10}
            variant={decision === "Rejected" ? "secondary" : "primary"}
            onClick={() =>
              onSave({
                version: request.version,
                decision,
                reason,
                ...(userId ? { userId } : {}),
                ...(decision === "Approved" && password ? { password } : {}),
                ...(decision === "Approved" && review
                  ? {
                      accessReviewDate: new Date(review + ":00Z").toISOString(),
                    }
                  : {}),
              })
            }
          >
            {decision === "Approved" ? "Approve access" : "Reject access"}
          </Button>
        ))}
      </div>
    </form>
  );
}
ReviewForm.propTypes = {
  request: PropTypes.object.isRequired,
  onSave: PropTypes.func.isRequired,
  busy: PropTypes.bool,
};
/** Coordinate URL-backed administration workflows, errors, retries and conflicts. */
export default function AdminPage() {
  const { session, loading, error: sessionError, refresh } = useSession();
  const location = useLocation();
  const [params, setParams] = useSearchParams(),
    tab =
      params.get("tab") ??
      (location.pathname === "/eqe-log" ? "audit" : "users"),
    kind = params.get("kind") ?? "feature-flags";
  const [result, setResult] = useState(null),
    [catalog, setCatalog] = useState({ items: [], classes: [], resources: [] }),
    [choices, setChoices] = useState({ segments: [], applications: [] }),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [fields, setFields] = useState({}),
    [notice, setNotice] = useState(""),
    [revision, setRevision] = useState(0),
    [selected, setSelected] = useState(null);
  const query = params.get("q") ?? "",
    page = params.get("page") ?? "1",
    segmentId = params.get("segmentId") ?? "",
    category = params.get("category") ?? "",
    applicationId = params.get("applicationId") ?? "",
    status = params.get("status") ?? "",
    sort = params.get("sort") ?? "createdAt",
    direction = params.get("direction") ?? "desc",
    pageSize = params.get("pageSize") ?? "20";
  /** Keep shareable filters and detail selection in the URL. */
  function navigate(changes) {
    setParams((old) => {
      const next = new URLSearchParams(old);
      for (const [k, v] of Object.entries(changes)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      return next;
    });
    setSelected(null);
  }
  useEffect(() => {
    if (!session) return;
    let active = true;
    const abort = new AbortController();
    setPending(true);
    setError("");
    setResult(null);
    setSelected(null);
    const paths = {
      users: "/users",
      roles: "/roles",
      configuration: "/configuration/" + kind,
      audit: "/audit",
      health: "/platform/health",
      "access-review": "/access-requests",
    };
    const filters = ["roles", "health"].includes(tab)
      ? {}
      : {
          q: query,
          page,
          pageSize,
          ...(["users", "access-review", "audit"].includes(tab)
            ? { sort, direction }
            : {}),
          ...(applicationId ? { applicationId } : {}),
          ...(["users", "access-review"].includes(tab) && status
            ? { status }
            : {}),
          ...(segmentId ? { segmentId } : {}),
          ...(tab === "audit" && category ? { category } : {}),
        };
    async function load() {
      try {
        const value = await api.read(
          paths[tab] ?? "/users",
          filters,
          abort.signal,
        );
        if (active) setResult(value);
        if (["users", "roles"].includes(tab)) {
          const roles = await api.read("/roles", {}, abort.signal);
          if (active) setCatalog(roles);
        }
        if (["users", "audit", "access-review"].includes(tab)) {
          const [segments, applications] = await Promise.all([
            api.choices("/segments", abort.signal),
            api.choices("/applications", abort.signal),
          ]);
          if (active)
            setChoices({
              segments,
              applications,
            });
        }
        if (params.get("id") && tab !== "users") {
          const id = params.get("id");
          const detail =
            tab === "roles"
              ? await api.read("/roles/" + id, {}, abort.signal)
              : tab === "access-review"
                ? await api.read("/access-requests/" + id, {}, abort.signal)
                : tab === "configuration"
                  ? await api.read(
                      "/configuration/" + kind + "/" + id,
                      {},
                      abort.signal,
                    )
                  : value.items?.find((x) => x.id === id);
          if (active) setSelected(detail ?? null);
        }
        if (params.get("id") && tab === "users") {
          const detail = await api.read(
            "/users/" + params.get("id"),
            {},
            abort.signal,
          );
          if (active) setSelected(detail);
        }
      } catch (e) {
        if (active && e.name !== "AbortError")
          setError(
            e.status === 409
              ? "Conflict: reload the record before saving."
              : e.message,
          );
      } finally {
        if (active) setPending(false);
      }
    }
    load();
    return () => {
      active = false;
      abort.abort();
    };
  }, [
    session,
    tab,
    kind,
    query,
    page,
    segmentId,
    category,
    applicationId,
    status,
    sort,
    direction,
    pageSize,
    revision,
    params.get("id"),
  ]);
  /** Retain form values on failure; refresh records after committed changes. */
  async function save(path, body, method = "POST") {
    setBusy(true);
    setError("");
    setFields({});
    setNotice("");
    try {
      await api.write(path, body, method);
      setNotice("Change saved and audited.");
      setSelected(null);
      navigate({ id: "" });
      setRevision((x) => x + 1);
    } catch (e) {
      setFields(e.fields ?? {});
      setError(
        e.status === 409
          ? "Conflict: reload the record before saving. Your changes were not applied."
          : e.message,
      );
    } finally {
      setBusy(false);
    }
  }
  if (loading)
    return (
      <main id="main" className="page">
        <p role="status">Restoring session…</p>
      </main>
    );
  if (sessionError)
    return (
      <main id="main" className="page">
        <p role="alert">{sessionError}</p>
        <Button onClick={refresh}>Retry session</Button>
      </main>
    );
  if (!session) return <Navigate to="/login" replace />;
  const hasAdmin =
    session.permissions.some(
      (g) => g.resource === "admin" && g.permission === "Administer",
    ) ||
    session.scopes.some((x) =>
      x.permissions.some(
        (g) => g.resource === "admin" && g.permission === "Administer",
      ),
    );
  const items = result?.items ?? [];
  return (
    <Shell>
      <main className="page admin-page" id="main">
        <p className="eyebrow">Governed platform operations</p>
        <h1>Administration</h1>
        <p>
          Manage access, review configuration and inspect real operational
          evidence. External identity and integrations remain simulated.
        </p>
        <nav className="tabs" aria-label="Administration sections">
          {tabs.map((t) => (
            <Link
              key={t}
              to={"?tab=" + t}
              aria-current={tab === t ? "page" : undefined}
            >
              {t.replace(/-/g, " ")}
            </Link>
          ))}
        </nav>
        <div className="toolbar">
          <Field
            name="filter"
            label="Search records"
            value={query}
            onChange={(v) => navigate({ q: v, page: "1" })}
          />
          {["users", "access-review", "audit"].includes(tab) && (
            <>
              <Field
                name="segment-filter"
                label="Segment filter"
                value={segmentId}
                options={[
                  { value: "", label: "All segments" },
                  ...choices.segments.map((x) => ({
                    value: x.id,
                    label: x.name,
                  })),
                ]}
                onChange={(v) =>
                  navigate({
                    segmentId: v,
                    applicationId: "",
                    page: "1",
                    id: "",
                  })
                }
              />
              {tab !== "access-review" && (
                <Field
                  name="application-filter"
                  label="Application filter"
                  value={applicationId}
                  options={[
                    { value: "", label: "All applications" },
                    ...choices.applications
                      .filter((x) => !segmentId || x.segmentId === segmentId)
                      .map((x) => ({ value: x.id, label: x.name })),
                  ]}
                  onChange={(v) =>
                    navigate({ applicationId: v, page: "1", id: "" })
                  }
                />
              )}
              {["users", "access-review"].includes(tab) && (
                <Field
                  name="status-filter"
                  label="Status filter"
                  value={status}
                  options={[
                    { value: "", label: "All statuses" },
                    ...(tab === "users"
                      ? ["Active", "Disabled", "Pending"]
                      : ["Pending", "Approved", "Rejected"]),
                  ]}
                  onChange={(v) => navigate({ status: v, page: "1", id: "" })}
                />
              )}
              <Field
                name="sort-filter"
                label="Sort records"
                value={sort}
                options={
                  tab === "audit"
                    ? ["createdAt"]
                    : ["createdAt", "updatedAt", "name", "email"]
                }
                onChange={(v) => navigate({ sort: v, page: "1" })}
              />
              <Field
                name="direction-filter"
                label="Sort direction"
                value={direction}
                options={["asc", "desc"]}
                onChange={(v) => navigate({ direction: v, page: "1" })}
              />
              <Field
                name="page-size"
                label="Records per page"
                value={pageSize}
                options={["20", "50", "100"]}
                onChange={(v) => navigate({ pageSize: v, page: "1" })}
              />
            </>
          )}
          {tab === "audit" && (
            <Field
              name="category"
              label="Audit category"
              value={category}
              options={[
                { value: "", label: "All categories" },
                "Access",
                "Configuration",
                "Approval",
                "Waiver",
                "Integration",
                "Workflow",
                "Data",
                "Security",
              ]}
              onChange={(v) => navigate({ category: v, page: "1" })}
            />
          )}
          <Button variant="secondary" onClick={() => setRevision((x) => x + 1)}>
            Reload records
          </Button>
        </div>
        {pending && <p role="status">Loading administration records…</p>}
        {error && (
          <div role="alert" className="error">
            <p>{error}</p>
            <Button
              variant="secondary"
              onClick={() => {
                setSelected(null);
                navigate({ id: "" });
                setRevision((x) => x + 1);
              }}
            >
              Retry / reload
            </Button>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {!pending && result && (
          <>
            {tab === "users" && (
              <>
                <div className="toolbar">
                  <h2>User repository</h2>
                  {hasAdmin && (
                    <Button onClick={() => setSelected({ new: true })}>
                      Create user
                    </Button>
                  )}
                </div>
                <div className="table-wrap">
                  <table>
                    <caption>Scoped users</caption>
                    <thead>
                      <tr>
                        {[
                          "Name",
                          "Email",
                          "Role",
                          "Status",
                          "Last login",
                          "Access review",
                          "Actions",
                        ].map((x) => (
                          <th scope="col" key={x}>
                            {x}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((u) => (
                        <tr key={u.id}>
                          <td>{u.name}</td>
                          <td>{u.email}</td>
                          <td>{u.role}</td>
                          <td>{u.status}</td>
                          <td>{u.lastLogin ?? "Never"}</td>
                          <td>{u.accessReviewDate ?? "Not scheduled"}</td>
                          <td>
                            <Button
                              variant="secondary"
                              onClick={() => navigate({ id: u.id })}
                            >
                              {hasAdmin ? "Edit" : "Details"} {u.name}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {selected && hasAdmin && (
                  <UserForm
                    key={selected.id ?? "new"}
                    user={selected.new ? null : selected}
                    roles={catalog.items}
                    segments={choices.segments}
                    applications={choices.applications}
                    busy={busy}
                    errors={fields}
                    onCancel={() => {
                      setSelected(null);
                      navigate({ id: "" });
                    }}
                    onSave={(body) =>
                      save(
                        selected.new ? "/users" : "/users/" + selected.id,
                        body,
                        selected.new ? "POST" : "PATCH",
                      )
                    }
                  />
                )}{" "}
                {selected && !hasAdmin && (
                  <section className="card">
                    <h2>{selected.name}</h2>
                    <dl>
                      {Object.entries(selected)
                        .filter(([, v]) => v === null || typeof v !== "object")
                        .map(([key, value]) => (
                          <div key={key}>
                            <dt>{key}</dt>
                            <dd>{String(value ?? "Not set")}</dd>
                          </div>
                        ))}
                    </dl>
                  </section>
                )}
              </>
            )}
            {tab === "roles" && (
              <>
                <h2>25 role policy catalog</h2>
                <Field
                  name="role"
                  label="Role to inspect"
                  value={selected?.id ?? ""}
                  options={[
                    { value: "", label: "Select role" },
                    ...items.map((x) => ({ value: x.id, label: x.name })),
                  ]}
                  onChange={(id) => navigate({ id })}
                />
                {selected && (
                  <RoleEditor
                    key={selected.id}
                    role={selected}
                    policy={result.mutationPolicy}
                    classes={result.classes}
                    resources={result.resources}
                    busy={busy}
                    onSave={(body) =>
                      save("/roles/" + selected.id, body, "PATCH")
                    }
                  />
                )}
              </>
            )}
            {tab === "configuration" && (
              <>
                <h2>Platform configuration</h2>
                <Field
                  name="kind"
                  label="Configuration category"
                  value={kind}
                  options={api.kinds}
                  onChange={(v) => navigate({ kind: v, page: "1", id: "" })}
                />
                {api.delegated[kind] ? (
                  <section className="card">
                    <h3>Typed delegated configuration</h3>
                    <p>
                      Maintain these records in their owning workflow, where
                      complete fields, validation, scope checks and history are
                      retained.
                    </p>
                    <Link to={api.delegated[kind]}>
                      Open {kind} configuration
                    </Link>
                    <p>
                      {result.total ?? "Current"} records available in this
                      scope.
                    </p>
                  </section>
                ) : (
                  <>
                    <ul>
                      {items.map((x) => (
                        <li key={x.id}>
                          <Button
                            variant="secondary"
                            onClick={() => navigate({ id: x.id })}
                          >
                            Edit {x.label ?? x.trigger}
                          </Button>{" "}
                          · {x.enabled ? "Enabled" : "Disabled"} · version{" "}
                          {x.version}
                        </li>
                      ))}
                    </ul>
                    {kind === "notifications" ? (
                      <TemplateForm
                        key={selected?.id ?? revision}
                        setting={selected}
                        busy={busy}
                        onSave={(body) =>
                          save("/configuration/notifications", body)
                        }
                      />
                    ) : (
                      <SettingForm
                        key={kind + "-" + (selected?.id ?? revision)}
                        kind={kind}
                        setting={selected}
                        busy={busy}
                        errors={fields}
                        onSave={(body) => save("/configuration/" + kind, body)}
                      />
                    )}
                  </>
                )}
              </>
            )}
            {["users", "access-review", "audit"].includes(tab) && (
              <>
                <Field
                  name="segment-filter"
                  label="Segment filter"
                  value={segmentId}
                  options={[
                    { value: "", label: "All segments" },
                    ...choices.segments.map((x) => ({
                      value: x.id,
                      label: x.name,
                    })),
                  ]}
                  onChange={(v) =>
                    navigate({
                      segmentId: v,
                      applicationId: "",
                      page: "1",
                      id: "",
                    })
                  }
                />
                {tab !== "access-review" && (
                  <Field
                    name="application-filter"
                    label="Application filter"
                    value={applicationId}
                    options={[
                      { value: "", label: "All applications" },
                      ...choices.applications
                        .filter((x) => !segmentId || x.segmentId === segmentId)
                        .map((x) => ({ value: x.id, label: x.name })),
                    ]}
                    onChange={(v) =>
                      navigate({ applicationId: v, page: "1", id: "" })
                    }
                  />
                )}
                {["users", "access-review"].includes(tab) && (
                  <Field
                    name="status-filter"
                    label="Status filter"
                    value={status}
                    options={[
                      { value: "", label: "All statuses" },
                      ...(tab === "users"
                        ? ["Active", "Disabled", "Pending"]
                        : ["Pending", "Approved", "Rejected"]),
                    ]}
                    onChange={(v) => navigate({ status: v, page: "1", id: "" })}
                  />
                )}
                <Field
                  name="sort-filter"
                  label="Sort records"
                  value={sort}
                  options={
                    tab === "audit"
                      ? ["createdAt"]
                      : ["createdAt", "updatedAt", "name", "email"]
                  }
                  onChange={(v) => navigate({ sort: v, page: "1" })}
                />
                <Field
                  name="direction-filter"
                  label="Sort direction"
                  value={direction}
                  options={["asc", "desc"]}
                  onChange={(v) => navigate({ direction: v, page: "1" })}
                />
                <Field
                  name="page-size"
                  label="Records per page"
                  value={pageSize}
                  options={["20", "50", "100"]}
                  onChange={(v) => navigate({ pageSize: v, page: "1" })}
                />
              </>
            )}
            {tab === "audit" && (
              <>
                <h2>EQE log — persisted categorized evidence</h2>
                <p>
                  Only authorized scope metadata is shown. Passwords, secrets
                  and payload snapshots are never audit content.
                </p>
                <div className="table-wrap">
                  <table>
                    <caption>Audit evidence</caption>
                    <thead>
                      <tr>
                        {[
                          "Time",
                          "Category",
                          "Action",
                          "Actor",
                          "Entity",
                          "Changed fields",
                          "Correlation",
                        ].map((x) => (
                          <th scope="col" key={x}>
                            {x}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((x) => (
                        <tr key={x.id}>
                          <td>{x.createdAt}</td>
                          <td>{x.category}</td>
                          <td>{x.action}</td>
                          <td>{x.actorId ?? "Unauthenticated"}</td>
                          <td>{x.entityId ?? "—"}</td>
                          <td>{x.changedFields?.join(", ")}</td>
                          <td>{x.requestId}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {tab === "health" && (
              <section className="card">
                <h2>Measured platform health</h2>
                <p role="status">{result.status}</p>
                <dl>
                  <dt>Database</dt>
                  <dd>
                    {result.database.status} · {result.database.latencyMs} ms
                  </dd>
                  <dt>Worker</dt>
                  <dd>
                    {result.worker.status} · last seen{" "}
                    {result.worker.lastSeenAt ?? "Never"}
                  </dd>
                  <dt>Heartbeat age</dt>
                  <dd>{result.worker.ageMs ?? "Unavailable"} ms</dd>
                  <dt>Queued jobs</dt>
                  <dd>{result.queuedJobs}</dd>
                  <dt>Failed jobs</dt>
                  <dd>{result.failedJobs}</dd>
                  <dt>Checked at</dt>
                  <dd>{result.checkedAt}</dd>
                </dl>
                <p>
                  Missing or stale heartbeat is degraded, never a fabricated
                  healthy result.
                </p>
              </section>
            )}
            {tab === "access-review" && (
              <>
                <h2>Access review queue</h2>
                <ul>
                  {items.map((x) => (
                    <li key={x.id}>
                      {x.name} · {x.email} · {x.status}{" "}
                      {x.status === "Pending" && hasAdmin ? (
                        <Button
                          variant="secondary"
                          onClick={() => navigate({ id: x.id })}
                        >
                          Review {x.name}
                        </Button>
                      ) : (
                        <span>{x.decisionReason ?? "No decision"}</span>
                      )}
                    </li>
                  ))}
                </ul>
                {selected && (
                  <ReviewForm
                    key={selected.id}
                    request={selected}
                    busy={busy}
                    onSave={(body) =>
                      save(
                        "/access-requests/" + selected.id + "/decision",
                        body,
                      )
                    }
                  />
                )}
              </>
            )}
            {!items.length && !["health", "configuration"].includes(tab) && (
              <p>No records match this view.</p>
            )}
            {result.total != null && (
              <div className="toolbar">
                <p>
                  {result.total} records · Page {page}
                </p>
                <Button
                  variant="secondary"
                  disabled={Number(page) <= 1}
                  onClick={() => navigate({ page: String(Number(page) - 1) })}
                >
                  Previous page
                </Button>
                <Button
                  variant="secondary"
                  disabled={Number(page) * Number(pageSize) >= result.total}
                  onClick={() => navigate({ page: String(Number(page) + 1) })}
                >
                  Next page
                </Button>
              </div>
            )}
          </>
        )}
      </main>
    </Shell>
  );
}
