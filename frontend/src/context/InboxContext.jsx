import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import api from "../api/api";
import { useAuth } from "./AuthContext";
import { onLive, useLiveConnected } from "../live/liveStore";

const InboxContext = createContext(null);

export const INBOX_POLL_INTERVAL_MS = 25000;
/** E8 bursts (clear all, many new notifications) end in one reload (AC-15). */
export const INBOX_LIVE_COALESCE_MS = 500;
/** L2W-03 (SR-L45): at most one live-driven reload per 5 s; later E8 are collected into one trailing reload. */
export const INBOX_LIVE_MIN_INTERVAL_MS = 5_000;
export const INBOX_FOCUS_MIN_MS = 30_000;

function isDocumentHidden() {
  return typeof document !== "undefined" && document.hidden === true;
}

export function InboxProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);
  // Set after a 401 so polling stops until the session changes.
  const unauthorizedRef = useRef(false);
  // L2: with a live stream a reload on focus or on the stream taking over happens at most every 30 s (SR-L45).
  const lastLoadRef = useRef(0);

  const canFetch = isAuthenticated && !!user?.instanceId;

  const loadInbox = useCallback(async () => {
    // Don't fetch until user has an instanceId from AuthContext
    // This prevents requests without X-Instance-Id header on page refresh
    if (!canFetch || unauthorizedRef.current) return;
    lastLoadRef.current = Date.now();
    try {
      const data = await api.getInboxNotifications();
      setItems(Array.isArray(data?.items) ? data.items : []);
      setUnreadCount(data?.unreadCount ?? 0);
      setError("");
    } catch (err) {
      if (err?.status === 401) {
        unauthorizedRef.current = true;
        return;
      }
      setError(err.message || "Failed to load inbox.");
    } finally {
      setLoading(false);
    }
  }, [canFetch]);

  // L2: while a hub stream is up, E8 says when to reload; polling is only the fallback (AC-14, requirements 4).
  const liveConnected = useLiveConnected();
  useEffect(() => {
    if (!canFetch) return undefined;
    let timer = null;
    let missedWhileHidden = false;
    const reloadSoon = () => {
      if (timer !== null) return; // the pending reload also covers this change (trailing)
      const sinceLast = Date.now() - lastLoadRef.current;
      timer = setTimeout(() => {
        timer = null;
        if (isDocumentHidden()) {
          missedWhileHidden = true;
          return;
        }
        loadInbox();
      }, Math.max(INBOX_LIVE_COALESCE_MS, INBOX_LIVE_MIN_INTERVAL_MS - sinceLast));
    };
    const onVisible = () => {
      if (isDocumentHidden() || !missedWhileHidden) return;
      missedWhileHidden = false;
      reloadSoon();
    };
    document.addEventListener("visibilitychange", onVisible);
    const offInbox = onLive("inbox", ({ unreadCount: count } = {}) => {
      // the counter of the envelope (own topic only, SR-L15) shows at once; the list follows from the API
      if (Number.isSafeInteger(count) && count >= 0) setUnreadCount(count);
      reloadSoon();
    });
    const offCatchUp = onLive("catch-up", reloadSoon);
    return () => {
      offInbox();
      offCatchUp();
      document.removeEventListener("visibilitychange", onVisible);
      if (timer !== null) clearTimeout(timer);
    };
  }, [canFetch, loadInbox, user?.instanceId]);

  // Poll only while signed in, the tab is visible and no live stream is up; stop after a 401.
  useEffect(() => {
    unauthorizedRef.current = false;
    if (!canFetch) {
      setItems([]);
      setUnreadCount(0);
      return undefined;
    }

    let timer = null;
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
    const start = () => {
      if (timer || unauthorizedRef.current) return;
      tick();
      timer = setInterval(tick, INBOX_POLL_INTERVAL_MS);
    };
    const onVisibilityChange = () => {
      if (isDocumentHidden()) stop();
      else start();
    };

    if (liveConnected) {
      // one reload when the stream took over (what changed before it), then E8 drives it
      const tickIfOld = () => !isDocumentHidden() && Date.now() - lastLoadRef.current >= INBOX_FOCUS_MIN_MS && tick();
      tickIfOld();
      const onVisible = tickIfOld;
      document.addEventListener("visibilitychange", onVisible);
      return () => document.removeEventListener("visibilitychange", onVisible);
    }
    if (!isDocumentHidden()) start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
    // Re-run on instance switch: the inbox belongs to the active instance.
  }, [canFetch, loadInbox, user?.instanceId, liveConnected]);

  const markRead = useCallback(async (item) => {
    if (item?.isRead) return;
    try {
      const updated = await api.markInboxRead(item.id);
      setItems((prev) =>
        prev.map((it) => (it.id === updated.id ? { ...it, ...updated } : it)),
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      // silent fail
    }
  }, []);

  const clearAll = useCallback(async () => {
    try {
      await api.clearInboxNotifications();
      setItems([]);
      setUnreadCount(0);
    } catch (err) {
      setError(err.message || "Failed to clear inbox.");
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
      mobileOpen,
      setMobileOpen,
      markRead,
      clearAll,
      loadInbox,
    }),
    [
      items,
      topItems,
      unreadCount,
      loading,
      error,
      mobileOpen,
      markRead,
      clearAll,
      loadInbox,
    ],
  );

  return (
    <InboxContext.Provider value={value}>{children}</InboxContext.Provider>
  );
}

export function useInbox() {
  const ctx = useContext(InboxContext);
  if (!ctx) throw new Error("useInbox must be used within InboxProvider");
  return ctx;
}
