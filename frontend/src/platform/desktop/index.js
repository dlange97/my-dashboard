// Desktop (Tauri 2) adapters, installed by src/platform/index.js before the first render (D1).
import api, { installSessionTransport, onConnectivityChange, refreshSession } from "../../api/api.js";
import { invoke } from "./ipc.js";
import { createDesktopTransport } from "./session.js";
import { installExternalLinks } from "./links.js";

let installed = false;

/** I-4: how often a refresh is tried while the app is offline with a stored session. */
export const OFFLINE_REFRESH_MS = 60_000;

export async function installDesktop({ ipc = invoke, doc = document, win = window } = {}) {
  if (installed) return;
  installed = true;
  // The API origin is compiled into the Rust binary; the page cannot choose another one.
  const info = await ipc("app_info");
  if (typeof info?.apiOrigin !== "string" || !/^https?:\/\/[^/]+$/.test(info.apiOrigin)) {
    throw new Error("Desktop: invalid app info.");
  }
  installSessionTransport(createDesktopTransport({ invoke: ipc, apiBase: info.apiOrigin }));
  installExternalLinks({ invoke: ipc, document: doc, window: win });
  installReconnect({ ipc, win });

  // Warm start: a stored session is refreshed before the first /auth/me (saves a 401 round trip). Any outcome
  // is fine here; a rejected session surfaces through the normal 401 path of the first request.
  try {
    const session = await ipc("auth_session");
    if (session?.stored) await refreshSession();
  } catch {
    // credential store busy: the first request decides
  }
}

/**
 * I-4: while offline with a stored session, the app asks Rust for a refresh when the network comes back
 * (`online` event) and every OFFLINE_REFRESH_MS, so a session revoked on the server ends by itself (forced
 * logout and wipe) instead of waiting for the next user action. A rejected refresh is followed by one request
 * (/auth/me): its 401 runs the normal session-expired path (AuthContext -> offlineData.onSessionEnded).
 * Returns uninstall().
 */
export function installReconnect({
  ipc = invoke,
  win = window,
  refresh = refreshSession,
  probe = () => api.me(),
  connectivity = onConnectivityChange,
  intervalMs = OFFLINE_REFRESH_MS,
  timers = { setInterval: (fn, ms) => win.setInterval(fn, ms), clearInterval: (id) => win.clearInterval(id) },
} = {}) {
  let timer = null;
  let running = false;

  const attempt = async () => {
    if (running) return;
    running = true;
    try {
      const session = await ipc("auth_session");
      if (!session?.stored) return;
      const result = await refresh();
      if (result?.outcome === "expired") await probe();
    } catch {
      // still offline, or the probe's 401 ended the session: nothing else to do here
    } finally {
      running = false;
    }
  };

  const stopTimer = () => {
    if (timer !== null) timers.clearInterval(timer);
    timer = null;
  };

  const unsubscribe = connectivity((online) => {
    if (online) {
      stopTimer();
      return;
    }
    if (timer === null) timer = timers.setInterval(() => void attempt(), intervalMs);
  });
  const onOnline = () => void attempt();
  win.addEventListener?.("online", onOnline);

  return () => {
    stopTimer();
    unsubscribe?.();
    win.removeEventListener?.("online", onOnline);
  };
}

/**
 * N-1 / I-5: a refresh token is stored in Rust AND it belongs to `userId` (the user id Rust keeps with it).
 * A token from before D2 (no user id yet) does not count. Errors count as "no".
 */
export async function storedSession({ ipc = invoke, userId } = {}) {
  try {
    const session = await ipc("auth_session");
    return session?.stored === true && typeof userId === "string" && userId !== "" && session.userId === userId;
  } catch {
    return false;
  }
}
