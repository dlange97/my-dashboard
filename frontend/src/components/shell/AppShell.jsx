import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import api from "../../api/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../api/queryClient";
import { titleForPath, visibleModules } from "../../app/routeConfig";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import { MQ, useMediaQuery } from "../../hooks/useMediaQuery";
import { hasUnsavedChanges } from "../../utils/unsavedChanges";
import IconButton from "../ui/IconButton";
import Dialog, { Drawer } from "../ui/Dialog";
import ConfirmDialog from "../ui/ConfirmDialog";
import { CardSkeleton } from "../ui/Display";
import { useToast } from "../ui/Toast";
import Sidebar from "./Sidebar";
import UserMenu from "./UserMenu";
import InboxPanel, { InboxAnnouncer, InboxButton } from "./InboxPanel";
import OfflineBanner from "./OfflineBanner";
import { useUnsentChangesGuard } from "../../offline/useUnsentChangesGuard";
import ClientOutdatedBanner from "../pwa/ClientOutdatedBanner";
import ChunkBoundary from "../pwa/ChunkBoundary";
import { offlineData } from "../../offline/offlineData";
import { ChecklistsProvider } from "../../checklists/ChecklistsContext";
import { SyncStatusChip } from "../checklists/SyncStatus";
import { AccessLostDialog, SignOutDialog } from "../checklists/ChecklistDialogs";
import "./shell.css";

const COLLAPSE_KEY = "dashboard_sidebar_collapsed";

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Moves focus to the page <h1> (or <main>) after a route change (WCAG 2.4.3). */
function useFocusOnNavigation(mainRef) {
  const location = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    const main = mainRef.current;
    if (!main) return undefined;
    // Suspense keeps the previous page in the DOM with display:none.
    const isHidden = (el) => {
      for (let node = el; node && node !== main; node = node.parentElement) {
        if (node.hidden || node.style?.display === "none") return true;
      }
      return false;
    };
    const focusHeading = () => {
      const heading = Array.from(main.querySelectorAll("[data-page-title], h1")).find(
        (el) => !isHidden(el),
      );
      if (!heading) return false;
      if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: false });
      return true;
    };
    if (focusHeading()) return undefined;
    // Lazy pages render their heading later.
    const observer = new MutationObserver(() => {
      if (focusHeading()) observer.disconnect();
    });
    observer.observe(main, { childList: true, subtree: true });
    const timeout = setTimeout(() => {
      observer.disconnect();
      if (!main.contains(document.activeElement)) main.focus();
    }, 2000);
    return () => {
      observer.disconnect();
      clearTimeout(timeout);
    };
  }, [location.pathname, mainRef]);
}

/**
 * Application shell: skip link, sidebar (instance switcher + navigation),
 * topbar (menu, title, inbox, account menu), <main id="main"> with the page.
 * Mounted once by the protected layout route; pages render in `children`.
 */
export default function AppShell({ children }) {
  // C-web: checklist sync (engine per user + instance) lives as long as the shell; inside AuthContext.
  return (
    <ChecklistsProvider>
      <AppShellLayout>{children}</AppShellLayout>
    </ChecklistsProvider>
  );
}

