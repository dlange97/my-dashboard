import { useCallback, useEffect, useRef, useState } from "react";
import { offlineData } from "./offlineData";

/** F3: enableTrustedDevice refused because this tab is stale (signed out or wiped elsewhere). */
export class StaleTabError extends Error {
  constructor() {
    super("This tab is no longer signed in");
    this.name = "StaleTabError";
  }
}

const storageManager = () => (typeof navigator !== "undefined" ? navigator.storage : undefined);
const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

/**
 * S05 / U3: state of "this is my device" for the signed-in user. The ONLY path that turns durable offline
 * storage on (enableTrustedDevice writes the consent record) or off (disableTrustedDevice = crypto-shredding).
 * @param {string | null | undefined} userId verified user of this tab (AuthContext)
 * @param {ReturnType<typeof offlineData>} [offline]
 * @param {{ storage?: StorageManager }} [deps] navigator.storage (tests)
 */
export function useTrustedDevice(userId, offline = offlineData(), { storage = storageManager() } = {}) {
  const supported = Boolean(offline.durableSupported);
  const read = useCallback(
    () => ({
      enabled: Boolean(userId) && offline.isTrustedDevice(userId),
      pendingVerification: Boolean(userId) && Boolean(offline.trustedFlagPending?.(userId)),
    }),
    [offline, userId],
  );
  const [state, setState] = useState(read);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [lastReport, setLastReport] = useState(null);
  const [otherTabOff, setOtherTabOff] = useState(false);
  const [persistDenied, setPersistDenied] = useState(false);
  const [online, setOnline] = useState(isOnline);
  const enabledRef = useRef(state.enabled);
  enabledRef.current = state.enabled;
  const busyRef = useRef(false);

  // Another tab (or a wipe) may change it: re-read on storage events and focus (U3 2.3).
  useEffect(() => {
    const refresh = () => {
      const next = read();
      if (enabledRef.current && !next.enabled && !busyRef.current) setOtherTabOff(true);
      if (next.enabled) setOtherTabOff(false);
      setState(next);
    };
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [read]);

  // U3 F7: the browser may evict non-persistent storage; tell the user while it is on.
  useEffect(() => {
    if (!state.enabled || typeof storage?.persisted !== "function") {
      if (!state.enabled) setPersistDenied(false);
      return undefined;
    }
    let cancelled = false;
    storage
      .persisted()
      .then((persisted) => !cancelled && setPersistDenied(persisted === false))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [state.enabled, storage]);

  const run = useCallback(async (fn) => {
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  /** Throws on failure (the dialog shows the error and stays open). */
  const enable = useCallback(() => {
    // persist() inside the user's click (Firefox asks in context); the result counts only when enabling worked.
    const persisting = typeof storage?.persist === "function" ? storage.persist().catch(() => null) : Promise.resolve(null);
    return run(async () => {
      try {
        const ok = await offline.enableTrustedDevice(userId);
        if (!ok) throw new StaleTabError();
      } catch (caught) {
        setError(caught);
        throw caught;
      }
      setState(read());
      setOtherTabOff(false);
      setLastReport({ kind: "enabled" });
      const persisted = await persisting;
      setPersistDenied(persisted === false);
      return true;
    });
  }, [offline, read, run, storage, userId]);

  const disable = useCallback(
    () =>
      run(async () => {
        try {
          const report = await offline.disableTrustedDevice(userId);
          setState(read());
          setOtherTabOff(false);
          setLastReport({ kind: "disabled", lostChanges: report?.lostChanges ?? 0 });
          return report;
        } catch (caught) {
          setError(caught);
          throw caught;
        }
      }),
    [offline, read, run, userId],
  );

  /** O-6: "Send and turn off": sends the queue with progress, turns off only when nothing is left. */
  const flushAndDisable = useCallback(
    async (onProgress) => {
      const result = await offline.flushPending(onProgress);
      if (result.failed > 0) return { ...result, disabled: false };
      await disable();
      return { ...result, disabled: true };
    },
    [disable, offline],
  );

  /** What an opt-out would lose right now (decides whether a dialog is needed, U3 D-5). */
  const countPending = useCallback(async () => {
    try {
      return await offline.pendingChanges(userId);
    } catch {
      return 0;
    }
  }, [offline, userId]);

  return {
    supported,
    enabled: state.enabled,
    pendingVerification: !state.enabled && state.pendingVerification,
    otherTabOff,
    persistDenied: state.enabled && persistDenied,
    online,
    canFlush: online && Boolean(offline.canFlush?.()),
    busy,
    error,
    lastReport,
    enable,
    disable,
    flushAndDisable,
    countPending,
    clearError: () => setError(null),
  };
}
