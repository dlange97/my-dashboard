import React, { Suspense } from "react";
import { Routes, Route, Navigate, useLocation, useSearchParams } from "react-router";
import { lazyChunk } from "./app/lazyChunk";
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
import NotFoundPage from "./pages/NotFoundPage";
import SetPasswordPage from "./pages/SetPasswordPage";
import InstancePickerPage from "./pages/InstancePickerPage";

const DashboardPage = lazyChunk(() => import("./pages/DashboardPage"));
const TodoPage = lazyChunk(() => import("./pages/TodoPage"));
const ShoppingPage = lazyChunk(() => import("./pages/ShoppingPage"));
const EventsPage = lazyChunk(() => import("./pages/EventsPage"));
const CalendarPage = lazyChunk(() => import("./pages/CalendarPage"));
const MapPage = lazyChunk(() => import("./pages/MapPage"));
const UsersPage = lazyChunk(() => import("./pages/UsersPage"));
const SettingsPage = lazyChunk(() => import("./pages/SettingsPage"));
const NotesPage = lazyChunk(() => import("./pages/NotesPage"));
// S05: "this is my device" (any signed-in user; personal, per browser profile).
const DevicePage = lazyChunk(() => import("./pages/DevicePage"));
const ChecklistsIndexPage = lazyChunk(() => import("./pages/checklists/ChecklistsIndexPage"));
const ChecklistTemplatePage = lazyChunk(() => import("./pages/checklists/ChecklistTemplatePage"));
const ChecklistRunPage = lazyChunk(() => import("./pages/checklists/ChecklistRunPage"));
const ChecklistTrashPage = lazyChunk(() => import("./pages/checklists/ChecklistTrashPage"));
const TrackingPage = lazyChunk(() => import("./pages/tracking/TrackingPage"));
// Dev-only component gallery; tree-shaken from production builds.
const UiGalleryPage = import.meta.env.DEV
  ? lazyChunk(() => import("./pages/UiGalleryPage"))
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
          <Route path="tracking" element={<RequirePermission permission="tracking.view"><TrackingPage /></RequirePermission>} />
          <Route path="tracking/new" element={<RequirePermission permission="tracking.view"><TrackingPage /></RequirePermission>} />
          <Route path="tracking/:topicId" element={<RequirePermission permission="tracking.view"><TrackingPage /></RequirePermission>} />
          <Route path="tracking/:topicId/edit" element={<RequirePermission permission="tracking.view"><TrackingPage /></RequirePermission>} />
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
