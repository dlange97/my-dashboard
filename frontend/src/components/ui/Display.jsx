import React, { useEffect, useState } from "react";
import { colorForUserKey, initialsFor } from "../../utils/userColor";
import { useTranslation } from "../../context/TranslationContext";
import "./Display.css";

/** Content for screen readers only. */
export function VisuallyHidden({ as: Tag = "span", children, ...props }) {
  return (
    <Tag className="visually-hidden" {...props}>
      {children}
    </Tag>
  );
}

/** Formats a counter, capped at "9+" (configurable). */
export function formatCount(count, max = 9) {
  return count > max ? `${max}+` : String(count);
}

/**
 * Small status label. `count` renders a counter (caps at 9+), `dot` a dot.
 * Inside a button the count must also be part of the button's aria-label,
 * so counters are aria-hidden.
 */
export function Badge({ variant = "neutral", count, dot = false, children, className = "" }) {
  const classes = ["badge", `badge--${variant}`, dot ? "badge--dot" : "", className]
    .filter(Boolean)
    .join(" ");
  if (dot) return <span className={classes} aria-hidden="true" />;
  if (count !== undefined) {
    return (
      <span className={`${classes} badge--count`} aria-hidden="true">
        {formatCount(count)}
      </span>
    );
  }
  return <span className={classes}>{children}</span>;
}

/** Initials avatar coloured with the user's accent. aria-hidden by default. */
export function Avatar({ name, email, userKey, size = 32, className = "", label }) {
  const style = {
    "--avatar-bg": colorForUserKey(userKey ?? email ?? name),
    "--avatar-size": `${size}px`,
  };
  return (
    <span
      className={`avatar ${className}`.trim()}
      style={style}
      aria-hidden={label ? undefined : "true"}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      {initialsFor(name, email)}
    </span>
  );
}

export function Spinner({ label, size = 20 }) {
  return (
    <span className="spinner-wrap" role={label ? "status" : undefined}>
      <span className="spinner" style={{ "--spinner-size": `${size}px` }} aria-hidden="true" />
      {label && <VisuallyHidden>{label}</VisuallyHidden>}
    </span>
  );
}

/** Basic skeleton shape (text line, rect, circle). Decorative. */
export function Skeleton({ variant = "text", width, height, className = "" }) {
  return (
    <span
      className={`skeleton skeleton--${variant} ${className}`.trim()}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

/** Returns true after `delay` ms — avoids skeleton flicker on fast responses. */
export function useDelayedVisible(delay = 200) {
  const [visible, setVisible] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return undefined;
    const id = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(id);
  }, [delay]);
  return visible;
}

/**
 * Busy container for skeleton presets: aria-busy + hidden "Loading …" text,
 * rendered only after `delay` ms.
 */
function SkeletonFrame({ label, delay = 200, className, children }) {
  const { t } = useTranslation();
  const visible = useDelayedVisible(delay);
  const text = label ?? t("common.loading", "Loading…");
  return (
    <div className={`skeleton-frame ${className}`} aria-busy="true">
      <VisuallyHidden role="status">{text}</VisuallyHidden>
      {visible && children}
    </div>
  );
}

export function ListSkeleton({ rows = 5, label, delay }) {
  return (
    <SkeletonFrame label={label} delay={delay} className="skeleton-list">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeleton-list__row" key={i}>
          <Skeleton variant="circle" width={20} height={20} />
          <Skeleton width={`${60 + ((i * 13) % 30)}%`} />
        </div>
      ))}
    </SkeletonFrame>
  );
}

export function CardSkeleton({ lines = 3, label, delay }) {
  return (
    <SkeletonFrame label={label} delay={delay} className="skeleton-card">
      <Skeleton width="40%" height={18} />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} width={`${90 - i * 12}%`} />
      ))}
    </SkeletonFrame>
  );
}

export function TableSkeleton({ rows = 8, columns = 4, label, delay }) {
  return (
    <SkeletonFrame label={label} delay={delay} className="skeleton-table">
      {Array.from({ length: rows }, (_, r) => (
        <div className="skeleton-table__row" key={r}>
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} />
          ))}
        </div>
      ))}
    </SkeletonFrame>
  );
}

export function CalendarSkeleton({ label, delay }) {
  return (
    <SkeletonFrame label={label} delay={delay} className="skeleton-calendar">
      {Array.from({ length: 35 }, (_, i) => (
        <Skeleton key={i} variant="rect" height={64} />
      ))}
    </SkeletonFrame>
  );
}
