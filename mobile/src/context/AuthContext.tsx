import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { decodeJwtClaims, hasAnyPermission, hasPermission } from '../auth/permissions';
import api, {
  refreshSession,
  refreshSessionOutcome,
  setOnInstanceInvalid,
  setOnSessionExpired,
} from '../api/api';
import {
  clearSession,
  getSession,
  hydrateSession,
  isTokenExpired,
  sessionTtlMs,
  sessionUserId,
  setInstanceId,
  startSession,
  bumpSessionEpoch,
} from '../api/session';
import { offlineStore } from '../checklists/sync/offlineStore';
import { stopLive } from '../live/liveController';
import type { User, LoginResponse } from '../types';

export const SESSION_NOTICE_EXPIRED = 'expired';
/** K4: the selected instance is no longer accessible (403) or none was sent (400). */
export const INSTANCE_NOTICE_LOST = 'instance_lost';
/** CM-03: the previous user's offline data could not be removed, so this session was not opened. */
export const SESSION_NOTICE_OFFLINE_STORAGE = 'offline_storage';

/** Sign-in refused because the offline store could not remove another user's data (fail closed, CM-03). */
export class SignInBlockedError extends Error {
  constructor() {
    super('The offline data of the previous user could not be removed');
    this.name = 'SignInBlockedError';
  }
}

interface AuthContextValue {
  token: string | null;
  user: User | null;
  login: (response: LoginResponse) => Promise<void>;
  logout: () => Promise<void>;
  selectInstance: (instanceId: string) => Promise<void>;
  /** Re-reads /auth/me (live E9–E11); a lost instance leads to the picker or the only one left. */
  refreshProfile: () => Promise<void>;
  /** Opens the instance picker (users with more than one instance). */
  switchInstance: () => void;
  needsInstanceSelection: boolean;
  isAuthenticated: boolean;
  isReady: boolean;
  /** Reason for the last forced logout, e.g. "expired". */
  sessionNotice: string | null;
  /** Why the instance picker is shown, e.g. "instance_lost". */
  instanceNotice: string | null;
  hasPermission: (permission: string) => boolean;
  hasAnyPermission: (permissions: string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Non-sensitive profile data lives in AsyncStorage (SecureStore has a ~2 kB
// limit on Android and the permission list can exceed it).
const USER_KEY = 'dashboard_user';
const LANG_KEY = 'dashboard_lang';

/**
 * Offline checklist store (C-mobile): failures of a wipe never block signing OUT (a wipe that did not finish is
 * completed at the next start, SqliteStorage marker). Signing IN fails closed instead (CM-03, see login).
 */
async function offline<T>(step: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await step();
  } catch {
    return fallback;
  }
}

async function persistUser(user: User): Promise<void> {
  await AsyncStorage.setItem(USER_KEY, JSON.stringify(user));
  if (user.language) {
    await SecureStore.setItemAsync(LANG_KEY, user.language);
  }
}

async function readStoredUser(): Promise<User | null> {
  // Migrate the profile from SecureStore written by older app versions.
  const legacy = await SecureStore.getItemAsync(USER_KEY);
  if (legacy) {
    await AsyncStorage.setItem(USER_KEY, legacy);
    await SecureStore.deleteItemAsync(USER_KEY);
  }
  const raw = await AsyncStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    await AsyncStorage.removeItem(USER_KEY);
    return null;
  }
}

/**
 * Returns a usable access token: the stored one, or a refreshed one.
 * `keep` is true when the refresh failed only transiently (network, 5xx): the
 * tokens must then stay in SecureStore so the next start can try again, and
 * the (expired) access token is returned so the app opens with the stored
 * profile; API calls refresh again on their own.
 */
async function resolveAccessToken(): Promise<{ token: string | null; keep: boolean }> {
  const session = await hydrateSession();
  if (session.accessToken && !isTokenExpired(session.accessToken)) {
    return { token: session.accessToken, keep: false };
  }
  if (session.refreshToken) {
    const outcome = await refreshSessionOutcome();
    if (outcome === 'ok') return { token: getSession().accessToken, keep: false };
    if (outcome === 'transient') return { token: session.accessToken, keep: true };
  }
  return { token: null, keep: false };
}

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : undefined;
}

