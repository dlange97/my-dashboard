// PWA install prompt (UX 2.7, U-15): a card shown once; "Not now" hides it for 30 days, the third
// "Not now" for good. The account menu entry stays available while the browser allows installing.

export const INSTALL_DISMISS_KEY = "dashboard_pwa_install";
export const INSTALL_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
export const INSTALL_MAX_DISMISSALS = 3;

function readDismissal(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(INSTALL_DISMISS_KEY) ?? "null");
    if (parsed && Number.isInteger(parsed.count) && Number.isFinite(parsed.until)) return parsed;
  } catch {
    // corrupt value: treated as never dismissed
  }
  return { count: 0, until: 0 };
}

/** iOS Safari has no beforeinstallprompt: the card shows the "Share → Add to Home Screen" hint instead. */
export function isIosSafari(nav) {
  const ua = nav?.userAgent ?? "";
  const ios = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1);
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

export function isStandalone(win) {
  return Boolean(win?.matchMedia?.("(display-mode: standalone)")?.matches || win?.navigator?.standalone === true);
}

/**
 * @param {{ window?: Window, storage?: Storage, now?: () => number, desktop?: boolean }} deps
 */
export function createInstallController({ window: win, storage, now = () => Date.now(), desktop = false }) {
  let deferred = null;
  let installed = false;
  const listeners = new Set();
  const installedListeners = new Set();
  const notify = () => listeners.forEach((listener) => listener());

  if (win && !desktop) {
    win.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault(); // no mini-infobar: the app decides when to ask (UX 2.7)
      deferred = event;
      notify();
    });
    win.addEventListener("appinstalled", () => {
      deferred = null;
      installed = true;
      notify();
      installedListeners.forEach((listener) => listener());
    });
  }

  const api = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onInstalled(listener) {
      installedListeners.add(listener);
      return () => installedListeners.delete(listener);
    },
    /** "native" (beforeinstallprompt), "ios" (manual hint) or null. */
    mode() {
      if (desktop || installed || isStandalone(win)) return null;
      if (deferred) return "native";
      return isIosSafari(win?.navigator) ? "ios" : null;
    },
    /** Account menu entry: only when the browser can install right now. */
    canInstall() {
      return api.mode() === "native";
    },
    /** The card: possible to install, and not snoozed or dismissed for good. */
    shouldShowCard() {
      if (!api.mode()) return false;
      const { count, until } = readDismissal(storage);
      return count < INSTALL_MAX_DISMISSALS && now() >= until;
    },
    dismiss() {
      const { count } = readDismissal(storage);
      try {
        storage?.setItem(INSTALL_DISMISS_KEY, JSON.stringify({ count: count + 1, until: now() + INSTALL_SNOOZE_MS }));
      } catch {
        // storage unavailable: the card comes back next time
      }
      notify();
    },
    async install() {
      const event = deferred;
      if (!event) return "unavailable";
      deferred = null;
      notify();
      try {
        await event.prompt();
        const choice = await event.userChoice;
        return choice?.outcome === "accepted" ? "accepted" : "dismissed";
      } catch {
        return "dismissed";
      }
    },
  };
  return api;
}

let singleton = null;

export function installController() {
  if (!singleton) {
    const hasWindow = typeof window !== "undefined";
    singleton = createInstallController({
      window: hasWindow ? window : undefined,
      storage: hasWindow ? window.localStorage : undefined,
      desktop: import.meta.env.VITE_PLATFORM === "desktop",
    });
  }
  return singleton;
}
