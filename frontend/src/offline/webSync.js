// Browser ports and the factory that ties sync-core to the web app (used by the checklist screens, F7b).
import { SyncRegistry } from "@mydashboard/sync-core";
import { onConnectivityChange } from "../api/api";
import { serviceWorkerController } from "../pwa/serviceWorker";
import { SESSION_USER_KEY, offlineData } from "./offlineData";
import { createWebTransport } from "./syncTransport";

/** One tab sends a scope's queue at a time (Web Locks, like the refresh single flight of F2). */
export function webLock(locks = typeof navigator !== "undefined" ? navigator.locks : undefined) {
  return {
    // ifAvailable (H4-01, "Undo"): a lock held by another tab gives fn(false) at once, never a wait.
    withLock: (name, fn, options) => {
      if (!locks?.request) return fn(true);
      if (options?.ifAvailable) return locks.request(name, { ifAvailable: true }, (lock) => fn(lock !== null));
      return locks.request(name, () => fn(true));
    },
  };
}

/** C41: navigator.onLine and API connectivity are hints only (they may shorten a backoff, nothing else). */
export function webConnectivity(win = typeof window !== "undefined" ? window : undefined) {
  return {
    subscribe(listener) {
      const offApi = onConnectivityChange(listener);
      const on = () => listener(true);
      const off = () => listener(false);
      win?.addEventListener("online", on);
      win?.addEventListener("offline", off);
      return () => {
        offApi();
        win?.removeEventListener("online", on);
        win?.removeEventListener("offline", off);
      };
    },
  };
}

/** Written by AuthContext on sign-in and removed SYNCHRONOUSLY on every sign-out (also by other tabs). */
export const WEB_USER_KEY = SESSION_USER_KEY;

/**
 * N1: SessionPort of the web. The verified user of this tab counts only while the shared session marker is
 * still there: when another tab signs out (clearLocalSession) the engines of this tab see null at their next
 * check, before the BroadcastChannel message arrives.
 */
export function webSession(currentUserId, storage = typeof localStorage !== "undefined" ? localStorage : undefined) {
  return {
    currentUserId() {
      try {
        if (!storage || storage.getItem(WEB_USER_KEY) === null) return null;
      } catch {
        return null;
      }
      return currentUserId() ?? null;
    },
  };
}

const PORT_METHODS = [
  "loadOperations",
  "putOperations",
  "deleteOperations",
  "getMeta",
  "setMeta",
  "deleteMeta",
  "putRecords",
  "deleteRecords",
  "listRecords",
  "clearRecords",
  "wipeScope",
  "listScopes",
];

/**
 * O-2: StoragePort that asks `resolve()` for the current store on every call. Turning "this is my device" on
 * moves the queue from memory into the encrypted store and stops the engines (enableTrustedDevice); the engines
 * created afterwards by the same registry then read and write the durable store, without a new registry.
 */
export function dynamicStorage(resolve) {
  return Object.freeze(Object.fromEntries(PORT_METHODS.map((name) => [name, (...args) => resolve()[name](...args)])));
}

/**
 * Sync registry for the signed-in user.
 * @param {{ userId: string, currentUserId: () => string | null, hooks?: object }} options
 *   `currentUserId` must come from the verified profile (AuthContext user from /auth/me), not localStorage.
 */
export function createChecklistSync({ userId, currentUserId, hooks = {}, transport = createWebTransport() }) {
  // The UI reads the local copy through the same port the engines write (memory, or encrypted after opt-in).
  const storage = dynamicStorage(() => offlineData().storageFor(userId));
  const registry = new SyncRegistry({
    storage,
    transport,
    session: webSession(currentUserId),
    lock: webLock(),
    connectivity: webConnectivity(),
    hooks: {
      ...hooks,
      async onInstanceForbidden(scope) {
        // S01: stop the engine first (onInstanceForbidden stops it too, via attachSync), then wipe.
        await registry.drop(scope);
        await offlineData().onInstanceForbidden(scope.userId, scope.instanceId);
        await hooks.onInstanceForbidden?.(scope);
      },
    },
  });
  // S01: every wipe (logout, forced logout, 403, opt-out) stops these engines before deleting anything.
  const detach = offlineData().attachSync({
    stopAll: () => registry.dropAll(),
    stopScope: (scope) => registry.drop(scope),
    // O-6: "Send and turn off" (U3) and the sign-out dialog (U2 2.5) send the queue with progress.
    flush: (onProgress) => registry.flush(onProgress),
  });
  // UX 2.8: before reloading into a new version, try to send the queue (it is durable anyway when trusted).
  const offUpdate = serviceWorkerController().addBeforeUpdate(() => registry.syncAll(null));
  return {
    registry,
    storage,
    dispose: async () => {
      offUpdate();
      detach();
      await registry.dropAll();
    },
  };
}
