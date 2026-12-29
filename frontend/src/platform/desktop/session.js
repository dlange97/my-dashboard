// Desktop session transport for src/api/api.js (D0 2.1, SR-C44).
// - The access token lives ONLY in this module's memory (never localStorage / sessionStorage).
// - Login, refresh and logout are Tauri commands; Rust holds the refresh token in the OS credential store and
//   adds `X-Client-Type: desktop`. JS never sees the refresh token.
// - Errors from Rust are codes; they are mapped to ApiError statuses the existing screens already handle.
import { ApiError } from "../../api/api.js";

/** W10 codes the offline policy understands (sync-core sessionEndAction). */
const KNOWN_REFRESH_CODES = new Set([
  "refresh_invalid",
  "refresh_expired",
  "refresh_revoked",
  "refresh_reused",
  "account_inactive",
  "client_type_mismatch",
]);

/**
 * P5/D8: the desktop is a token client, so a missing refresh token always means a wipe. The web offline layer
 * (src/offline/offlineData.js) evaluates codes as client type "web", where `refresh_missing` may keep the
 * queue at the cookie expiry. Reporting it as "unknown" (null) gives the strictest action (wipe) without
 * touching that layer. Codes that are not W10 codes (e.g. `store_failed`) are unknown too.
 */
export function policyCode(code) {
  return typeof code === "string" && KNOWN_REFRESH_CODES.has(code) ? code : null;
}

const LOGIN_STATUS = Object.freeze({
  invalid_credentials: 401,
  invalid_input: 422,
  rate_limited: 429,
  network: 0,
  timeout: 0,
  server: 503,
  // D1-05: Rust refuses a login while a session is stored (no silent account switch).
  session_active: 409,
});

/** Maps a command error `{ code, retryAfter? }` to the ApiError the login screen expects. */
export function loginError(error) {
  const code = typeof error?.code === "string" ? error.code : "unknown";
  const status = Object.prototype.hasOwnProperty.call(LOGIN_STATUS, code) ? LOGIN_STATUS[code] : 500;
  const retryAfter = status === 429 && Number.isFinite(error?.retryAfter) && error.retryAfter > 0 ? error.retryAfter : null;
  return new ApiError({ status, code, message: `Sign-in failed (${code}).`, retryAfter });
}

/** Transient refresh reasons (Rust `TransientReason`) as login error codes; unknown ones count as network. */
const TRANSIENT_LOGIN_CODE = Object.freeze({
  network: "network",
  timeout: "timeout",
  rate_limited: "rate_limited",
  server: "server",
  store: "store",
});

function sameEmail(a, b) {
  return typeof a === "string" && typeof b === "string" && a.trim() !== "" && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * @param {{ invoke: (command: string, args?: object) => Promise<any>, apiBase: string }} deps
 * @returns {import("../../api/api.js").SessionTransport & { hasAccessToken: () => boolean }}
 */
export function createDesktopTransport({ invoke, apiBase }) {
  let accessToken = null;
  // L3-02: bumped by login and logout. A refresh answer that started in an earlier session is dropped.
  let epoch = 0;

  const adopt = (token) => {
    accessToken = typeof token === "string" && token !== "" ? token : null;
  };

  /**
   * D1-05 / N-1: Rust refuses `auth_login` while a session is stored (no silent account switch). The stored
   * session is checked first, and it is never ended on a mere connectivity problem:
   * - refresh `ok` for the same e-mail (case-insensitive): that session is adopted, nothing is revoked;
   * - refresh `transient` (offline, timeout, 429, 5xx, credential store busy) or a failed command: an error with
   *   that status, the stored session stays (from D2 it may hold unsynced work);
   * - refresh `rejected` (Rust has already deleted the token) or another account: explicit `auth_logout`
   *   (revoke + browsing data cleared), then one more login. A second refusal ends in 409.
   */
  const resumeOrReplace = async (email, password) => {
    let stored;
    try {
      stored = await invoke("auth_refresh");
    } catch {
      throw loginError({ code: "network" });
    }
    if (stored?.outcome === "transient") {
      throw loginError({ code: TRANSIENT_LOGIN_CODE[stored.reason] ?? "network", retryAfter: stored.retryAfter });
    }
    if (stored?.outcome === "ok" && typeof stored.accessToken === "string" && sameEmail(stored.user?.email, email)) {
      return stored;
    }
    if (stored?.outcome !== "ok" && stored?.outcome !== "rejected") throw loginError({ code: "server_contract" });
    adopt(null);
    try {
      await invoke("auth_logout");
    } catch {
      // the retry below decides
    }
    try {
      return await invoke("auth_login", { email, password });
    } catch (retryError) {
      throw loginError(retryError);
    }
  };

  return {
    apiBase,
    credentials: "omit",

    authHeaders: () => (accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),

    hasAccessToken: () => accessToken !== null,

    async login(email, password) {
      epoch += 1;
      let view;
      try {
        view = await invoke("auth_login", { email, password });
      } catch (error) {
        if (error?.code !== "session_active") throw loginError(error);
        view = await resumeOrReplace(email, password);
      }
      if (!view?.user || typeof view.accessToken !== "string") {
        throw loginError({ code: "server_contract" });
      }
      adopt(view.accessToken);
      return {
        user: view.user,
        refreshExpiresAt: typeof view.refreshExpiresAt === "string" ? view.refreshExpiresAt : null,
        ...(Array.isArray(view.instances) ? { instances: view.instances } : {}),
      };
    },

    async refresh() {
      const startedIn = epoch;
      // Not "rejected": that would end (and wipe) the session that exists now.
      const stale = { outcome: "transient", offline: false };
      let result;
      try {
        result = await invoke("auth_refresh");
      } catch {
        // The command itself failed (IPC refused): keep the session, report no connectivity change.
        return { outcome: "transient", offline: false };
      }
      if (startedIn !== epoch) return stale;
      if (result?.outcome === "ok" && typeof result.accessToken === "string") {
        adopt(result.accessToken);
        return { outcome: "ok", user: result.user, refreshExpiresAt: result.refreshExpiresAt ?? null };
      }
      if (result?.outcome === "rejected") {
        adopt(null);
        return { outcome: "rejected", code: policyCode(result.code) };
      }
      const reason = result?.reason;
      return { outcome: "transient", offline: reason === "network" || reason === "timeout" };
    },

    async logout() {
      // Memory first: nothing after this point can still send the old token.
      epoch += 1;
      adopt(null);
      try {
        await invoke("auth_logout");
      } catch {
        // offline or refused: the token in Rust is deleted before the revoke anyway
      }
      // L3-02: also a refresh started while the command was running belongs to the ended session.
      epoch += 1;
      adopt(null);
      return null;
    },
  };
}
