// D2: local offline data of a token client (desktop app). Same interface as createOfflineData (offlineData.js),
// different rules:
// - the store is the encrypted store in Rust (StoragePort over IPC, platform/desktop/storage.js), always durable:
//   no "this is my device" opt-in, no IndexedDB, no memory copy (SR-C46);
// - a token client wipes on every definitive end of the session (P5/D8: sessionEndAction with
//   persistentAllowed = false, clientType "token"): forced logout, explicit logout, 403 of the instance;
// - every wipe stops the attached sync engines first (S01), then deletes; Rust deletes the keys first
//   (crypto-shredding) and refuses writes of a closed session or instance (ScopeClosedError);
// - Rust also wipes on its own (auth_logout, rejected refresh, another user signing in), so a page that never
//   gets here (crash, script) does not keep anything either. The calls here are idempotent.
// - one window (single instance, D1-01): no cross-tab marker, epoch or BroadcastChannel.
import { ScopeClosedError, enforceRetention, pendingCount, sessionEndAction, wipeOtherUsers, MAX_OFFLINE_MS } from "@mydashboard/sync-core";

export const TOKEN_SESSION_TTL_KEY = "dashboard_session_ttl_ms";

const EMPTY = Object.freeze({ wiped: [], lostChanges: 0, blocked: [] });

const merge = (reports) =>
  reports.reduce(
    (acc, r) => ({
      wiped: [...acc.wiped, ...(r?.wiped ?? [])],
      lostChanges: acc.lostChanges + (r?.lostChanges ?? 0),
      blocked: [...acc.blocked, ...(r?.blocked ?? [])],
    }),
    { wiped: [], lostChanges: 0, blocked: [] },
  );

/**
 * @param {{ storage: import("@mydashboard/sync-core").StoragePort & { wipeAll(): Promise<void>, forbidScope(scope): Promise<void> },
 *   localStorage?: Storage, now?: () => number }} deps
 */
export function createTokenOfflineData({ storage, localStorage: ls, now = () => Date.now() }) {
  if (!storage || typeof storage.wipeAll !== "function") throw new Error("A token client needs its native store.");
  const syncControllers = new Set();

  const read = (key) => {
    try {
      return ls?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key, value) => {
    try {
      if (value === null) ls?.removeItem(key);
      else ls?.setItem(key, value);
    } catch {
      // storage unavailable: retention falls back to 30 days
    }
  };

  const sessionTtlMs = () => {
    const value = Number(read(TOKEN_SESSION_TTL_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  };

  function setSessionTtl(ms) {
    write(TOKEN_SESSION_TTL_KEY, Number.isFinite(ms) && ms > 0 ? String(Math.min(ms, MAX_OFFLINE_MS)) : null);
  }

  async function stopEngines(scope = null) {
    for (const controller of [...syncControllers]) {
      try {
        await (scope ? controller.stopScope?.(scope) : controller.stopAll?.());
      } catch {
        // a broken controller must not keep data on the device
      }
    }
  }

  /** Counts what goes (for the "N changes lost" notice), then everything of everybody, keys first. */
  async function wipeEverythingNow() {
    let lostChanges = 0;
    try {
      for (const scope of await storage.listScopes()) lostChanges += (await storage.loadOperations(scope)).length;
    } catch {
      // counting is best effort; the wipe is not
    }
    try {
      await storage.wipeAll();
    } catch (error) {
      // Closed = no store reachable (no IPC): nothing is open here, and Rust wipes on its own (logout, rejected
      // refresh). Any other failure is reported.
      if (!(error instanceof ScopeClosedError)) throw error;
    }
    write(TOKEN_SESSION_TTL_KEY, null);
    return { wiped: [], lostChanges, blocked: [] };
  }

  return {
    /**
     * `durableSupported` means "the SR-C33 opt-in exists" (useTrustedDevice, PwaNotifications): not on the desktop,
     * whose store is always durable (isTrustedDevice = true, nothing is "memory only").
     */
    durableSupported: false,
    isTrustedDevice: () => true,
    trustedFlagPending: () => false,
    enableTrustedDevice: async () => false,
    disableTrustedDevice: async () => merge([]),

    /** The Rust store serves only the session user (checked there); the argument is not trusted. */
    storageFor() {
      return storage;
    },

    attachSync(controller) {
      syncControllers.add(controller);
      return () => syncControllers.delete(controller);
    },

    async pendingChanges(userId) {
      if (!userId) return 0;
      try {
        return await pendingCount(storage, userId);
      } catch {
        return 0;
      }
    },

    /** Nothing lives only in memory: closing the window loses nothing. */
    pendingInMemory: () => 0,

    canFlush() {
      return [...syncControllers].some((controller) => typeof controller.flush === "function");
    },

    async flushPending(onProgress) {
      const controller = [...syncControllers].find((c) => typeof c.flush === "function");
      if (!controller) return { sent: 0, total: 0, failed: 0 };
      return controller.flush(onProgress);
    },

    setSessionTtl,

    /** SR-C38: the session TTL from the last login / refresh (`refreshExpiresAt`, ISO 8601). */
    noteSession({ refreshExpiresAt: iso } = {}) {
      const at = typeof iso === "string" ? Date.parse(iso) : NaN;
      setSessionTtl(Number.isFinite(at) ? at - now() : NaN);
    },

    /** Rust finishes interrupted wipes itself (a file without its key is dropped when found). */
    completePendingWipe: async () => merge([]),

    /** Before the first render: data of other users (Rust has removed it already) and retention (SR-C38). */
    async onSignedIn(userId) {
      if (!userId) return merge([]);
      const reports = [await wipeOtherUsers(storage, userId)];
      reports.push(await enforceRetention(storage, now(), sessionTtlMs()));
      return merge(reports);
    },

    /** Forced logout. Only a transient problem keeps the data; every refresh code wipes (token client). */
    async onSessionEnded(userId, code) {
      const action = sessionEndAction(code, { persistentAllowed: false, clientType: "token", now: now() });
      if (action === "none") return { action, ...EMPTY };
      await stopEngines();
      return { action: "wipe_all", ...(await wipeEverythingNow()) };
    },

    /** Explicit sign-out (SR-C35a): everything, keys first. */
    async onLogout() {
      await stopEngines();
      return wipeEverythingNow();
    },

    /** Another window signed out: there is no other window on the desktop; stop the engines anyway. */
    async dropMemory() {
      await stopEngines();
      return merge([]);
    },

    /** 403 instance_access_denied (C35c): that instance goes now and stays closed in Rust; others stay. */
    async onInstanceForbidden(userId, instanceId) {
      if (!userId || !instanceId) return merge([]);
      const scope = { userId, instanceId };
      await stopEngines(scope);
      let lostChanges = 0;
      try {
        lostChanges = (await storage.loadOperations(scope)).length;
      } catch {
        // counting is best effort
      }
      await storage.forbidScope(scope); // wipe + close in ONE step: no late write can bring it back
      return { wiped: [scope], lostChanges, blocked: [] };
    },

    /** No cross-tab signals on the desktop (one window). */
    async handleStorageEvent() {},
  };
}
