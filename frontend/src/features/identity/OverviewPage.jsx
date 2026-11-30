/** Route authorized roles to intelligence and preserve the identity-only landing. */
import IntelligencePage from "../intelligence/IntelligencePage";
import { useSession } from "../../context/SessionContext";
import { Shell } from "../../layout/Shell";
/** Avoid implying intelligence access from an identity assignment alone. */
export default function OverviewPage() {
  const { session } = useSession();
  const permissions = [
    ...(session?.permissions ?? []),
    ...(session?.scopes ?? []).flatMap((scope) => scope.permissions ?? []),
  ];
  if (
    !session ||
    permissions.some(
      (permission) =>
        permission?.resource === "intelligence" &&
        ["View", "Configure"].includes(permission.permission),
    )
  )
    return <IntelligencePage />;
  return (
    <Shell>
      <main className="page stack" id="main">
        <h1>Welcome, {session.user.name}</h1>
        <p>
          {session.user.role} · Intelligence View has not been granted. Ask your
          scope administrator for access.
        </p>
        <h2>Your assignments</h2>
        {!session.scopes.length && (
          <p>No segment or application assignments.</p>
        )}
        <ul>
          {session.scopes.map((scope) => (
            <li key={scope.id ?? scope.segmentId}>
              {scope.segmentName ?? "Segment label unavailable"} ·{" "}
              {scope.applicationName ?? "Segment-wide assignment"}
            </li>
          ))}
        </ul>
      </main>
    </Shell>
  );
}
