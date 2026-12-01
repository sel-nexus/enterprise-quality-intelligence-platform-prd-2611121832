/** Navigate to controlled reporting only when the exact supported inventory filters and source grants can be retained. */
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import { useSession } from "../../context/SessionContext";
import { Button } from "../../components/Button";
const sources = {
  application: ["applications"],
  "test-repository": ["repository"],
  execution: ["execution"],
  "demand-capacity": ["demand", "capacity", "intelligence"],
};
/** Preserve supported filters; fail closed rather than export a broader inventory. */
export function InventoryExport({ category, params, inventoryKind }) {
  const { session } = useSession();
  const supported = [
    ...(inventoryKind !== "capacity" ? ["q"] : []),
    ...((category === "test-repository" && inventoryKind !== "suites") ||
    category === "execution" ||
    inventoryKind === "demand"
      ? ["status"]
      : []),
    ...(category === "test-repository" && inventoryKind !== "suites"
      ? ["automationStatus"]
      : []),
    "applicationId",
    "segmentId",
    ...(category === "demand-capacity" ? ["from", "to"] : []),
  ];
  const ui = ["page", "pageSize", "columns", "density", "tab"];
  const unsupported = [...params].some(
    ([k, v]) => v && !supported.includes(k) && !ui.includes(k),
  );
  const grant = (resource, permission) => {
    if (
      (session?.permissions ?? []).some(
        (p) => p.resource === resource && p.permission === permission,
      )
    )
      return true;
    return (session?.scopes ?? []).some(
      (s) =>
        (!params.get("segmentId") || s.segmentId === params.get("segmentId")) &&
        (!params.get("applicationId") ||
          !s.applicationId ||
          s.applicationId === params.get("applicationId")) &&
        s.permissions.some(
          (p) => p.resource === resource && p.permission === permission,
        ),
    );
  };
  const allowed =
    !unsupported &&
    grant("reporting", "View") &&
    grant("reporting", "Export") &&
    (sources[category] ?? []).every((r) => grant(r, "View"));
  const target = new URLSearchParams(
    [...params].filter(([k, v]) => supported.includes(k) && v),
  );
  target.set("category", category);
  if (inventoryKind) target.set("inventoryKind", inventoryKind);
  if (!allowed)
    return (
      <Button
        variant="secondary"
        disabled
        title="Requires reporting/source authority and supported filters. Clear unsupported filters to export."
      >
        Export unavailable
      </Button>
    );
  return (
    <Link className="button secondary" to={`/reports?${target}`}>
      Export inventory
    </Link>
  );
}
InventoryExport.propTypes = {
  category: PropTypes.string.isRequired,
  inventoryKind: PropTypes.oneOf(["tests", "suites", "demand", "capacity"]),
  params: PropTypes.instanceOf(URLSearchParams).isRequired,
};
