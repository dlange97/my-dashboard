import React, { useId } from "react";
import { Link } from "react-router-dom";
import { Badge, CardSkeleton, ErrorState, QueryBoundary } from "../ui";

/**
 * Dashboard tile frame: <section> with an h2, optional count, body and a
 * "View all" link. `frame` comes from DashboardPage (customize controls,
 * drag handle). Data states go through `query` + QueryBoundary, so a failing
 * tile shows a compact error with "Try again" and never breaks the others.
 */
export default function DashboardTile({
  title,
  icon,
  count,
  link,
  query,
  empty,
  isEmpty,
  loading,
  frame,
  className = "",
  children,
}) {
  const headingId = useId();
  const body = query ? (
    <QueryBoundary
      query={query}
      loading={loading ?? <CardSkeleton lines={3} />}
      error={(error, retry) => (
        <ErrorState error={error} variant="compact" as="h3" title={frame?.errorTitle} onRetry={retry} />
      )}
      empty={empty}
      isEmpty={isEmpty}
    >
      {children}
    </QueryBoundary>
  ) : typeof children === "function" ? (
    children()
  ) : (
    children
  );

  return (
    <section className={`dash-tile ${className}`.trim()} aria-labelledby={headingId}>
      <header className="dash-tile__header">
        {frame?.dragHandle}
        <h2 className="dash-tile__title" id={headingId}>
          {icon && (
            <span className="dash-tile__icon" aria-hidden="true">
              {icon}
            </span>
          )}
          {title}
        </h2>
        {count !== undefined && count !== null && <Badge count={count} />}
      </header>
      {frame?.controls}
      <div className="dash-tile__body">{body}</div>
      {link && (
        <footer className="dash-tile__footer">
          <Link to={link.to} className="dash-tile__link">
            {link.label} <span aria-hidden="true">→</span>
          </Link>
        </footer>
      )}
    </section>
  );
}
