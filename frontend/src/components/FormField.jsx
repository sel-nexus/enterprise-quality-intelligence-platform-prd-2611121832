/** Associate every input with its label and inline validation message. */
import PropTypes from "prop-types";
/** Preserve native input identity and announce invalid fields. */
export function FormField({ id, label, error, multiline = false, ...props }) {
  const Control = multiline ? "textarea" : "input";
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <Control
        id={id}
        aria-required={props.required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        {...props}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}
FormField.propTypes = {
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  error: PropTypes.string,
  multiline: PropTypes.bool,
  required: PropTypes.bool,
};