function AppShellLayout({ children }) {
  const { user, hasPermission, logout, selectInstance } = useAuth();
  // U3 F14: unsent changes that live only in this tab (no "this is my device") ask before the tab closes.
  useUnsentChangesGuard(user?.id ?? null);
  const { t, changeLocale } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const isDesktop = useMediaQuery(MQ.lg);
  const isTablet = useMediaQuery(MQ.md) && !isDesktop;
  const mainRef = useRef(null);
  const [collapsedPref, setCollapsedPref] = useState(readCollapsed);
  const [navOpen, setNavOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [switchDialogOpen, setSwitchDialogOpen] = useState(false);
  const [pendingInstance, setPendingInstance] = useState(null);

  const queryClient = useQueryClient();
  const instancesQuery = useQuery({ queryKey: queryKeys.myInstances(), queryFn: () => api.getMyInstances() });
  const instances = Array.isArray(instancesQuery.data) ? instancesQuery.data : [];
  const currentInstance = instances.find((instance) => instance.id === user?.instanceId) ?? null;

  const has = useCallback((permission) => hasPermission(permission), [hasPermission]);
  const modules = visibleModules(has);
  const route = titleForPath(location.pathname);
  const pageTitle = route ? t(route.titleKey, route.fallback) : "";
  useDocumentTitle(pageTitle, currentInstance?.name);
  useFocusOnNavigation(mainRef);

  // Close the mobile drawer on navigation.
  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  const collapsed = isTablet ? true : collapsedPref;
  const toggleCollapsed = () => {
    setCollapsedPref((value) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, value ? "0" : "1");
      } catch {
        // ignore
      }
      return !value;
    });
  };

  const doSwitch = (instance) => {
    setPendingInstance(null);
    setSwitchDialogOpen(false);
    // K4: JWT carries `instances`, the X-Instance-Id header is enough (no new token).
    selectInstance(instance.id);
    queryClient.clear();
    navigate("/");
    toast.success(t("shell.instance.switched", "Switched to: {name}", { name: instance.name }));
  };

  const requestSwitch = (instance) => {
    if (hasUnsavedChanges()) setPendingInstance(instance);
    else doSwitch(instance);
  };

  const handleLocale = async (next) => {
    await changeLocale(next);
    try {
      await api.updateMyLanguage(next);
    } catch {
      // best effort: the local preference is already applied
    }
  };

  const [signOutPending, setSignOutPending] = useState(0);
  const signOutNow = () => {
    setSignOutPending(0);
    queryClient.clear();
    logout();
  };
  // U2 2.5 / O-6: unsent changes make sign-out a decision (send first, or sign out and lose them).
  const handleSignOut = async () => {
    let pending = 0;
    try {
      pending = await offlineData().pendingChanges(user?.id ?? null);
    } catch {
      pending = 0;
    }
    if (pending > 0) setSignOutPending(pending);
    else signOutNow();
  };

  const sidebarProps = {
    modules,
    has,
    instances,
    currentInstanceId: user?.instanceId,
    onSelectInstance: requestSwitch,
  };

  return (
    <div className={`app-shell${collapsed ? " app-shell--collapsed" : ""}${route?.fullBleed ? " app-shell--full-bleed" : ""}`}>
      <a className="skip-link" href="#main">
        {t("shell.skipToContent", "Skip to content")}
      </a>

      {(isDesktop || isTablet) && (
        <aside className="app-shell__sidebar">
          <Sidebar
            {...sidebarProps}
            collapsed={collapsed}
            onToggleCollapsed={isDesktop ? toggleCollapsed : undefined}
          />
        </aside>
      )}

      <div className="app-shell__body">
        <header className="topbar">
          {!isDesktop && (
            <IconButton
              icon="menu"
              size="md"
              variant="ghost"
              label={t("shell.nav.open", "Open menu")}
              aria-expanded={navOpen}
              onClick={() => setNavOpen(true)}
            />
          )}
          <p className="topbar__title" aria-hidden="true">
            {pageTitle}
          </p>
          <div className="topbar__actions">
            <SyncStatusChip />
            <InboxButton open={inboxOpen} onToggle={() => setInboxOpen((value) => !value)} />
            <UserMenu
              user={user}
              canSwitchInstance={instances.length > 1}
              onSwitchInstance={() => setSwitchDialogOpen(true)}
              onChangeLocale={handleLocale}
              onSignOut={handleSignOut}
            />
          </div>
        </header>

        <OfflineBanner userId={user?.id ?? null} />
        <ClientOutdatedBanner />
        <main id="main" ref={mainRef} tabIndex={-1} className="app-shell__main">
          <ChunkBoundary resetKey={location.pathname} as="h1">
            <Suspense fallback={<CardSkeleton />}>{children}</Suspense>
          </ChunkBoundary>
        </main>
      </div>

      {!isDesktop && (
        <Drawer
          side="left"
          open={navOpen}
          onClose={() => setNavOpen(false)}
          title={t("shell.nav.label", "Main navigation")}
          className="nav-drawer"
        >
          <Sidebar {...sidebarProps} onNavigate={() => setNavOpen(false)} />
        </Drawer>
      )}

      <InboxPanel open={inboxOpen} onClose={() => setInboxOpen(false)} />
      <InboxAnnouncer />
      <AccessLostDialog />
      <SignOutDialog
        open={signOutPending > 0}
        pending={signOutPending}
        online={typeof navigator === "undefined" ? true : navigator.onLine !== false}
        onCancel={() => setSignOutPending(0)}
        onSignOut={signOutNow}
      />

      <Dialog
        open={switchDialogOpen}
        onClose={() => setSwitchDialogOpen(false)}
        title={t("shell.instance.switch", "Switch instance")}
        size="sm"
      >
        <ul className="instance-choices">
          {instances.map((instance) => (
            <li key={instance.id}>
              <button
                type="button"
                className="instance-choice"
                aria-current={instance.id === user?.instanceId ? "true" : undefined}
                onClick={() => requestSwitch(instance)}
              >
                <span className="instance-switcher__name">{instance.name}</span>
                {instance.subdomain && (
                  <span className="instance-switcher__host">{instance.subdomain}.mydashboard</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingInstance)}
        title={t("shell.instance.unsaved.title", "You have unsaved changes")}
        message={t("shell.instance.unsaved.body", "Switching the instance will discard unsaved changes.")}
        cancelLabel={t("shell.instance.unsaved.stay", "Stay")}
        confirmLabel={t("shell.instance.unsaved.switch", "Discard and switch")}
        onCancel={() => setPendingInstance(null)}
        onConfirm={() => doSwitch(pendingInstance)}
      />
    </div>
  );
}
