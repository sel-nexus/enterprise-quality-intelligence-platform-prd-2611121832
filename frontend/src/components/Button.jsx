/** Render semantic identity actions with shared loading behavior. */
import PropTypes from "prop-types";
const variants = { primary: "button-primary", secondary: "button-secondary" };
/** Disable an action while its request is pending. */
export function Button({
  children,
  variant = "primary",
  busy = false,
  ...props
}) {
  return (
    <button
      className={`button ${variants[variant]}`}
      disabled={busy}
      aria-busy={busy}
      {...props}
    >
      {children}
    </button>
  );
}
Button.propTypes = {
  children: PropTypes.node.isRequired,
  variant: PropTypes.oneOf(["primary", "secondary"]),
  busy: PropTypes.bool,
};
