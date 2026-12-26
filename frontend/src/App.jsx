import React, { Suspense, lazy } from "react";
import { Routes, Route, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { safeReturnTo } from "./utils/returnTo";
import { useAuth } from "./context/AuthContext";
import {
  FullPageLoading,
  HomeRoute,
  ProtectedLayout,
  RequirePermission,
} from "./app/RouteGuards";

import "./styles/base.css";
import "./styles/layout.css";

import Login from "./components/auth/Login";
import RequestAccess from "./components/auth/RequestAccess";
import NotFoundPage from "./pages/NotFoundPage";
import CheckoutPage from "./pages/CheckoutPage";
import SetPasswordPage from "./pages/SetPasswordPage";
import InstancePickerPage from "./pages/InstancePickerPage";

const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const TodoPage = lazy(() => import("./pages/TodoPage"));
const ShoppingPage = lazy(() => import("./pages/ShoppingPage"));
const EventsPage = lazy(() => import("./pages/EventsPage"));
const CalendarPage = lazy(() => import("./pages/CalendarPage"));
const MapPage = lazy(() => import("./pages/MapPage"));
const UsersPage = lazy(() => import("./pages/UsersPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const NotesPage = lazy(() => import("./pages/NotesPage"));
const WishSearchPage = lazy(() => import("./pages/WishSearchPage"));
// S05: "this is my device" (any signed-in user; personal, per browser profile).
const DevicePage = lazy(() => import("./pages/DevicePage"));
const ChecklistsIndexPage = lazy(() => import("./pages/checklists/ChecklistsIndexPage"));
const ChecklistTemplatePage = lazy(() => import("./pages/checklists/ChecklistTemplatePage"));
const ChecklistRunPage = lazy(() => import("./pages/checklists/ChecklistRunPage"));
const ChecklistTrashPage = lazy(() => import("./pages/checklists/ChecklistTrashPage"));
// Dev-only component gallery; tree-shaken from production builds.
const UiGalleryPage = import.meta.env.DEV
  ? lazy(() => import("./pages/UiGalleryPage"))
  : null;

function PublicRoute({ children }) {
  const { isAuthenticated, isReady } = useAuth();
  const [searchParams] = useSearchParams();
  if (!isReady) return <FullPageLoading />;
  if (!isAuthenticated) return children;
  return <Navigate to={safeReturnTo(searchParams.get("returnTo")) ?? "/"} replace />;
}

/** Redirect that keeps the query string and hash of the old URL. */
function RedirectKeepingQuery({ to }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
}

/** Requires authentication only — no instance selection check (used by /select-instance). */
function AuthOnlyRoute({ children }) {
  const { isAuthenticated, isReady } = useAuth();
  if (!isReady) return <FullPageLoading />;
  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

function App() {
  return (
    <Suspense fallback={<FullPageLoading />}>
      <Routes>
        <Route
          path="/login"
          element={
            <PublicRoute>
              <Login />
            </PublicRoute>
          }
        />
        <Route
          path="/login/request-access"
          element={
            <PublicRoute>
              <RequestAccess />
            </PublicRoute>
          }
        />
        <Route path="/checkout/:hash" element={<CheckoutPage />} />
        <Route path="/set-password/:token" element={<SetPasswordPage />} />
        <Route
          path="/select-instance"
          element={
            <AuthOnlyRoute>
              <InstancePickerPage />
            </AuthOnlyRoute>
          }
        />
        {UiGalleryPage && <Route path="/__ui" element={<UiGalleryPage />} />}

        <Route element={<ProtectedLayout />}>
          <Route
            index
            element={
              <HomeRoute>
                <DashboardPage />
              </HomeRoute>
            }
          />
          <Route
            path="todos"
            element={
              <RequirePermission permission="todos.view">
                <TodoPage />
              </RequirePermission>
            }
          />
          <Route
            path="shopping/:listId?"
            element={
              <RequirePermission permission="shopping.view">
                <ShoppingPage />
              </RequirePermission>
            }
          />
          <Route
            path="notes/:noteId?"
            element={
              <RequirePermission permission="notes.view">
                <NotesPage />
              </RequirePermission>
            }
          />
          <Route
            path="events"
            element={
              <RequirePermission permission="events.view">
                <EventsPage />
              </RequirePermission>
            }
          />
          <Route
            path="events/calendar"
            element={
              <RequirePermission permission="events.view">
                <CalendarPage />
              </RequirePermission>
            }
          />
          <Route
            path="map"
            element={
              <RequirePermission permission="map.view">
                <MapPage />
              </RequirePermission>
            }
          />
          <Route
            path="wish-search"
            element={
              <RequirePermission permission="wish.view">
                <WishSearchPage />
              </RequirePermission>
            }
          />
          <Route
            path="users/:userId?"
            element={
              <RequirePermission permission="users.view">
                <UsersPage />
              </RequirePermission>
            }
          />
          <Route
            path="settings/:section?"
            element={
              <RequirePermission permission="settings.view">
                <SettingsPage />
              </RequirePermission>
            }
          />
          {/* C-web (UX 1.2): static segments before :templateId */}
          <Route path="checklists" element={<RequirePermission permission="checklists.view"><ChecklistsIndexPage /></RequirePermission>} />
          <Route path="checklists/trash" element={<RequirePermission permission="checklists.view"><ChecklistTrashPage /></RequirePermission>} />
          <Route path="checklists/runs/:runId" element={<RequirePermission permission="checklists.view"><ChecklistRunPage /></RequirePermission>} />
          <Route path="checklists/:templateId" element={<RequirePermission permission="checklists.view"><ChecklistTemplatePage /></RequirePermission>} />
          <Route path="device" element={<DevicePage />} />
          {/* Compatibility redirects (UX 2.1) */}
          <Route path="calendar" element={<Navigate to="/events/calendar" replace />} />
          {/* F8: the map moved out of Events; keep saved links and their query (?event=). */}
          <Route path="events/map" element={<RedirectKeepingQuery to="/map" />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export default App;
