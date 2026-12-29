import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import Button from "./Button";
import IconButton from "./IconButton";
import "./Feedback.css";

const ALERT_ICONS = { info: "ⓘ", success: "✓", warning: "⚠", error: "⚠" };

/**
 * Inline alert / banner. `live`: "polite" → role=status, "assertive" →
 * role=alert, undefined → static (no role). Icon + text, never colour only.
 */
export function Alert({
  variant = "info",
  title,
  children,
  action,
  onDismiss,
  live,
  icon,
  className = "",
}) {
  const { t } = useTranslation();
  const role = live === "assertive" ? "alert" : live === "polite" ? "status" : undefined;
  return (
    <div className={`alert alert--${variant} ${className}`.trim()} role={role}>
      <span className="alert__icon" aria-hidden="true">
        {icon ?? ALERT_ICONS[variant]}
      </span>
      <div className="alert__content">
        {title && <p className="alert__title">{title}</p>}
        {children && <div className="alert__body">{children}</div>}
      </div>
      {action && <div className="alert__action">{action}</div>}
      {onDismiss && (
        <IconButton icon="close" label={t("common.dismiss", "Dismiss")} variant="ghost" onClick={onDismiss} />
      )}
    </div>
  );
}

/** Info notice for view-only screens (settings without settings.manage). */
export function ReadOnlyNotice({ children }) {
  const { t } = useTranslation();
  return (
    <Alert variant="info" icon="🔒" className="read-only-notice">
      {children ??
        t(
          "readOnly.settings",
          "View only. Changes require an administrator (settings.manage permission).",
        )}
    </Alert>
  );
}

/**
 * Empty state. Variants: default, compact (tiles/panels), filtered
 * ("no results" + clear filters), no-access. `as` sets the heading level.
 * Pass `action` only when the user may perform it (*.manage).
 */
export function EmptyState({
  variant = "default",
  title,
  body,
  action,
  icon,
  as: Heading = "h2",
  onClearFilters,
  className = "",
}) {
  const { t } = useTranslation();
  const resolvedTitle =
    title ??
    (variant === "filtered"
      ? t("state.empty.filtered", "No results for these filters.")
      : variant === "no-access"
        ? t("state.empty.noAccess.title", "No access to modules")
        : "");
  const resolvedBody =
    body ??
    (variant === "no-access"
      ? t(
          "state.empty.noAccess.body",
          "Your account does not have access to any module yet.",
        )
      : null);
  return (
    <div className={`empty-state-block empty-state-block--${variant} ${className}`.trim()}>
      {icon && (
        <span className="empty-state-block__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <Heading className="empty-state-block__title">{resolvedTitle}</Heading>
      {resolvedBody && <p className="empty-state-block__body">{resolvedBody}</p>}
      {variant === "filtered" && onClearFilters && (
        <Button variant="secondary" size="sm" onClick={onClearFilters}>
          {t("state.empty.clearFilters", "Clear filters")}
        </Button>
      )}
      {action && <div className="empty-state-block__action">{action}</div>}
    </div>
  );
}

/** Maps an ApiError (F1) to a copy kind: network | forbidden | notFound | server. */
export function errorKind(error) {
  const status = error?.status;
  if (status === 0) return "network";
  if (status === 403) return "forbidden";
  if (status === 404) return "notFound";
  return "server";
}

const ERROR_COPY = {
  network: ["state.error.network.title", "Can't reach the server", "state.error.network.body", "Check your connection and try again."],
  forbidden: ["state.error.forbidden.title", "No access", "state.error.forbidden.body", "You don't have permission to view this section."],
  notFound: ["state.error.notFound.title", "Page not found", "state.error.notFound.body", "The address may have changed or the page was removed."],
  server: ["state.error.server.title", "Something went wrong", "state.error.server.body", "It's not you. Please try again in a moment."],
};

/**
 * Error state with human copy, "Try again" and collapsible details
 * (status, correlation id). `live` adds role=alert — use only for errors
 * caused by a user action.
 */
export function ErrorState({
  error,
  variant = "section",
  title,
  body,
  onRetry,
  action,
  live = false,
  as: Heading = "h2",
  className = "",
}) {
  const { t } = useTranslation();
  const kind = errorKind(error);
  const [titleKey, titleFb, bodyKey, bodyFb] = ERROR_COPY[kind];
  const correlationId =
    error?.correlationId ?? error?.body?.correlationId ?? error?.body?.correlation_id ?? null;
  return (
    <div
      className={`error-state error-state--${variant} ${className}`.trim()}
      role={live ? "alert" : undefined}
    >
      <Heading className="error-state__title">{title ?? t(titleKey, titleFb)}</Heading>
      {variant !== "compact" && <p className="error-state__body">{body ?? t(bodyKey, bodyFb)}</p>}
      <div className="error-state__actions">
        {onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t("common.retry", "Try again")}
          </Button>
        )}
        {action}
      </div>
      {variant !== "compact" && error?.status !== undefined && (
        <details className="error-state__details">
          <summary>{t("common.details", "Details")}</summary>
          <p>
            {t("state.error.code", "Error code")}: {error.status}
            {correlationId ? ` · ${correlationId}` : ""}
          </p>
        </details>
      )}
    </div>
  );
}
