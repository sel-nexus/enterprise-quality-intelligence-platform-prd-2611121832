/** Use persisted cookie/CSRF transport for named governance workflows. */
import { http } from "../../api/http";
/** Read bounded scope filters with cancellation. */
export function read(path, filters = {}, signal) {
  const q = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v !== "" && v != null),
  );
  return http(path + (q.size ? "?" + q : ""), { authenticated: true, signal });
}
/** Submit human workflow actions; preserve server conflict details. */
export function write(path, body, method = "POST") {
  if (method === "DELETE") return withdraw(path, body);
  return http(path, { authenticated: true, body, method });
}
/** Convert form arrays and nullable scope into the declared business contract. */
export function body(form, kind) {
  const result = { ...form };
  for (const key of ["applicationId", "releaseId", "procedureId"])
    if (key in result) result[key] = result[key] || null;
  for (const key of [
    "requiredEvidence",
    "applicableTestTypes",
    "applicableReleaseTypes",
    "frameworks",
    "tools",
    "evidenceIds",
  ])
    if (key in result)
      result[key] = Array.isArray(result[key])
        ? result[key]
        : result[key]
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean);
  if ("weight" in result) result.weight = Number(result.weight);
  if (kind === "waivers") result.gateVersion = Number(result.gateVersion);
  return result;
}
/** Keep form choices identical to the backend enum contract. */
export const choices = {
  complianceRule: [
    "EvidenceAndApproval",
    "Evidence",
    "Approval",
    "Framework",
    "Tool",
  ],
  status: ["Active", "Retired"],
  riskRating: ["Low", "Medium", "High", "Critical"],
  component: ["Business", "Technical", "Quality", "Operational"],
};
export const arrayFields = [
  "requiredEvidence",
  "applicableTestTypes",
  "applicableReleaseTypes",
  "frameworks",
  "tools",
  "evidenceIds",
];
export const narrativeFields = [
  "description",
  "justification",
  "mitigation",
  "compensatingControls",
  "reason",
];
/** Validate bounded text, exact enum choices, UUID lists and explicit future instants. */
export function validate(form) {
  const errors = {};
  const required = [
    "code",
    "name",
    "description",
    "justification",
    "ownerId",
    "reviewerId",
    "segmentId",
    "expiresAt",
    "gateId",
    "mitigation",
    "policy",
    "compensatingControls",
    "provenance",
    "reason",
    "evidenceId",
  ];
  for (const [key, value] of Object.entries(form)) {
    const text = String(value ?? "").trim();
    if (required.includes(key) && !text) errors[key] = "Required.";
    if (key.endsWith("Id") && text && !isUuid(text))
      errors[key] = "Use a valid UUID.";
    if (choices[key] && !choices[key].includes(value))
      errors[key] = "Choose an allowed value.";
    if (
      !arrayFields.includes(key) &&
      typeof value === "string" &&
      text.length > (narrativeFields.includes(key) ? 4000 : 200)
    )
      errors[key] =
        "Maximum " +
        (narrativeFields.includes(key) ? 4000 : 200) +
        " characters.";
    if (arrayFields.includes(key)) {
      const items = Array.isArray(value)
        ? value
        : text
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean);
      if (
        items.length > 100 ||
        new Set(items).size !== items.length ||
        items.some((x) => !x.trim() || x.length > 200)
      )
        errors[key] = "Use at most 100 unique values, each 1–200 characters.";
      if (key === "evidenceIds" && items.some((x) => !isUuid(x)))
        errors[key] = "Use valid evidence UUIDs.";
    }
  }
  for (const key of ["version", "gateVersion"])
    if (
      key in form &&
      (!Number.isInteger(Number(form[key])) || Number(form[key]) < 1)
    )
      errors[key] = "Use a positive integer.";
  if (
    "weight" in form &&
    (!Number.isFinite(Number(form.weight)) ||
      Number(form.weight) <= 0 ||
      Number(form.weight) > 100)
  )
    errors.weight = "Use a weight greater than 0 and at most 100.";
  if (
    form.expiresAt &&
    (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(
      form.expiresAt,
    ) ||
      !Number.isFinite(Date.parse(form.expiresAt)) ||
      Date.parse(form.expiresAt) <= Date.now())
  )
    errors.expiresAt = "Use a future ISO instant with timezone.";
  if (form.releaseId && !form.applicationId)
    errors.applicationId = "Application is required for a release.";
  return errors;
}
/** Check identifier syntax without treating it as authorization. */
export function isUuid(value) {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
    value,
  );
}
/** Handle the body's intentional absence on a successful withdrawal.
 * Notes: The shared JSON transport rejects 204; keep this workaround governance-local.
 */
async function withdraw(path, body) {
  const session = await http("/auth/me", { authenticated: true });
  let response;
  try {
    response = await fetch(
      `${import.meta.env.VITE_API_BASE ?? "/api/v1"}${path}`,
      {
        method: "DELETE",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrfToken,
        },
        body: JSON.stringify(body),
      },
    );
  } catch {
    throw new Error("Cannot reach EQIP. Check your connection and try again.");
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (response.status === 401)
    window.dispatchEvent(new Event("eqip:session-expired"));
  const error = new Error(
    data?.error?.message ?? "The request could not be completed.",
  );
  error.status = response.status;
  error.fields = data?.error?.fields ?? {};
  throw error;
}