/** Builds the profile from the API `user` with JWT claims as a fallback. */
function toUser(
  source: Partial<User> | undefined,
  claims: Partial<User>,
  instanceId: string | null,
): User {
  return {
    id: source?.id ?? claims.id ?? '',
    email: source?.email ?? claims.email ?? '',
    firstName: source?.firstName ?? claims.firstName ?? '',
    lastName: source?.lastName ?? claims.lastName ?? '',
    roles: source?.roles ?? claims.roles ?? ['ROLE_USER'],
    status: source?.status ?? claims.status ?? 'active',
    language: source?.language ?? claims.language ?? 'en',
    dashboardLayout: source?.dashboardLayout ?? claims.dashboardLayout ?? null,
    permissions: source?.permissions ?? claims.permissions ?? [],
    instanceId,
    instances: stringList(source?.instances) ?? stringList(claims.instances),
  };
}

type InstanceDecision =
  | { kind: 'use'; instanceId: string }
  | { kind: 'pick' }
  | { kind: 'unknown' };

/**
 * K4: which instance to send in X-Instance-Id. The stored choice wins while it
 * is still in `instances`; a single instance is selected automatically.
 */
function decideInstance(
  instances: string[] | undefined,
  preferred: (string | null | undefined)[],
): InstanceDecision {
  if (!instances) {
    const first = preferred.find((id): id is string => !!id);
    return first ? { kind: 'use', instanceId: first } : { kind: 'unknown' };
  }
  const kept = preferred.find((id): id is string => !!id && instances.includes(id));
  if (kept) return { kind: 'use', instanceId: kept };
  if (instances.length === 1) return { kind: 'use', instanceId: instances[0] };
  return { kind: 'pick' };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [needsInstanceSelection, setNeedsInstanceSelection] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [instanceNotice, setInstanceNotice] = useState<string | null>(null);
  const hasHydrated = useRef(false);
  const mounted = useRef(true);
  const instanceRecovery = useRef<Promise<void> | null>(null);
  /** CM-02: bumped by every sign-in and sign-out; late steps of an older session check it before they act. */
  const authEpoch = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const resetState = useCallback(() => {
    setToken(null);
    setUser(null);
    setNeedsInstanceSelection(false);
    setInstanceNotice(null);
  }, []);

  /** Stores the chosen instance (or asks the user to pick one). */
  const applyInstanceDecision = useCallback(async (decision: InstanceDecision) => {
    if (decision.kind === 'use') {
      await setInstanceId(decision.instanceId);
      if (!mounted.current) return;
      setUser((prev) => (prev ? { ...prev, instanceId: decision.instanceId } : prev));
      setNeedsInstanceSelection(false);
      return;
    }
    if (decision.kind === 'pick') {
      await setInstanceId(null);
      if (!mounted.current) return;
      setUser((prev) => (prev ? { ...prev, instanceId: null } : prev));
      setNeedsInstanceSelection(true);
      return;
    }
    // Membership unknown (legacy payload): ask the server.
    try {
      const list = await api.getMyInstances();
      const ids = (list ?? []).map((i) => i.id);
      if (ids.length === 1) {
        await applyInstanceDecision({ kind: 'use', instanceId: ids[0] });
      } else if (ids.length > 1) {
        await applyInstanceDecision({ kind: 'pick' });
      }
    } catch {
      // Instance selection can be retried on the next request.
    }
  }, []);

  // ── Bootstrap: hydrate session once, check `exp`, refresh if needed ──
  useEffect(() => {
    (async () => {
      try {
        await offline(() => offlineStore().start(), undefined);
        const { token: accessToken, keep } = await resolveAccessToken();
        if (!accessToken) {
          // Transient refresh failure without a usable token: stay logged out
          // for now but keep the refresh token for the next start.
          if (!keep) {
            // SR-C36: no session any more (token client): the offline data goes too.
            await offline(() => offlineStore().onLogout(), 0);
            await clearSession();
            await AsyncStorage.removeItem(USER_KEY);
          }
          return;
        }
        // SR-C35b/C37: other users' offline data goes before anything renders; the id comes from the token.
        const tokenUser = sessionUserId();
        if (tokenUser) {
          try {
            await offlineStore().onSignedIn(tokenUser, sessionTtlMs());
          } catch {
            // CM-03 fail closed: no session on top of another user's data. The tokens stay, so the next start
            // (or signing in again) retries the wipe.
            if (mounted.current) setSessionNotice(SESSION_NOTICE_OFFLINE_STORAGE);
            return;
          }
        }
        let storedUser = await readStoredUser();
        if (storedUser && tokenUser && storedUser.id !== tokenUser) {
          // CM-03: the cached profile belongs to someone else: the token decides, /auth/me fills the profile
          await AsyncStorage.removeItem(USER_KEY);
          storedUser = null;
        }
        const { instanceId } = getSession();
        if (!mounted.current) return;
        setToken(accessToken);
        if (storedUser) {
          setUser({ ...storedUser, instanceId: instanceId ?? storedUser.instanceId ?? null });
        }
      } catch {
        // Storage failure: start logged out rather than crash.
      } finally {
        if (mounted.current) setIsReady(true);
      }
    })();
  }, []);

  // ── Logout ─────────────────────────────────────────────────────────
  const logout = useCallback(async () => {
    // SR-L35: the live stream and its token go first.
    stopLive();
    // Revoke the refresh token server-side (POST /auth/logout {refresh_token}
    // → 204). The token is read synchronously, so local cleanup need not wait.
    api.logout().catch(() => {});
    // L3-02: a refresh in flight must not store tokens or report an expiry from here on.
    bumpSessionEpoch();
    authEpoch.current += 1;
    // SR-C35a: explicit sign-out wipes every offline checklist scope (engines stop first).
    await offline(() => offlineStore().onLogout(), 0);
    await clearSession();
    await AsyncStorage.removeItem(USER_KEY);
    setSessionNotice(null);
    resetState();
  }, [resetState]);

  // Refresh failed in the API layer → drop the session locally.
  useEffect(() => {
    setOnSessionExpired(() => {
      stopLive(); // SR-L35
      const mine = ++authEpoch.current;
      // SR-C36 (token client): every forced logout wipes the offline checklist data. CM-02: the store closes at
      // once and the wipe is queued; a sign-in waits for it, so it never touches the next session. The dead
      // tokens go now, not after the wipe, so a late step cannot delete the tokens of a new sign-in.
      void offline(() => offlineStore().onSessionEnded(), 0);
      clearSession()
        .then(() => (authEpoch.current === mine ? AsyncStorage.removeItem(USER_KEY) : undefined))
        .catch(() => {});
      if (!mounted.current) return;
      setSessionNotice(SESSION_NOTICE_EXPIRED);
      resetState();
    });
    return () => setOnSessionExpired(null);
  }, [resetState]);

  // K4: 403 "no access to this instance" / 400 "missing X-Instance-Id".
  // Refresh the token (membership claims), reload /auth/me and
  // /auth/my-instances, then pick again. Concurrent errors share one run.
  useEffect(() => {
    setOnInstanceInvalid(() => {
      if (instanceRecovery.current) return;
      instanceRecovery.current = (async () => {
        await setInstanceId(null);
        if (mounted.current) {
          setInstanceNotice(INSTANCE_NOTICE_LOST);
          setNeedsInstanceSelection(true);
        }
        await refreshSession().catch(() => false);
        let instances: string[] | undefined;
        try {
          const me = await api.me();
          if (me?.user) {
            const fresh = toUser(me.user, {}, null);
            instances = fresh.instances;
            await persistUser(fresh);
            if (mounted.current) setUser(fresh);
          }
        } catch {
          // Keep the cached profile; the picker loads the list itself.
        }
        try {
          const list = await api.getMyInstances();
          instances = (list ?? []).map((i) => i.id);
        } catch {
          // The picker retries.
        }
        if (instances?.length === 1) {
          await applyInstanceDecision({ kind: 'use', instanceId: instances[0] });
        }
      })().finally(() => {
        instanceRecovery.current = null;
      });
    });
    return () => setOnInstanceInvalid(null);
  }, [applyInstanceDecision]);

  // ── Login ──────────────────────────────────────────────────────────
  const login = useCallback(
    async (response: LoginResponse) => {
      const newToken = response.token;
      // Mobile receives the token in the body (X-Client-Type: mobile), so the
      // claims can seed the profile before /auth/me completes.
      const claims = (decodeJwtClaims(newToken) ?? {}) as Partial<User>;
      const draft = toUser(response.user, claims, null);
      const decision = decideInstance(draft.instances, [
        response.user?.instanceId,
        response.instanceId,
        claims.instanceId,
        getSession().instanceId,
      ]);
      const mergedUser: User = {
        ...draft,
        instanceId: decision.kind === 'use' ? decision.instanceId : null,
      };

      stopLive(); // SR-L35: nothing of a previous account stays connected
      const mine = ++authEpoch.current;
      await startSession(newToken, response.refresh_token ?? null);
      // SR-C35b: the previous user's offline data goes before the new user sees anything.
      const tokenUser = sessionUserId() ?? mergedUser.id;
      if (tokenUser) {
        try {
          await offlineStore().onSignedIn(tokenUser, sessionTtlMs());
        } catch {
          // CM-03 fail closed: the new session must not open next to the previous user's data.
          if (authEpoch.current === mine) {
            api.logout().catch(() => {});
            await clearSession();
          }
          throw new SignInBlockedError();
        }
      }
      if (authEpoch.current !== mine) return; // signed out (or in again) meanwhile
      await persistUser(mergedUser);
      await setInstanceId(mergedUser.instanceId);
      setNeedsInstanceSelection(false);
      setSessionNotice(null);
      setInstanceNotice(null);

      setToken(newToken);
      setUser(mergedUser);
      hasHydrated.current = false; // allow hydration to re-run

      if (decision.kind !== 'use') {
        await applyInstanceDecision(decision);
      }
    },
    [applyInstanceDecision],
  );

  // ── Select / switch instance ───────────────────────────────────────
  const selectInstance = useCallback(async (instanceId: string) => {
    await setInstanceId(instanceId);
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, instanceId };
      persistUser(next).catch(() => {});
      return next;
    });
    setInstanceNotice(null);
    setNeedsInstanceSelection(false);
  }, []);

  const switchInstance = useCallback(() => {
    setInstanceNotice(null);
    setNeedsInstanceSelection(true);
  }, []);

  // ── Profile from /auth/me (cold start, live E9–E11) ─────────────────
  const refreshProfile = useCallback(async () => {
    const mine = authEpoch.current;
    const data = await api.me();
    if (!data?.user || !mounted.current || authEpoch.current !== mine) return;
    const fresh = toUser(data.user, {}, getSession().instanceId);
    const decision = decideInstance(fresh.instances, [
      getSession().instanceId,
      data.user.instanceId,
    ]);
    const updated: User = {
      ...fresh,
      instanceId: decision.kind === 'use' ? decision.instanceId : null,
    };
    await persistUser(updated);
    if (!mounted.current || authEpoch.current !== mine) return;
    setUser(updated);
    await applyInstanceDecision(decision);
  }, [applyInstanceDecision]);

  useEffect(() => {
    if (!token || hasHydrated.current || !isReady) return;
    hasHydrated.current = true;

    refreshProfile().catch(() => {
      // 401 is handled by the API layer (refresh → session expired).
      // Network errors keep the cached session so the app works offline.
    });
  }, [token, isReady, refreshProfile]);

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      login,
      logout,
      selectInstance,
      refreshProfile,
      switchInstance,
      needsInstanceSelection,
      isAuthenticated: !!token,
      isReady,
      sessionNotice,
      instanceNotice,
      hasPermission: (permission: string) => hasPermission(user, permission),
      hasAnyPermission: (permissions: string[]) =>
        hasAnyPermission(user, permissions),
    }),
    [
      token,
      user,
      login,
      logout,
      selectInstance,
      refreshProfile,
      switchInstance,
      needsInstanceSelection,
      isReady,
      sessionNotice,
      instanceNotice,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
