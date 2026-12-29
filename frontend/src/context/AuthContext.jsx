import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { hasAnyPermission, hasPermission } from "../auth/permissions";
import api, { onInstanceAccessLost, onSessionExpired, onSessionRefreshed } from "../api/api";
import { queryClient } from "../api/queryClient";
import { clearAllDrafts, endDraftScope, flushDrafts, setDraftScope } from "../utils/drafts";
import { draftsSurviveSessionEnd, readRefreshExpiresAt } from "../utils/draftsSessionEnd";
import { offlineData } from "../offline/offlineData";
import { hasStoredSession } from "../platform";
import { stopLive } from "../live/liveController";

const AuthContext = createContext(null);

// TOKEN_KEY is no longer written to localStorage — the JWT is stored as an
// httpOnly cookie by the auth-service. We keep the constant only to migrate
// away any previously stored value on first load.
const TOKEN_KEY = "dashboard_token";
const USER_KEY = "dashboard_user";
const LANG_KEY = "dashboard_lang";
const INSTANCE_KEY = "dashboard_instance_id";

const APP_DOMAIN = "mydashboard";

export const SESSION_NOTICE_EXPIRED = "expired";
/** K4: the stored instance is no longer accessible (403 from any service). */
export const SESSION_NOTICE_INSTANCE_ACCESS = "instance_access";
/** Last e-mail used to sign in (pre-fills the login form; not a secret). */
export const LAST_EMAIL_KEY = "dashboard_last_email";
const AUTH_CHANNEL = "mydashboard-auth";

/** Extract the subdomain from the browser hostname, e.g. "lange" from "lange.mydashboard.local". */
function extractSubdomain() {
  if (typeof window === "undefined") return null;
  const { hostname } = window.location;
  const match = hostname.match(
    new RegExp(`^([a-z0-9-]+)\\.${APP_DOMAIN}\\.(local|com)$`),
  );
  return match ? match[1] : null;
}

/** Offline data (F7a): failures of the local store never block signing in or out. */
async function prepareOfflineData(userId) {
  try {
    await offlineData().onSignedIn(userId);
  } catch {
    // IndexedDB unavailable or broken: nothing durable can be read either
  }
}

/**
 * Starts an offline task NOW (S02: its synchronous part writes the "wipe in progress" marker before the caller
 * continues, so a tab closed right after still finishes the wipe at the next start). Never throws.
 */
function runOffline(task) {
  try {
    Promise.resolve(task()).catch(() => {
      // see prepareOfflineData
    });
  } catch {
    // see prepareOfflineData
  }
}

/** S02/C38: expiry of the refresh cookie from a login or refresh response. */
function noteOfflineSession(body) {
  try {
    offlineData().noteSession?.({ refreshExpiresAt: body?.refreshExpiresAt });
  } catch {
    // storage unavailable
  }
}

/** The dashboard may take its layout from the profile of the cold start only this long after it was read. */
const FRESH_PROFILE_MS = 10_000;

/** Non-sensitive profile snapshot persisted in localStorage. */
function toStoredUser(profile, instanceId) {
  return {
    id: profile.id,
    email: profile.email,
    firstName: profile.firstName,
    lastName: profile.lastName,
    roles: profile.roles ?? ["ROLE_USER"],
    status: profile.status ?? "active",
    language: profile.language ?? "en",
    dashboardLayout: profile.dashboardLayout ?? null,
    permissions: profile.permissions ?? [],
    instanceId: instanceId ?? null,
  };
}

function persistUser(user) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  if (user.language) {
    localStorage.setItem(LANG_KEY, user.language);
  }
}

