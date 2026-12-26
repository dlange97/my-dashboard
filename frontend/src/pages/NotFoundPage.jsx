import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { NAV_MODULES, firstAllowedPath } from "../app/routeConfig";
import "../components/ui/Button.css";
import "../components/shell/shell.css";

function Illustration({ forbidden }) {
  return (
    <svg className="status-page__art" width="96" height="96" viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="28" stroke="currentColor" strokeWidth="2.5" />
      {forbidden ? (
        <path d="M20 32h24" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      ) : (
        <path d="M26 26a6 6 0 1 1 8.5 5.5c-1.6.8-2.5 2-2.5 3.5v2M32 44v.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      )}
    </svg>
  );
}

/**
 * 404 / 403 page. Inside the shell (signed in) it keeps the navigation and
 * links to the first module the user may open (403-safe, not always "/").
 * `standalone` (signed out) shows a link to sign in instead.
 */
export default function NotFoundPage({ type = "notfound", standalone = false }) {
  const { t } = useTranslation();
  const { hasPermission, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const forbidden = type === "forbidden";
  const kind = forbidden ? "forbidden" : "notFound";

  const target = isAuthenticated && !standalone ? firstAllowedPath(hasPermission) : null;
  const targetModule = target
    ? NAV_MODULES.find((module) => module.to(hasPermission) === target)
    : null;

  return (
    <section className={`status-page${standalone ? " status-page--standalone" : ""}`}>
      <Illustration forbidden={forbidden} />
      <h1 className="status-page__title" data-page-title tabIndex={-1}>
        {t(`state.error.${kind}.title`, forbidden ? "No access" : "Page not found")}
      </h1>
      <p className="status-page__body">
        {t(
          `state.error.${kind}.body`,
          forbidden
            ? "You don't have permission to view this section."
            : "The address may have changed or the page was removed.",
        )}
      </p>
      <p className="status-page__code">
        {t("state.error.code", "Error code")}: {forbidden ? "403" : "404"}
      </p>
      <div className="status-page__actions">
        {standalone || !isAuthenticated ? (
          <Link className="btn btn--primary btn--md" to="/login">
            {t("state.goToLogin", "Go to sign in")}
          </Link>
        ) : (
          targetModule && (
            <Link className="btn btn--primary btn--md" to={target}>
              {t("state.backTo", "Back to: {name}", {
                name: t(targetModule.titleKey, targetModule.fallback),
              })}
            </Link>
          )
        )}
        {!standalone && (
          <button type="button" className="btn btn--secondary btn--md" onClick={() => navigate(-1)}>
            <span aria-hidden="true">←</span> {t("common.back", "Back")}
          </button>
        )}
      </div>
    </section>
  );
}
