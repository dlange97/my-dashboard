import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import api from '../api/api';
import { reuseUnchanged } from '../live/reuse';
import { subscribeLive } from '../live/liveBus';
import { LIVE } from '../live/invalidate';
import { isLiveConnected, onLiveInbox } from '../live/liveStore';
import { useAuth } from './AuthContext';
import { useSessionScope } from './sessionScope';
import type { InboxNotification } from '../types';

export const INBOX_POLL_INTERVAL_MS = 25000;
/** L2W-03: live-driven reloads at most this often (plus one trailing). */
export const INBOX_LIVE_MIN_INTERVAL_MS = 5000;

interface InboxContextValue {
  items: InboxNotification[];
  topItems: InboxNotification[];
  unreadCount: number;
  loading: boolean;
  error: string;
  markRead: (item: InboxNotification) => Promise<void>;
  clearAll: () => Promise<void>;
  loadInbox: () => Promise<void>;
}

const InboxContext = createContext<InboxContextValue | null>(null);

export function InboxProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  // L0M-01: the provider lives above the navigator and survives sign-out, sign-in and instance changes. Every
  // answer is tagged with the session scope it was asked for; an answer for an older scope is dropped.
  const scope = useSessionScope();
  const scopeRef = useRef(scope);
  const generation = useRef(0);
  if (scopeRef.current !== scope) {
    scopeRef.current = scope;
    generation.current += 1; // at once (during render), before any late answer can be applied
  }
  const [items, setItems] = useState<InboxNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Set after a 401 so polling stops until the session changes.
  const unauthorizedRef = useRef(false);

  const loadInbox = useCallback(async () => {
    if (!isAuthenticated || unauthorizedRef.current) return;
    const mine = generation.current;
    const current = () => mine === generation.current;
    try {
      const data = await api.getInboxNotifications();
      if (!current()) return; // asked by another session or instance
      const next = Array.isArray(data?.items) ? data.items : [];
      // L0: a poll that brings the same notifications keeps the same objects (no list re-render)
      setItems((prev) => reuseUnchanged(prev, next));
      setUnreadCount(data?.unreadCount ?? 0);
      setError('');
    } catch (err: unknown) {
      if (!current()) return;
      if ((err as { status?: number })?.status === 401) {
        unauthorizedRef.current = true;
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to load inbox.';
      setError(message);
    } finally {
      if (current()) setLoading(false);
    }
  }, [isAuthenticated]);

  // Poll only while signed in and the app is in the foreground; stop after 401.
  useEffect(() => {
    unauthorizedRef.current = false;
    // a new session or instance starts empty (sign-out, another user, another instance)
    setItems([]);
    setUnreadCount(0);
    setError('');
    setLoading(isAuthenticated);
    if (!isAuthenticated) return undefined;

    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const tick = () => {
      if (unauthorizedRef.current) {
        stop();
        return;
      }
      loadInbox();
    };
    // The live stream delivers changes (E8); the 25 s poll only works without it.
    const poll = () => {
      if (!isLiveConnected()) tick();
    };
    const start = () => {
      if (timer || unauthorizedRef.current) return;
      tick();
      timer = setInterval(poll, INBOX_POLL_INTERVAL_MS);
    };
    const onAppStateChange = (state: AppStateStatus) => {
      if (state === 'active') start();
      else stop();
    };

    if (AppState.currentState === 'active' || AppState.currentState == null) start();
    const subscription = AppState.addEventListener('change', onAppStateChange);
    return () => {
      stop();
      subscription.remove();
    };
  }, [isAuthenticated, loadInbox, scope]);

  // live bus (L0) and push (E8): a change of notifications refetches silently, throttled
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reload = () => {
      if (timer) return;
      const wait = last + INBOX_LIVE_MIN_INTERVAL_MS - Date.now();
      if (wait > 0) {
        timer = setTimeout(() => {
          timer = null;
          reload();
        }, wait);
        return;
      }
      last = Date.now();
      void loadInbox();
    };
    const offBus = subscribeLive([LIVE.inbox], reload);
    const offCount = onLiveInbox(setUnreadCount);
    return () => {
      if (timer) clearTimeout(timer);
      offBus();
      offCount();
    };
  }, [isAuthenticated, loadInbox, scope]);

  const markRead = useCallback(async (item: InboxNotification) => {
    if (item?.readAt) return;
    const mine = generation.current;
    try {
      const updated = await api.markInboxRead(item.id);
      if (mine !== generation.current) return;
      setItems((prev) =>
        prev.map((it) => (it.id === updated.id ? { ...it, ...updated } : it)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      // silent fail
    }
  }, []);

  const clearAll = useCallback(async () => {
    const mine = generation.current;
    try {
      await api.clearInboxNotifications();
      if (mine !== generation.current) return;
      setItems([]);
      setUnreadCount(0);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to clear inbox.';
      setError(message);
    }
  }, []);

  const topItems = useMemo(() => items.slice(0, 12), [items]);

  const value = useMemo(
    () => ({
      items,
      topItems,
      unreadCount,
      loading,
      error,
      markRead,
      clearAll,
      loadInbox,
    }),
    [items, topItems, unreadCount, loading, error, markRead, clearAll, loadInbox],
  );

  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}

export function useInbox(): InboxContextValue {
  const ctx = useContext(InboxContext);
  if (!ctx) throw new Error('useInbox must be used within InboxProvider');
  return ctx;
}
