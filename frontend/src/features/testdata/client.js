/** Use the existing cookie and CSRF transport for persisted resources. */
import { http } from "../../api/http";
/** Read scoped resources with cancellation and one-based filters. */
export function read(path, filters = {}, signal) {
  const query = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v !== "" && v != null),
  );
  return http(`${path}${query.size ? `?${query}` : ""}`, {
    authenticated: true,
    signal,
  });
}
/** Persist an action; leave HTTP validation and conflicts visible to the caller. */
export function write(path, body, method = "POST") {
  return http(path, { authenticated: true, method, body });
}

/** Normalize nested server errors to their owning field without exposing payloads. */
export function fieldErrors(fields = {}) {
  const result = {};
  for (const [path, message] of Object.entries(fields)) {
    const key = path.split(".")[0];
    result[key] = [
      result[key],
      Array.isArray(message) ? message.join("; ") : String(message),
    ]
      .filter(Boolean)
      .join("; ");
  }
  return result;
}
/** Validate the complete metadata form before submission; the server remains authoritative. */
export function validate(form, request = false) {
  const errors = {};
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  for (const key of ["code", "name", "sourceSystem"]) {
    const value = String(form[key] ?? "").trim();
    if (!value || value.length > 160 || !/^[a-zA-Z0-9 _.,()/-]+$/.test(value))
      errors[key] = "Use a non-sensitive catalog label (1–160 characters).";
  }
  for (const key of [
    "applicationId",
    "segmentId",
    "environmentId",
    ...(!request ? ["ownerId"] : []),
  ])
    if (!uuid.test(form[key] ?? "")) errors[key] = "Enter a valid UUID.";
  if (
    !["Claims", "Policy", "Member", "Reference", "Other"].includes(
      form.dataType,
    )
  )
    errors.dataType = "Choose a data type.";
  if (
    !["Public", "Internal", "PII", "PHI", "Restricted"].includes(
      form.sensitivity,
    )
  )
    errors.sensitivity = "Choose a sensitivity.";
  if (typeof form.synthetic !== "boolean")
    errors.synthetic = "Choose whether data is synthetic.";
  if (!validExpiration(form.expirationDate))
    errors.expirationDate =
      "Enter a future ISO instant with UTC or an explicit offset.";
  for (const key of ["suiteIds", "requirementKeys"]) {
    const values = String(form[key] ?? "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    if (
      values.length > 100 ||
      new Set(values.map((x) => x.toLowerCase())).size !== values.length ||
      values.some((x) =>
        key === "suiteIds"
          ? !uuid.test(x)
          : x.length > 160 || !/^[a-zA-Z0-9 _.,()/-]+$/.test(x),
      )
    )
      errors[key] = "Use up to 100 unique valid catalog keys or suite UUIDs.";
  }
  return errors;
}
/** Require a parseable future instant with an explicit timezone. */
export function validExpiration(value) {
  return (
    /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value ?? "") &&
    Number.isFinite(Date.parse(value)) &&
    Date.parse(value) > Date.now()
  );
}
