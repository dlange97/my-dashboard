import React, { forwardRef } from "react";
import "./Field.css";

/** Text input (44 px, 16 px text). Use inside <Field> for label/error wiring. */
export const Input = forwardRef(function Input(
  { size = "md", className = "", ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      className={`input input--${size} ${className}`.trim()}
      {...props}
    />
  );
});

export const Textarea = forwardRef(function Textarea(
  { className = "", rows = 4, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      className={`input textarea ${className}`.trim()}
      {...props}
    />
  );
});

/** Native <select> (keyboard + mobile support for free). */
export const Select = forwardRef(function Select(
  { size = "md", className = "", children, ...props },
  ref,
) {
  return (
    <select
      ref={ref}
      className={`input select input--${size} ${className}`.trim()}
      {...props}
    >
      {children}
    </select>
  );
});

/** Checkbox with a visible label; the whole label row is the 44 px target. */
export const Checkbox = forwardRef(function Checkbox(
  { label, description, className = "", ...props },
  ref,
) {
  return (
    <label className={`check ${className}`.trim()}>
      <input ref={ref} type="checkbox" className="check__input" {...props} />
      <span className="check__text">
        <span className="check__label">{label}</span>
        {description && <span className="check__description">{description}</span>}
      </span>
    </label>
  );
});

/** Switch for settings that apply immediately (role="switch"). */
export const Switch = forwardRef(function Switch(
  { label, className = "", ...props },
  ref,
) {
  return (
    <label className={`switch ${className}`.trim()}>
      <input
        ref={ref}
        type="checkbox"
        role="switch"
        className="switch__input"
        {...props}
      />
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      <span className="switch__label">{label}</span>
    </label>
  );
});
