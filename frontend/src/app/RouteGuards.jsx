import React, { Suspense } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { SESSION_NOTICE_EXPIRED, useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import ChunkBoundary from "../components/pwa/ChunkBoundary";
import { EmptyState } from "../components/ui/Feedback";
import NotFoundPage from "../pages/NotFoundPage";
import { lazyChunk } from "./lazyChunk";
import { firstAllowedPath, isKnownAppPath } from "./routeConfig";

// The signed-in app (navigation, inbox, checklist sync) is not part of the sign-in page.
const loadShell = () => import("../components/shell/AppShell");
const AppShell = lazyChunk(loadShell);

/** Starts the download of the shell while /auth/me is still on its way (main.jsx, returning user). */
export function preloadShell() {
  loadShell().catch(() => {}); // the lazy component reports it
}

export function FullPageLoading() {
  const { t } = useTranslation();
  return (
    <div className="app-page-loading" role="status">
      {t("common.loading", "Loading…")}
    </div>
  );
}

/**
 * Layout route for the signed-in app: auth + instance checks, then the shell
 * with <Outlet/>. Signed-out users on unknown paths get a bare 404; on known
 * paths they go to /login with `returnTo`.
 */
export function ProtectedLayout() {
  const { isAuthenticated, isReady, needsInstanceSelection, user, sessionNotice } = useAuth();
  const location = useLocation();
  if (!isReady) return <FullPageLoading />;
  if (!isAuthenticated) {
    if (!isKnownAppPath(location.pathname)) return <NotFoundPage standalone />;
    const params = new URLSearchParams();
    if (sessionNotice === SESSION_NOTICE_EXPIRED) params.set("reason", "session_expired");
    const returnTo = `${location.pathname}${location.search}`;
    if (returnTo !== "/") params.set("returnTo", returnTo);
    const query = params.toString();
    return <Navigate to={`/login${query ? `?${query}` : ""}`} replace />;
  }
  if (needsInstanceSelection || !user?.instanceId) {
    return <Navigate to="/select-instance" replace />;
  }
  return (
    <ChunkBoundary as="h1">
      <Suspense fallback={<FullPageLoading />}>
        <AppShell>
          {/* key: switching the instance remounts the page and refetches its data */}
          <Outlet key={user.instanceId} />
        </AppShell>
      </Suspense>
    </ChunkBoundary>
  );
}

/** Route element: renders children or a 403 inside the shell. */
export function RequirePermission({ permission, anyOf, children }) {
  const { hasPermission, hasAnyPermission } = useAuth();
  const allowed = anyOf ? hasAnyPermission(anyOf) : hasPermission(permission);
  return allowed ? children : <NotFoundPage type="forbidden" />;
}

/**
 * `/`: the dashboard with dashboard.view, otherwise the first allowed module,
 * or an empty state when the user has no module at all.
 */
export function HomeRoute({ children }) {
  const { hasPermission } = useAuth();
  if (hasPermission("dashboard.view")) return children;
  const target = firstAllowedPath(hasPermission);
  if (target && target !== "/") return <Navigate to={target} replace />;
  return <NoModulesState />;
}

function NoModulesState() {
  return (
    <section>
      <EmptyState variant="no-access" as="h1" />
    </section>
  );
}