export function AuthProvider({ children }) {
  // We no longer persist the raw JWT in localStorage.
  // isAuthenticated is derived from whether `user` is populated.
  // On cold start we call /auth/me — if the httpOnly cookie is still valid the
  // server returns the current user; if not, the user is treated as logged out.
  const [user, setUser] = useState(() => {
    // Migrate: clear any token that was stored by a previous version.
    localStorage.removeItem(TOKEN_KEY);

    const stored = localStorage.getItem(USER_KEY);
    if (!stored) return null;

    try {
      const parsed = JSON.parse(stored);
      // One source of truth (F6c): the API client takes the header from INSTANCE_KEY, so does the context.
      const activeInstance = localStorage.getItem(INSTANCE_KEY);
      return parsed && activeInstance ? { ...parsed, instanceId: activeInstance } : parsed;
    } catch {
      localStorage.removeItem(USER_KEY);
      return null;
    }
  });

  // L0W-01: drafts belong to this user and instance. Set during render (idempotent, module-level),
  // so it is current before any view reads or writes a draft in the same pass.
  setDraftScope(user?.id, user?.instanceId);

  const [needsInstanceSelection, setNeedsInstanceSelection] = useState(false);
  // isReady: false until the initial /auth/me check completes, so we don't
  // flash a login screen while the cookie-based session is being verified.
  const [isReady, setIsReady] = useState(false);
  // Reason shown on the login screen after a forced logout (e.g. "expired").
  const [sessionNotice, setSessionNotice] = useState(null);

  const userRef = useRef(user);
  // S04: bumped by every sign-out; a continuation after an await writes the profile only in the same session.
  const sessionEpochRef = useRef(0);
  const stillSignedIn = useCallback(
    (epoch) => epoch === sessionEpochRef.current && userRef.current !== null && localStorage.getItem(USER_KEY) !== null,
    [],
  );
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  /**
   * Resolves the active instance when the profile does not carry one:
   * one instance → auto-select; a previously stored instance that the user
   * still belongs to → keep it; otherwise the selector page is shown.
   */
  const discoverInstance = useCallback(async (prefetched) => {
    try {
      const instances = Array.isArray(prefetched) ? prefetched : await api.getMyInstances();
      const list = Array.isArray(instances) ? instances : [];
      const stored = localStorage.getItem(INSTANCE_KEY);
      const chosen =
        list.length === 1
          ? list[0].id
          : list.find((instance) => instance.id === stored)?.id;
      if (chosen) {
        localStorage.setItem(INSTANCE_KEY, chosen);
        setUser((prev) => (prev ? { ...prev, instanceId: chosen } : prev));
        setNeedsInstanceSelection(false);
      } else {
        setNeedsInstanceSelection(true);
      }
    } catch {
      // If discovery fails, route to selector where a clear error is shown.
      setNeedsInstanceSelection(true);
    }
  }, []);

  /**
   * Called after a successful POST /auth/login. The access token
   * lives only in the httpOnly cookie, so the profile comes from `user` in the
   * response or — when absent — from GET /auth/me. Rejects when no profile
   * can be obtained (e.g. the cookie was not set).
   */
  const login = useCallback(
    async (response = {}) => {
      let profile = response?.user;
      if (!profile?.id) {
        const me = await api.me();
        profile = me?.user;
      }
      if (!profile?.id) {
        throw new Error("Unable to load the user profile.");
      }

      const instanceId = response?.instanceId ?? profile.instanceId ?? null;
      const nextUser = toStoredUser(profile, instanceId);
      // C0 4.7 / SR-C35b: offline data of another user is gone before this user's first render.
      await prepareOfflineData(profile.id);
      noteOfflineSession(response);
      persistUser(nextUser);
      try {
        if (nextUser.email) localStorage.setItem(LAST_EMAIL_KEY, nextUser.email);
      } catch {
        // storage unavailable
      }
      if (instanceId) {
        localStorage.setItem(INSTANCE_KEY, instanceId);
      }
      setNeedsInstanceSelection(false);
      setSessionNotice(null);
      setUser(nextUser);

      if (!instanceId) {
        // Web login returns `instances` (K4): no extra request when present.
        await discoverInstance(response?.instances);
      }
      return nextUser;
    },
    [discoverInstance],
  );

  // F6c: the instance lives in INSTANCE_KEY (what the API client sends) and in the stored profile,
  // so a reload hydrates the same value the header carries. Writing USER_KEY fires `storage` in the
  // other tabs only for a key their listener ignores: no loop.
  // F6c-R02: the profile is written back only while it is still stored. A sign-out in another tab removes
  // USER_KEY; whichever arrives first (its BroadcastChannel "logout" or the `storage` event), the profile
  // must not reappear in localStorage.
  const adoptInstance = useCallback((instanceId) => {
    const current = userRef.current;
    if (current && localStorage.getItem(USER_KEY) !== null) persistUser({ ...current, instanceId });
    setUser((prev) => (prev ? { ...prev, instanceId } : prev));
  }, []);

  const selectInstance = useCallback(
    (instanceId) => {
      localStorage.setItem(INSTANCE_KEY, instanceId);
      adoptInstance(instanceId);
      setNeedsInstanceSelection(false);
    },
    [adoptInstance],
  );

  const clearLocalSession = useCallback(() => {
    // SR-L35: the live stream (and the in-memory hub token of the desktop) goes first.
    stopLive();
    // Synchronously: listeners running before the next render (storage event) must already see "signed out".
    userRef.current = null;
    sessionEpochRef.current += 1;
    // L0W-01: a view unmounted by this sign-out writes no draft.
    endDraftScope();
    localStorage.removeItem(USER_KEY);
    queryClient.clear();
    setUser(null);
    setNeedsInstanceSelection(false);
  }, []);

  // K4/F6b: another tab switched (or dropped) the stored instance. `storage` events fire only in
  // the OTHER tabs, so our own writes never loop back. This tab follows: cache cleared, context
  // updated; sections keyed by instance remount, which also empties sensitive forms.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== null && event.key !== INSTANCE_KEY) return;
      const current = userRef.current;
      if (!current) return;
      const next = event.key === null ? null : (event.newValue ?? null);
      if ((current.instanceId ?? null) === next) return;
      queryClient.clear();
      adoptInstance(next);
      setNeedsInstanceSelection(next === null);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [adoptInstance]);

  // Cross-tab logout (UX 2.3): every tab drops its session together.
  const channelRef = useRef(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return undefined;
    const channel = new BroadcastChannel(AUTH_CHANNEL);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      if (event?.data?.type !== "logout" || !userRef.current) return;
      if (event.data.reason === SESSION_NOTICE_EXPIRED) {
        // L0WF-01: the same rule as the tab that saw the refresh code; no or unknown code = wipe.
        if (draftsSurviveSessionEnd(event.data.code, { refreshExpiresAt: event.data.refreshExpiresAt })) flushDrafts();
        else clearAllDrafts();
        setSessionNotice(SESSION_NOTICE_EXPIRED);
        // The tab that saw the refresh code applied the policy to the durable store; here only memory goes.
        runOffline(() => offlineData().dropMemory());
      } else {
        setSessionNotice(null);
        runOffline(() => offlineData().onLogout());
        clearAllDrafts();
      }
      clearLocalSession();
    };
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [clearLocalSession]);

  const broadcastLogout = useCallback((reason = null, detail = null) => {
    try {
      const code = typeof detail?.code === "string" ? detail.code : null;
      const refreshExpiresAt = typeof detail?.refreshExpiresAt === "number" ? detail.refreshExpiresAt : null;
      channelRef.current?.postMessage({ type: "logout", reason, code, refreshExpiresAt });
    } catch {
      // channel closed — other tabs will notice on their next request
    }
  }, []);

  const logout = useCallback(() => {
    // SR-L35: close the live stream before the server clears the hub cookie and the session.
    stopLive();
    // Ask the server to clear the httpOnly cookie (and revoke the refresh token).
    api.logout().catch(() => {});
    // SR-C35a: offline data of every instance (and the keys) goes with an explicit sign-out.
    runOffline(() => offlineData().onLogout());
    localStorage.removeItem(INSTANCE_KEY);
    // L0W-01 / SR-L46: an explicit sign-out leaves no unsaved text behind on this device.
    clearAllDrafts();
    setSessionNotice(null);
    broadcastLogout();
    clearLocalSession();
  }, [clearLocalSession, broadcastLogout]);

  // Refresh failed somewhere in the API layer → keep drafts only on a plain expiry, drop the local
  // session and tell other tabs. ProtectedLayout then redirects to
  // /login?reason=session_expired&returnTo=…
  useEffect(
    () =>
      onSessionExpired((detail) => {
        if (!userRef.current) return;
        stopLive(); // SR-L35
        // SR-C36 (P5/D8): what stays on this device depends on WHY the refresh was refused.
        const userId = userRef.current.id;
        const code = detail?.code ?? null;
        // read before the offline layer clears it (L0WF-01)
        const refreshExpiresAt = readRefreshExpiresAt();
        runOffline(() => offlineData().onSessionEnded(userId, code));
        // L0WF-01: unsaved drafts stay only on a plain expiry; a security end wipes them (SR-C36).
        if (draftsSurviveSessionEnd(code, { refreshExpiresAt })) flushDrafts();
        else clearAllDrafts();
        setSessionNotice(SESSION_NOTICE_EXPIRED);
        broadcastLogout(SESSION_NOTICE_EXPIRED, { code, refreshExpiresAt });
        clearLocalSession();
      }),
    [clearLocalSession, broadcastLogout],
  );

  // K1: a successful refresh returns the current profile — keep it fresh
  // (permissions may have changed) without touching the chosen instance.
  useEffect(
    () =>
      onSessionRefreshed((profile, meta) => {
        const current = userRef.current;
        if (!current || !profile?.id) return;
        noteOfflineSession(meta);
        const next = toStoredUser(profile, current.instanceId ?? null);
        persistUser(next);
        setUser(next);
      }),
    [],
  );

  // K4: 403 "You do not have access to this instance." → forget the stored
  // instance, reload profile + instances and send the user to the picker.
  const instanceRecovery = useRef(false);
  useEffect(
    () =>
      onInstanceAccessLost(async (error) => {
        if (!userRef.current || instanceRecovery.current) return;
        instanceRecovery.current = true;
        const epoch = sessionEpochRef.current;
        const userIdAtStart = userRef.current.id;
        // SR-C35c / C36: removed from the instance -> its offline data goes now; other instances stay.
        const lostInstance = localStorage.getItem(INSTANCE_KEY);
        if (error?.code === "instance_access_denied" && lostInstance) {
          const userId = userRef.current.id;
          runOffline(() => offlineData().onInstanceForbidden(userId, lostInstance));
        }
        localStorage.removeItem(INSTANCE_KEY);
        queryClient.clear();
        setSessionNotice(SESSION_NOTICE_INSTANCE_ACCESS);
        setNeedsInstanceSelection(true);
        try {
          const me = await api.me();
          // S04: signed out (here or in another tab) while /auth/me was in flight: do not sign in again.
          if (me?.user && stillSignedIn(epoch) && me.user.id === userIdAtStart) {
            const next = toStoredUser(me.user, null);
            persistUser(next);
            setUser(next);
          }
        } catch {
          // the picker shows its own error state with "Try again"
        } finally {
          instanceRecovery.current = false;
        }
      }),
    [stillSignedIn],
  );

  const clearSessionNotice = useCallback(() => setSessionNotice(null), []);

  /** Re-reads /auth/me (e.g. after a 403 on a mutation) so permissions in the UI match the server. */
  const refreshProfile = useCallback(async () => {
    const epoch = sessionEpochRef.current;
    try {
      const me = await api.me();
      if (!me?.user || !stillSignedIn(epoch) || me.user.id !== userRef.current.id) return; // S04
      const next = toStoredUser(me.user, userRef.current?.instanceId ?? null);
      persistUser(next);
      setUser(next);
    } catch {
      // keep the current profile; the session handler deals with 401
    }
  }, [stillSignedIn]);

  /**
   * L2W-01: another tab (the live leader) has just re-read /auth/me and stored it; this tab takes the stored
   * profile instead of asking the server again. Same trust as a reload hydrating USER_KEY; another user is ignored.
   */
  const adoptStoredProfile = useCallback(() => {
    const current = userRef.current;
    if (!current) return;
    let stored;
    try {
      stored = JSON.parse(localStorage.getItem(USER_KEY) ?? "null");
    } catch {
      return;
    }
    if (!stored || typeof stored !== "object" || stored.id !== current.id) return;
    setUser(toStoredUser(stored, current.instanceId ?? null));
  }, []);

  // Resolve instanceId from subdomain on first load (before login)
  const subdomainResolved = useRef(false);
  useEffect(() => {
    if (subdomainResolved.current) return;
    subdomainResolved.current = true;

    const stored = localStorage.getItem(INSTANCE_KEY);
    if (stored) return; // already have an instance

    const subdomain = extractSubdomain();
    if (!subdomain) return;

    api
      .resolveInstanceBySubdomain(subdomain)
      .then((data) => {
        if (data?.id) {
          localStorage.setItem(INSTANCE_KEY, data.id);
          setUser((prev) => (prev ? { ...prev, instanceId: data.id } : prev));
        }
      })
      .catch(() => {
        // Subdomain doesn't match any instance — ignore
      });
  }, []);

  // On cold start: call /auth/me to verify the httpOnly cookie is still valid
  // and refresh the user's permissions from the server.
  const hasHydrated = useRef(false);
  // The profile the cold start has just read: the first screen need not ask /auth/me again a moment later.
  const freshProfile = useRef(null); // { profile, readAt }
  const takeFreshProfile = useCallback((current) => {
    const fresh = freshProfile.current;
    freshProfile.current = null; // once: every later visit reads the server
    // the very same object: not after a sign-out, another sign-in or an instance switch
    return fresh !== null && fresh.profile === current && Date.now() - fresh.readAt < FRESH_PROFILE_MS;
  }, []);
  useEffect(() => {
    if (hasHydrated.current) return;
    hasHydrated.current = true;

    // S02: a wipe interrupted by a closed tab or a crash is finished before anything else (and before /auth/me).
    const epoch = sessionEpochRef.current;
    Promise.resolve()
      .then(() => offlineData().completePendingWipe?.())
      .catch(() => {
        // the store stays memory-only while the marker is there (offlineData.storageFor)
      })
      .then(() => api.me())
      .then(async (data) => {
        // S04: signed out in another tab while /auth/me was in flight.
        if (epoch !== sessionEpochRef.current) return;
        if (!data?.user) {
          setUser(null);
          return;
        }

        // Prefer instanceId already stored in localStorage (set during previous
        // session or by subdomain resolver) over whatever /auth/me may return.
        const resolvedInstanceId =
          localStorage.getItem(INSTANCE_KEY) ??
          userRef.current?.instanceId ??
          null;
        const updated = toStoredUser(data.user, resolvedInstanceId);
        await prepareOfflineData(data.user.id);
        if (epoch !== sessionEpochRef.current) return; // S04
        persistUser(updated);
        setUser(updated);
        freshProfile.current = { profile: updated, readAt: Date.now() };

        // If instanceId is still missing, auto-discover it before marking the
        // app as ready, so that a page refresh never results in API requests
        // missing the X-Instance-Id header.
        if (!resolvedInstanceId) {
          await discoverInstance();
        }
      })
      .catch(async (error) => {
        // N-1 (desktop only): offline at start while the platform still holds the session (refresh token in the
        // OS credential store) is not a sign-out: keep the stored profile, the shell shows the offline banner
        // and the next request decides. Web: hasStoredSession() is always false, nothing changes there.
        // I-5 (D2): only when the stored token belongs to THIS profile (user id kept next to it in Rust).
        const stored = userRef.current;
        if (
          error?.status === 0 &&
          error?.code === "network_error" &&
          stored?.id &&
          epoch === sessionEpochRef.current &&
          (await hasStoredSession(stored.id))
        ) {
          await prepareOfflineData(stored.id);
          return;
        }
        // Cookie expired or invalid — treat as logged out.
        localStorage.removeItem(USER_KEY);
        setUser(null);
      })
      .finally(() => setIsReady(true));
  }, [discoverInstance]);

  const contextValue = useMemo(
    () => ({
      user,
      login,
      logout,
      selectInstance,
      needsInstanceSelection,
      isReady,
      isAuthenticated: !!user,
      sessionNotice,
      clearSessionNotice,
      refreshProfile,
      adoptStoredProfile,
      takeFreshProfile,
      hasPermission: (permission) => hasPermission(user, permission),
      hasAnyPermission: (permissions) => hasAnyPermission(user, permissions),
    }),
    [
      user,
      login,
      logout,
      selectInstance,
      needsInstanceSelection,
      isReady,
      sessionNotice,
      clearSessionNotice,
      refreshProfile,
      adoptStoredProfile,
      takeFreshProfile,
    ],
  );

  return (
    <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** The auth context or null outside <AuthProvider> (app-wide widgets rendered also in isolated tests). */
export function useOptionalAuth() {
  return useContext(AuthContext);
}
