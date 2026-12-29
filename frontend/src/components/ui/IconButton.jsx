import React, { forwardRef } from "react";
import "./IconButton.css";

function Svg({ children, size = 18, fill = "none" }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke={fill === "none" ? "currentColor" : "none"}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const ICONS = {
  edit: (
    <Svg>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </Svg>
  ),
  share: (
    <Svg>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Svg>
  ),
  archive: (
    <Svg>
      <polyline points="21 8 21 21 3 21 3 8" />
      <rect x="1" y="3" width="22" height="5" />
      <line x1="10" y1="12" x2="14" y2="12" />
    </Svg>
  ),
  restore: (
    <Svg>
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
    </Svg>
  ),
  print: (
    <Svg>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </Svg>
  ),
  delete: (
    <Svg>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </Svg>
  ),
  more: (
    <Svg fill="currentColor">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </Svg>
  ),
  close: (
    <Svg>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </Svg>
  ),
  menu: (
    <Svg size={20}>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </Svg>
  ),
  bell: (
    <Svg size={20}>
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </Svg>
  ),
  back: (
    <Svg>
      <polyline points="15 18 9 12 15 6" />
    </Svg>
  ),
  eye: (
    <Svg>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  ),
  eyeOff: (
    <Svg>
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </Svg>
  ),
  forward: (
    <Svg>
      <polyline points="9 18 15 12 9 6" />
    </Svg>
  ),
  up: (
    <Svg>
      <polyline points="18 15 12 9 6 15" />
    </Svg>
  ),
  down: (
    <Svg>
      <polyline points="6 9 12 15 18 9" />
    </Svg>
  ),
  plus: (
    <Svg>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </Svg>
  ),
  lock: (
    <Svg>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </Svg>
  ),
};

const VARIANT_ALIASES = { default: "secondary" };

/**
 * Square icon-only button. `label` is REQUIRED: it becomes the accessible
 * name (aria-label) and the tooltip. Visual size 36 (sm) or 44 (md); the hit
 * area is always at least 44 px (pseudo-element).
 *
 * Props: icon (name from ICONS) or children, label, variant
 * ('ghost' | 'secondary' | 'danger'), size ('sm' | 'md'), pressed (toggle).
 * A legacy `aria-label` is accepted as the label.
 */
const IconButton = forwardRef(function IconButton(
  {
    icon,
    label,
    variant = "default",
    size = "sm",
    pressed,
    className = "",
    children,
    title,
    "aria-label": ariaLabel,
    ...props
  },
  ref,
) {
  const accessibleName = label ?? ariaLabel;
  if (!accessibleName && import.meta.env.DEV) {
    console.warn("IconButton: the `label` prop is required (accessible name).");
  }
  const resolved = VARIANT_ALIASES[variant] ?? variant;
  const classes = ["icon-btn", `icon-btn--${resolved}`, `icon-btn--${size}`, className]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={ref}
      type="button"
      className={classes}
      title={title ?? accessibleName}
      aria-label={accessibleName}
      aria-pressed={pressed === undefined ? undefined : Boolean(pressed)}
      {...props}
    >
      <span className="icon-btn__glyph" aria-hidden="true">
        {ICONS[icon] || children}
      </span>
    </button>
  );
});

IconButton.ICONS = ICONS;

export default IconButton;
