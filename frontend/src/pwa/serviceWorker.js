// Service worker lifecycle on the page side (SR-C32, UX 2.8).
// - registers only the literal /sw.js with scope "/" and updateViaCache "none" (the browser always revalidates
//   sw.js against the network, nginx also sends no-cache);
// - never activates a new version by itself: "waiting" is reported, the user clicks "Refresh", the page runs
//   the before-update hooks (drafts, sync queue), then messages SKIP_WAITING and reloads on controllerchange;
// - kill switch build (APP_PWA_KILL_SWITCH=1): unregisters every registration and deletes this origin's caches;
// - the SW never sees credentials: it has no fetch handler for API paths (pwa.config.js, no runtimeCaching).

export const SW_URL = "/sw.js";
export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * @param {{ container?: ServiceWorkerContainer, cacheStorage?: CacheStorage, location?: Location,
 *   document?: Document, enabled: boolean, killSwitch?: boolean, setInterval?: typeof setInterval }} deps
 */
export function createServiceWorkerController({
  container,
  cacheStorage,
  location,
  document: doc,
  enabled,
  killSwitch = false,
  setInterval: every = (fn, ms) => setInterval(fn, ms),
}) {
  let registration = null;
  let updateAvailable = false;
  let reloadRequested = false;
  const listeners = new Set();
  const beforeUpdate = new Set();

  const notify = () => {
    listeners.forEach((listener) => {
      try {
        listener({ updateAvailable });
      } catch {
        // ignore faulty listeners
      }
    });
  };

  const markWaiting = () => {
    if (!registration?.waiting || !container?.controller) return; // first install: nothing to replace
    if (!updateAvailable) {
      updateAvailable = true;
      notify();
    }
  };

  const track = (reg) => {
    registration = reg;
    markWaiting();
    reg.addEventListener?.("updatefound", () => {
      const worker = reg.installing;
      worker?.addEventListener?.("statechange", () => {
        if (worker.state === "installed") markWaiting();
      });
    });
  };

  async function killAll() {
    const regs = (await container?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((reg) => reg.unregister().catch(() => false)));
    const keys = (await cacheStorage?.keys?.()) ?? [];
    await Promise.all(keys.map((key) => cacheStorage.delete(key).catch(() => false)));
  }

  return {
    get updateAvailable() {
      return updateAvailable;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** Work that must finish before the page reloads into the new version (flush drafts, send the queue). */
    addBeforeUpdate(hook) {
      beforeUpdate.add(hook);
      return () => beforeUpdate.delete(hook);
    },

    async register() {
      if (!container) return null;
      if (killSwitch) {
        await killAll();
        return null;
      }
      if (!enabled) return null;
      try {
        const reg = await container.register(SW_URL, { scope: "/", updateViaCache: "none" });
        track(reg);
      } catch {
        return null; // private mode, blocked by policy: the app works without a SW
      }
      container.addEventListener?.("controllerchange", () => {
        // Only a reload the user asked for. A controller change caused elsewhere (another tab clicked
        // "Refresh") must not reload this tab in the middle of an edit.
        if (reloadRequested) location?.reload();
      });
      doc?.addEventListener?.("visibilitychange", () => {
        if (doc.visibilityState === "visible") registration?.update?.().catch(() => {});
      });
      every(() => registration?.update?.().catch(() => {}), UPDATE_CHECK_INTERVAL_MS);
      return registration;
    },

    /** Asks the browser to look for a new sw.js now (e.g. after X-Min-Client-Version). */
    async checkForUpdate() {
      try {
        await registration?.update?.();
      } catch {
        // offline: the next visibility change retries
      }
      markWaiting();
    },

    /** Runs the before-update hooks, then activates the waiting worker and reloads. */
    async applyUpdate() {
      for (const hook of beforeUpdate) {
        try {
          await hook();
        } catch {
          // a failing hook must not block the update (the queue is durable or the user was warned)
        }
      }
      reloadRequested = true;
      const waiting = registration?.waiting;
      if (waiting && container?.controller) waiting.postMessage({ type: "SKIP_WAITING" });
      else location?.reload();
    },

    killAll,
  };
}

let singleton = null;

/** The app-wide controller (main.jsx registers it in production builds only). */
export function serviceWorkerController() {
  if (!singleton) {
    const hasWindow = typeof window !== "undefined";
    singleton = createServiceWorkerController({
      container: hasWindow ? navigator.serviceWorker : undefined,
      cacheStorage: hasWindow ? window.caches : undefined,
      location: hasWindow ? window.location : undefined,
      document: hasWindow ? document : undefined,
      enabled: import.meta.env.PROD && import.meta.env.VITE_PLATFORM !== "desktop",
      killSwitch: import.meta.env.VITE_PWA_KILL_SWITCH === "1",
    });
  }
  return singleton;
}
