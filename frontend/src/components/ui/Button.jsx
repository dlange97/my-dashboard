import React, { forwardRef } from "react";
import "./Button.css";

const VARIANT_ALIASES = { muted: "secondary" };

/**
 * Primary UI button — single source of truth for all buttons in the app.
 *
 * Props:
 *   variant   – 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost'
 *               ('muted' is a deprecated alias of 'secondary')
 *   size      – 'sm' (36 px) | 'md' (44 px, default) | 'lg' (48 px)
 *   loading   – spinner + aria-busy; the label stays (width does not jump)
 *   fullWidth – stretches to the container
 *   iconStart / iconEnd – decorative icons around the label
 *   icon      – square icon-only button (prefer <IconButton>)
 *
 * All native <button> props pass through. Labels start with a verb
 * ("Save", "Add product").
 */
const Button = forwardRef(function Button(
  {
    variant = "primary",
    size = "md",
    loading = false,
    icon = false,
    fullWidth = false,
    iconStart = null,
    iconEnd = null,
    className = "",
    disabled,
    children,
    type = "button",
    ...props
  },
  ref,
) {
  const resolved = VARIANT_ALIASES[variant] ?? variant;
  const classes = [
    "btn",
    `btn--${resolved}`,
    `btn--${size}`,
    loading ? "btn--loading" : "",
    icon ? "btn--icon" : "",
    fullWidth ? "btn--full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? (
        <span className="btn__spinner" aria-hidden="true" />
      ) : (
        iconStart && (
          <span className="btn__icon" aria-hidden="true">
            {iconStart}
          </span>
        )
      )}
      {children}
      {iconEnd && (
        <span className="btn__icon" aria-hidden="true">
          {iconEnd}
        </span>
      )}
    </button>
  );
});

export default Button;
