// Contract types generated from docs/openapi/*.json (`npm run gen:api`).
// The app is JS: the types are consumed through JSDoc, e.g. `@returns {Promise<ApiUser>}`.
/** @typedef {import("./generated/auth").components["schemas"]["UserView"]} ApiUser */
/** @typedef {import("./generated/auth").components["schemas"]["UserListItemView"]} ApiUserListItem */
/** @typedef {import("./generated/auth").components["schemas"]["Problem"]} ApiProblem */
/** @typedef {import("./generated/auth").components["schemas"]["Pagination"]} ApiPagination */
/** @typedef {import("./generated/dashboard").components["schemas"]["NoteView"]} ApiNote */
/** @typedef {import("./generated/dashboard").components["schemas"]["TodoView"]} ApiTodo */
/** @typedef {import("./generated/dashboard").components["schemas"]["ShoppingListView"]} ApiShoppingList */
/** @typedef {import("./generated/dashboard").components["schemas"]["ProductView"]} ApiProduct */
/** @typedef {import("./generated/dashboard").components["schemas"]["ProductUpdateInput"]} ApiProductUpdate */
/** @typedef {import("./generated/dashboard").components["schemas"]["SuggestCategoryView"]} ApiCategorySuggestion */
/** @typedef {import("./generated/dashboard").components["schemas"]["AiIntegrationView"]} ApiAiIntegration */
/** @typedef {import("./generated/dashboard").components["schemas"]["AiIntegrationListView"]} ApiAiIntegrationList */
/** @typedef {import("./generated/dashboard").components["schemas"]["AiIntegrationAuditView"]} ApiAiIntegrationAudit */
/** @typedef {import("./generated/dashboard").paths["/dashboard/settings/ai-integrations/audit"]["get"]["responses"]["200"]["content"]["application/json"]} ApiAiIntegrationAuditPage */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingMetaView"]} ApiTrackingMeta */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingSettingsView"]} ApiTrackingSettings */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingTopicView"]} ApiTrackingTopic */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingTopicListView"]} ApiTrackingTopicList */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingRunView"]} ApiTrackingRun */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingResultListView"]} ApiTrackingResultList */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingResultView"]} ApiTrackingResult */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingRunListView"]} ApiTrackingRunList */
/** @typedef {import("./generated/dashboard").components["schemas"]["TrackingPriceListView"]} ApiTrackingPriceList */
/** @typedef {import("./generated/events").components["schemas"]["EventView"]} ApiEvent */
/** @typedef {import("./generated/notification").components["schemas"]["InboxNotificationView"]} ApiInboxNotification */

import { APP_VERSION, CLIENT_VERSION_HEADER, MIN_CLIENT_VERSION_HEADER, noteMinClientVersion } from "../pwa/clientVersion";
import { SESSION_END_CODES } from "@mydashboard/sync-core";
import { CLIENT_ORIGIN_HEADER, clientOriginId } from "../live/originId";

function resolveApiBase() {
  const envBase = (import.meta.env.VITE_API_BASE_URL ?? "").trim();
  if (envBase) return envBase.replace(/\/$/, "");

  // When served through nginx (subdomain routing), all API paths are relative.
  return "";
}

let API_BASE = resolveApiBase();
// INSTANCE_KEY: non-sensitive, kept in localStorage for subdomain routing.
const INSTANCE_KEY = "dashboard_instance_id";

// ── Session transport: the only platform extension point (D1, desktop) ──
// Web (default, `sessionTransport === null`): JWT in httpOnly cookies, `credentials: "include"`, refresh by
// POST /auth/token/refresh without a body. Desktop (src/platform/desktop/session.js, installed by main.jsx
// before the first render): bearer access token kept in memory, `credentials: "omit"`, login / refresh /
// logout through Tauri commands; the refresh token stays in Rust. Everything else in this file is shared.
/**
 * @typedef {{
 *   apiBase?: string,
 *   credentials: RequestCredentials,
 *   authHeaders: () => Record<string, string>,
 *   refresh: () => Promise<{ outcome: "ok" | "rejected" | "transient", user?: object,
 *     refreshExpiresAt?: string | null, code?: string | null, offline?: boolean }>,
 *   login: (email: string, password: string) => Promise<object>,
 *   logout: () => Promise<null>,
 * }} SessionTransport
 */
/** @type {SessionTransport | null} */
let sessionTransport = null;

/** Installs the desktop transport once (main.jsx, before rendering). A second call is a programming error. */
export function installSessionTransport(transport) {
  if (sessionTransport) throw new Error("A session transport is already installed.");
  sessionTransport = transport;
  if (transport.apiBase) API_BASE = String(transport.apiBase).replace(/\/$/, "");
}

function getInstanceId() {
  return localStorage.getItem(INSTANCE_KEY);
}

/** Origin of the API (desktop: compiled into Rust; web: "" = this page's origin). The live hub lives under it. */
export function apiBaseUrl() {
  return API_BASE;
}

/** Desktop is a token client (bearer, X-Client-Type: desktop); web is the cookie client. */
export function isTokenClient() {
  return sessionTransport !== null;
}

// L2 (SR-L16, D-L11): writes carry the tab's origin id so the live echo of our own change is not refetched.
// Only services that publish live updates allow the header in CORS (translation does not; desktop preflight).
const ORIGIN_SERVICES = ["/auth/", "/dashboard/", "/events", "/notification/"];

function originHeaders(method, path) {
  if (method === "GET" || method === "HEAD") return {};
  const pathname = path.split("?")[0];
  if (!ORIGIN_SERVICES.some((prefix) => pathname.startsWith(prefix))) return {};
  return { [CLIENT_ORIGIN_HEADER]: clientOriginId() };
}

function requestHeaders(instanceId = getInstanceId()) {
  return {
    "Content-Type": "application/json",
    // Web: the JWT is sent automatically as an httpOnly cookie. Desktop: Authorization from the transport.
    ...(sessionTransport ? sessionTransport.authHeaders() : {}),
    ...(instanceId ? { "X-Instance-Id": instanceId } : {}),
  };
}

/** Client-side code: the stored instance differs from the one the caller was rendered for. */
export const INSTANCE_CHANGED = "instance_changed";

/**
 * Error thrown for every non-2xx response and for network failures.
 * `status` is 0 when the server could not be reached.
 * `violations` is always an array of `{ propertyPath, message }`.
 * `retryAfter` (seconds) is set for 429 and 503 when the server provides it.
 */
export class ApiError extends Error {
  constructor({ status, code = null, message, violations = [], body = null, retryAfter = null }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.violations = violations;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

/** Stable `code` values of problem+json responses (contract K2/F1b). */
export const API_CODES = Object.freeze({
  INSTANCE_REQUIRED: "instance_required",
  INSTANCE_ACCESS_DENIED: "instance_access_denied",
  INSTANCE_MEMBERSHIP_MISSING: "instance_membership_missing",
  RATE_LIMITED: "rate_limited",
});

function parseRetryAfter(body, headerValue) {
  const fromBody = Number(body?.retryAfter);
  if (Number.isFinite(fromBody) && fromBody > 0) return fromBody;
  const fromHeader = Number(headerValue);
  return Number.isFinite(fromHeader) && fromHeader > 0 ? fromHeader : null;
}

function normalizeViolations(data) {
  if (Array.isArray(data?.violations)) {
    return data.violations.map((v) => ({
      propertyPath: String(v?.propertyPath ?? ""),
      message: String(v?.message ?? v?.title ?? ""),
    }));
  }
  // Legacy shape: { errors: ["field: message", ...] } or { errors: { field: msg } }.
  const errors = data?.errors;
  if (Array.isArray(errors)) {
    return errors.map((entry) => {
      const text = String(entry ?? "");
      const idx = text.indexOf(": ");
      return idx > 0
        ? { propertyPath: text.slice(0, idx), message: text.slice(idx + 2) }
        : { propertyPath: "", message: text };
    });
  }
  if (errors && typeof errors === "object") {
    return Object.entries(errors).map(([propertyPath, message]) => ({
      propertyPath,
      message: Array.isArray(message) ? message.join(", ") : String(message),
    }));
  }
  return [];
}

/**
 * Maps an error response to ApiError. Supports RFC 7807 problem+json
 * (`detail` / `title` / `violations`) with fallback to the legacy
 * `error` / `message` / `errors` fields (contract K2).
 */
export function parseApiError(status, data, statusText = "", retryAfterHeader = null) {
  const body = data && typeof data === "object" ? data : null;
  const violations = normalizeViolations(body);
  const legacyErrors = Array.isArray(body?.errors)
    ? body.errors.filter((e) => typeof e === "string").join("; ")
    : "";
  const message =
    body?.detail ||
    body?.error ||
    body?.message ||
    legacyErrors ||
    body?.title ||
    violations[0]?.message ||
    `HTTP ${status}${statusText ? `: ${statusText}` : ""}`;
  const code =
    (typeof body?.code === "string" && body.code) ||
    (typeof body?.type === "string" && body.type !== "about:blank"
      ? body.type
      : null);

  // 503 too: the geocoding proxy sends Retry-After with geocoding_unavailable (G2, GEO-29).
  const retryAfter = status === 429 || status === 503 ? parseRetryAfter(body, retryAfterHeader) : null;

  return new ApiError({ status, code, message, violations, body, retryAfter });
}

// ── Session handling (contract K1) ──────────────────────────────────────

const REFRESH_PATH = "/auth/token/refresh";
const NO_REFRESH_PATHS = ["/auth/login", REFRESH_PATH, "/auth/logout"];

let refreshInFlight = null;
const sessionExpiredListeners = new Set();

/** Subscribe to "session expired" (refresh failed). Returns an unsubscribe fn. */
export function onSessionExpired(listener) {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

/**
 * Stable `code` of the last rejected refresh (W10, SR-C27f): refresh_missing | refresh_expired |
 * refresh_revoked | refresh_reused | account_inactive | client_type_mismatch. null = not known (old backend,
 * peer tab without a code): the offline layer treats that as the strictest case (wipe).
 */
let lastRefreshFailureCode = null;

function emitSessionExpired(code = lastRefreshFailureCode) {
  const detail = { code: typeof code === "string" && code ? code : null };
  sessionExpiredListeners.forEach((listener) => {
    try {
      listener(detail);
    } catch {
      // a faulty listener must not break the request chain
    }
  });
}

function shouldTryRefresh(path) {
  const pathname = path.split("?")[0];
  return !NO_REFRESH_PATHS.includes(pathname);
}

// ── Connectivity (UX 2.3: offline during refresh ≠ expired session) ─────

const connectivityListeners = new Set();
let online = true;

/** Subscribe to connectivity changes: listener(isOnline). Returns unsubscribe. */
export function onConnectivityChange(listener) {
  connectivityListeners.add(listener);
  return () => connectivityListeners.delete(listener);
}

function setOnline(next) {
  if (online === next) return;
  online = next;
  connectivityListeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // ignore faulty listeners
    }
  });
}

export const REFRESH_OK = "ok";
export const REFRESH_EXPIRED = "expired";
export const REFRESH_OFFLINE = "offline";

const REFRESH_LOCK = "auth-refresh";
const REFRESH_CHANNEL = "mydashboard-auth-refresh";
const PEER_REFRESH_WAIT_MS = 5000;

const sessionRefreshedListeners = new Set();

/**
 * Subscribe to a successful refresh: listener(user, meta). The web refresh returns `{ user, refreshExpiresAt }`;
 * meta = { refreshExpiresAt } (ISO 8601, absolute expiry of the refresh cookie; S02 / C38 of F7a).
 */
export function onSessionRefreshed(listener) {
  sessionRefreshedListeners.add(listener);
  return () => sessionRefreshedListeners.delete(listener);
}

function emitSessionRefreshed(user, meta = {}) {
  if (!user) return;
  sessionRefreshedListeners.forEach((listener) => {
    try {
      listener(user, meta);
    } catch {
      // ignore faulty listeners
    }
  });
}

/** Desktop: the refresh runs in Rust (single flight there too); outcomes as in mobile (REV-D1). */
async function transportRefresh() {
  let result;
  try {
    result = await sessionTransport.refresh();
  } catch {
    result = { outcome: "transient", offline: false };
  }
  if (result?.outcome === "ok") {
    setOnline(true);
    lastRefreshFailureCode = null;
    emitSessionRefreshed(result.user, { refreshExpiresAt: typeof result.refreshExpiresAt === "string" ? result.refreshExpiresAt : null });
    return REFRESH_OK;
  }
  if (result?.outcome === "rejected") {
    setOnline(true);
    lastRefreshFailureCode = typeof result.code === "string" && result.code ? result.code : null;
    return REFRESH_EXPIRED;
  }
  // transient (network, timeout, 408/429/5xx, credential store busy): the session stays.
  if (result?.offline) setOnline(false);
  return REFRESH_OFFLINE;
}

/*
 * L2W-02: only a 401 is the auth server's decision about the session (every refresh 401 carries a stable
 * `code`, K1 / W10). Anything else (408, 429, 5xx, a proxy error page, a network error) is transient: the
 * session, the offline queue and the drafts stay, and the next refresh waits (exponential backoff with full
 * jitter, at least Retry-After). Desktop does the same in Rust (transportRefresh).
 */
const REFRESH_BACKOFF_BASE_MS = 1000;
const REFRESH_BACKOFF_MAX_MS = 60_000;
const REFRESH_RETRY_AFTER_MAX_MS = 15 * 60_000;
const SESSION_END_SERVER_CODES = new Set(
  Object.values(SESSION_END_CODES).filter((code) => code !== SESSION_END_CODES.TRANSIENT),
);

let refreshTransientFailures = 0;
let refreshRetryAt = 0;

function refreshRetryAfterMs(body, headerValue) {
  const seconds = parseRetryAfter(body, headerValue);
  if (seconds !== null) return Math.min(seconds * 1000, REFRESH_RETRY_AFTER_MAX_MS);
  const date = typeof headerValue === "string" ? Date.parse(headerValue) : NaN;
  if (Number.isFinite(date)) return Math.min(Math.max(0, date - Date.now()), REFRESH_RETRY_AFTER_MAX_MS);
  return 0;
}

function noteRefreshTransient(retryAfterMs = 0) {
  refreshTransientFailures += 1;
  const ceiling = Math.min(REFRESH_BACKOFF_MAX_MS, REFRESH_BACKOFF_BASE_MS * 2 ** (refreshTransientFailures - 1));
  refreshRetryAt = Date.now() + Math.max(retryAfterMs, Math.floor(Math.random() * ceiling));
  return REFRESH_OFFLINE;
}

function resetRefreshBackoff() {
  refreshTransientFailures = 0;
  refreshRetryAt = 0;
}

/** Tests only: forget the transient-failure backoff. */
export function resetRefreshBackoffForTests() {
  resetRefreshBackoff();
}

async function postRefresh() {
  if (sessionTransport) return transportRefresh();
  // Still backing off after a transient failure: do not hit the server again (rate limit, outage).
  if (Date.now() < refreshRetryAt) return REFRESH_OFFLINE;
  let res;
  try {
    res = await fetch(`${API_BASE}${REFRESH_PATH}`, { method: "POST", credentials: "include" });
  } catch {
    setOnline(false);
    return noteRefreshTransient();
  }
  setOnline(true);
  if (res.status === 401) {
    resetRefreshBackoff();
    const body = await res.json().catch(() => null);
    const code = typeof body?.code === "string" ? body.code : null;
    // A 401 without a known code (old backend, foreign proxy) stays the strictest case (null = wipe, F7a).
    lastRefreshFailureCode = code && SESSION_END_SERVER_CODES.has(code) ? code : null;
    return REFRESH_EXPIRED;
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    return noteRefreshTransient(refreshRetryAfterMs(body, res.headers?.get?.("Retry-After") ?? null));
  }
  resetRefreshBackoff();
  lastRefreshFailureCode = null;
  const data = await res.json().catch(() => null);
  emitSessionRefreshed(data?.user, { refreshExpiresAt: typeof data?.refreshExpiresAt === "string" ? data.refreshExpiresAt : null });
  return REFRESH_OK;
}

// BroadcastChannel fallback (browsers without the Web Locks API): a tab
// announces its refresh; others wait for "done" instead of refreshing too.
let peerChannel = null;
let peerRefresh = null; // { promise, resolve } while another tab refreshes

function channel() {
  if (peerChannel || typeof BroadcastChannel === "undefined") return peerChannel;
  peerChannel = new BroadcastChannel(REFRESH_CHANNEL);
  peerChannel.unref?.(); // Node (tests): do not keep the process alive
  peerChannel.onmessage = (event) => {
    if (event.data?.type === "refresh-start" && !peerRefresh) {
      let resolve;
      const promise = new Promise((r) => {
        resolve = r;
      });
      const timer = setTimeout(() => resolve("timeout"), PEER_REFRESH_WAIT_MS);
      peerRefresh = {
        promise,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      };
    } else if (event.data?.type === "refresh-done" && peerRefresh) {
      peerRefresh.resolve(event.data.outcome);
      peerRefresh = null;
    }
  };
  return peerChannel;
}

// Listen from the start so a peer's "refresh-start" is never missed.
if (typeof navigator === "undefined" || !navigator.locks?.request) channel();

/**
 * Runs the refresh with cross-tab single flight. The backend has no grace
 * period for a reused refresh token: two tabs refreshing at once = reuse =
 * logout. So:
 * - Web Locks (`navigator.locks`, lock "auth-refresh"): if another tab holds
 *   the lock, wait for it and then `probe()` (re-send the original request)
 *   before refreshing — the other tab has most likely renewed the cookies;
 * - fallback: BroadcastChannel "refresh-start"/"refresh-done".
 * Returns { outcome, response } — `response` is the probe's response when the
 * probe already succeeded.
 */
async function coordinatedRefresh(probe) {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (locks?.request) {
    let contended = false;
    const result = await locks.request(REFRESH_LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        contended = true;
        return null;
      }
      return { outcome: await postRefresh() };
    });
    if (!contended) return result;
    return locks.request(REFRESH_LOCK, async () => {
      const response = probe ? await probe() : null;
      if (response && response.status !== 401) return { outcome: REFRESH_OK, response, probe };
      return { outcome: await postRefresh() };
    });
  }

  const ch = channel();
  if (peerRefresh) {
    await peerRefresh.promise;
    const response = probe ? await probe() : null;
    // F6c-R01: `probe` marks the response as this request's own retry, so request() does not send it again.
    if (response && response.status !== 401) return { outcome: REFRESH_OK, response, probe };
  }
  ch?.postMessage({ type: "refresh-start" });
  const outcome = await postRefresh();
  ch?.postMessage({ type: "refresh-done", outcome });
  return { outcome };
}

/**
 * Single-flight refresh: concurrent 401s in this tab share one refresh,
 * other tabs are coordinated by coordinatedRefresh(). Resolves to
 * { outcome: "ok" | "expired" | "offline", response? }.
 * "offline" (network error, 408/429/5xx, any non-401 failure) keeps the session; only a 401 is "expired".
 */
export function refreshSession(probe) {
  if (!refreshInFlight) {
    refreshInFlight = coordinatedRefresh(probe).finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/**
 * Renews the session outside of request() (checklist sync after a 403: the access token may carry old
 * permissions). Resolves to the outcome of refreshSession(); an expired session ends like in request().
 */
export async function renewSession() {
  const { outcome } = await refreshSession();
  if (outcome === REFRESH_EXPIRED) emitSessionExpired();
  return outcome;
}

// ── Instance access (K4) ───────────────────────────────────────────────

const instanceAccessListeners = new Set();

/**
 * K4/F1b: the stored X-Instance-Id is no longer ours. Recognised by the
 * stable problem+json `code`, never by the text of `detail`:
 * - 403 `instance_access_denied` (removed from the instance / stale value),
 * - 400 `instance_required` (header missing),
 * - 401 `instance_membership_missing` (token without an instance).
 * Listener: AuthContext → reload profile and instances, then the picker.
 */
export function isInstanceAccessError(error) {
  return (
    (error?.status === 403 && error?.code === API_CODES.INSTANCE_ACCESS_DENIED) ||
    (error?.status === 400 && error?.code === API_CODES.INSTANCE_REQUIRED) ||
    (error?.status === 401 && error?.code === API_CODES.INSTANCE_MEMBERSHIP_MISSING)
  );
}

export function onInstanceAccessLost(listener) {
  instanceAccessListeners.add(listener);
  return () => instanceAccessListeners.delete(listener);
}

function emitInstanceAccessLost(error = null) {
  instanceAccessListeners.forEach((listener) => {
    try {
      listener(error);
    } catch {
      // ignore faulty listeners
    }
  });
}

function networkError() {
  return new ApiError({
    status: 0,
    code: "network_error",
    message: "Network error. Check your connection and try again.",
  });
}

async function send(method, path, body, signal, expectInstance, scoped) {
  // F6b (SEC-01): a write meant for instance A must not leave with the header of B (another tab switched).
  // Sync of a queue (F7a, C37): the header is the QUEUE's instance, given explicitly, never the stored one.
  const instanceId = scoped ? scoped.instanceId : getInstanceId(); // read once: guard and header use the same value
  if (expectInstance !== undefined && (instanceId ?? null) !== (expectInstance ?? null)) {
    throw new ApiError({ status: 0, code: INSTANCE_CHANGED, message: "The instance changed in another tab." });
  }
  const options = {
    method,
    headers: { ...requestHeaders(instanceId), ...originHeaders(method, path), ...(scoped?.headers ?? {}) },
    ...(signal ? { signal } : {}),
    // L2W-06: a call that must never follow a redirect (live token) fails on one instead.
    ...(scoped?.redirect ? { redirect: scoped.redirect } : {}),
    // Web: credentials:'include' sends the httpOnly JWT cookie. Desktop: "omit" (bearer only, D0 2.3).
    credentials: sessionTransport ? sessionTransport.credentials : "include",
  };
  if (body !== undefined) {
    options.body = JSON.stringify(body);
  }

  try {
    const res = await fetch(`${API_BASE}${path}`, options);
    setOnline(true);
    noteMinClientVersion(res.headers?.get?.(MIN_CLIENT_VERSION_HEADER));
    return res;
  } catch (error) {
    // A request cancelled on purpose is not a connectivity problem.
    if (signal?.aborted) throw error;
    setOnline(false);
    throw networkError();
  }
}

async function request(method, path, body, signal, expectInstance, scoped) {
  let res = await send(method, path, body, signal, expectInstance, scoped);
  let data;
  let parsed = false;

  // A token without an instance cannot be fixed by refreshing: go to the picker.
  if (res.status === 401) {
    data = await res.json().catch(() => null);
    parsed = true;
    if (data?.code === API_CODES.INSTANCE_MEMBERSHIP_MISSING) {
      const error = parseApiError(401, data, res.statusText);
      emitInstanceAccessLost(error);
      throw error;
    }
  }

  if (res.status === 401 && shouldTryRefresh(path)) {
    // A guard refusal inside the probe must not break the shared refresh (other requests of this tab
    // depend on it): the probe then yields no response and the refresh runs normally.
    const probe = async () => {
      try {
        return await send(method, path, body, signal, expectInstance, scoped);
      } catch (error) {
        if (error?.code === INSTANCE_CHANGED) return null;
        throw error;
      }
    };
    const result = await refreshSession(probe);
    if (result.outcome === REFRESH_OFFLINE) {
      // Not an expired session: keep the user signed in, the shell shows
      // the offline banner and retries.
      throw networkError();
    }
    if (result.outcome === REFRESH_OK) {
      // Another tab had already refreshed and our probe went through.
      res = result.probe === probe && result.response ? result.response : await send(method, path, body, signal, expectInstance, scoped);
      parsed = false;
    }
    if (result.outcome !== REFRESH_OK || res.status === 401) {
      emitSessionExpired();
    }
  }

  if (res.status === 204) return null;

  if (!parsed) data = await res.json().catch(() => null);

  if (!res.ok) {
    const error = parseApiError(res.status, data, res.statusText, res.headers?.get?.("Retry-After"));
    // A scoped (sync) request about ANOTHER instance must not send the active session to the picker:
    // the sync engine handles that instance itself (wipe of that scope only).
    const aboutActiveInstance = !scoped || scoped.instanceId === getInstanceId();
    if (isInstanceAccessError(error) && aboutActiveInstance) emitInstanceAccessLost(error);
    throw error;
  }

  return data;
}

/**
 * Public translations (pre-login screens): no JWT, no X-Instance-Id, ETag.
 * Resolves to `{ notModified: true }` on 304, `{ data, etag }` on 200 and
 * `null` for any other outcome (404 unsupported locale, network error) so
 * callers silently keep the bundled fallbacks.
 */
export async function fetchPublicTranslations(locale, etag = null) {
  try {
    const res = await fetch(`${API_BASE}/translation/public/${encodeURIComponent(locale)}`, {
      method: "GET",
      headers: etag ? { "If-None-Match": etag } : {},
    });
    setOnline(true);
    if (res.status === 304) return { notModified: true };
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    return { data, etag: res.headers?.get?.("ETag") ?? null };
  } catch {
    return null;
  }
}

/**
 * Writes of secrets must name the instance they were rendered for. A missing id is a programming
 * error and fails closed: the returned rejected promise means nothing is sent.
 */
function requireInstance(instanceId) {
  if (typeof instanceId === "string" && instanceId !== "") return null;
  return Promise.reject(new ApiError({ status: 0, code: INSTANCE_CHANGED, message: "The instance of this write is not known." }));
}

export const api = {
  // K6 (W3): soft-delete trash. `resource` is a collection path such as
  // "/dashboard/todos"; see api/trash.js for the transitional detection.
  getTrash: (resource) => request("GET", `${resource}?trash=1`),
  restoreItem: (resource, id) => request("POST", `${resource}/${id}/restore`),
  getLists: () => request("GET", "/dashboard/shopping-lists"),
  /** @returns {Promise<ApiShoppingList>} */
  getList: (id) => request("GET", `/dashboard/shopping-lists/${id}`),
  // K8: ticking products off needs only shopping.view.
  setProductBought: (listId, productId, bought) =>
    request("PATCH", `/dashboard/shopping-lists/${listId}/products/${productId}/bought`, { bought }),
  createList: (payload) =>
    request("POST", "/dashboard/shopping-lists", payload),
  updateList: (id, payload) =>
    request("PUT", `/dashboard/shopping-lists/${id}`, payload),
  updateListStatus: (id, status) =>
    request("PATCH", `/dashboard/shopping-lists/${id}/status`, { status }),
  // Category order of one list (shopping.manage): PATCH with only the changed field, never a PUT of the products.
  /**
   * @param {string|number} id
   * @param {string[]|null} categoryOrder
   * @returns {Promise<ApiShoppingList>}
   */
  updateListCategoryOrder: (id, categoryOrder) =>
    request("PATCH", `/dashboard/shopping-lists/${id}`, { categoryOrder }),
  // Category hint for a product name (shopping.manage). POST so the name stays out of URLs and access logs.
  /**
   * @param {string} name
   * @param {AbortSignal} [signal]
   * @returns {Promise<ApiCategorySuggestion>}
   */
  suggestCategory: (name, signal) =>
    request("POST", "/dashboard/shopping-lists/suggest-category", { name }, signal),
  deleteList: (id) => request("DELETE", `/dashboard/shopping-lists/${id}`),
  shareList: (id, userId) =>
    request("POST", `/dashboard/shopping-lists/${id}/share`, { userId }),
  unshareList: (id, userId) =>
    request(
      "DELETE",
      `/dashboard/shopping-lists/${id}/share/${encodeURIComponent(userId)}`,
    ),
  addProduct: (listId, product) =>
    request("POST", `/dashboard/shopping-lists/${listId}/products`, product),
  // Partial update of one product (shopping.manage); returns the ProductView.
  /**
   * @param {string|number} listId
   * @param {string|number} productId
   * @param {ApiProductUpdate} payload
   * @returns {Promise<ApiProduct>}
   */
  updateProduct: (listId, productId, payload) =>
    request("PATCH", `/dashboard/shopping-lists/${listId}/products/${productId}`, payload),
  removeProduct: (listId, productId) =>
    request(
      "DELETE",
      `/dashboard/shopping-lists/${listId}/products/${productId}`,
    ),

  getTodos: () => request("GET", "/dashboard/todos"),
  createTodo: (payload) => request("POST", "/dashboard/todos", payload),
  toggleTodo: (id) => request("PATCH", `/dashboard/todos/${id}/toggle`),
  updateTodo: (id, payload) =>
    request("PATCH", `/dashboard/todos/${id}`, payload),
  deleteTodo: (id) => request("DELETE", `/dashboard/todos/${id}`),
  // Attachments of a task (todos.manage + access to the target); they share nothing.
  attachTodoShoppingList: (id, shoppingListId) =>
    request("PUT", `/dashboard/todos/${id}/shopping-list`, { shoppingListId }),
  detachTodoShoppingList: (id) => request("DELETE", `/dashboard/todos/${id}/shopping-list`),
  attachTodoChecklistRun: (id, checklistRunId) =>
    request("PUT", `/dashboard/todos/${id}/checklist-run`, { checklistRunId }),
  detachTodoChecklistRun: (id) => request("DELETE", `/dashboard/todos/${id}/checklist-run`),
  shareTodo: (id, userId) =>
    request("POST", `/dashboard/todos/${id}/share`, { userId }),
  unshareTodo: (id, userId) =>
    request(
      "DELETE",
      `/dashboard/todos/${id}/share/${encodeURIComponent(userId)}`,
    ),

  // ── Notes ─────────────────────────────────────────────────────────────
  getNotes: () => request("GET", "/dashboard/notes"),
  createNote: (payload) => request("POST", "/dashboard/notes", payload),
  updateNote: (id, payload) =>
    request("PATCH", `/dashboard/notes/${id}`, payload),
  deleteNote: (id) => request("DELETE", `/dashboard/notes/${id}`),
  shareNote: (id, userId) =>
    request("POST", `/dashboard/notes/${id}/share`, { userId }),
  unshareNote: (id, userId) =>
    request(
      "DELETE",
      `/dashboard/notes/${id}/share/${encodeURIComponent(userId)}`,
    ),

  getEvents: () => request("GET", "/events"),
  createEvent: (payload) => request("POST", "/events", payload),
  updateEvent: (id, payload) => request("PUT", `/events/${id}`, payload),
  deleteEvent: (id) => request("DELETE", `/events/${id}`),
  shareEvent: (id, userId) =>
    request("POST", `/events/${id}/share`, { userId }),
  unshareEvent: (id, userId) =>
    request("DELETE", `/events/${id}/share/${encodeURIComponent(userId)}`),

  // G2 (GEO-12, GEO-P08): geocoding only through our proxy (events.manage); the client never calls a
  // geocoder directly. `signal` cancels a superseded request (GEO-P11) or the reverse time budget.
  geocodeSearch: ({ q, lang = "pl" }, signal) =>
    request("GET", `/events/geocode/search?${new URLSearchParams({ q, lang })}`, undefined, signal),
  geocodeReverse: ({ lat, lon, lang = "pl" }, signal) =>
    request(
      "GET",
      `/events/geocode/reverse?${new URLSearchParams({ lat: Number(lat).toFixed(5), lon: Number(lon).toFixed(5), lang })}`,
      undefined,
      signal,
    ),

  getRoutes: () => request("GET", "/events/routes"),
  getRoutesByEvent: (eventId) =>
    request("GET", `/events/routes/event/${eventId}`),
  createRoute: (payload) => request("POST", "/events/routes", payload),
  updateRoute: (id, payload) => request("PUT", `/events/routes/${id}`, payload),
  deleteRoute: (id) => request("DELETE", `/events/routes/${id}`),

  getMapPoints: () => request("GET", "/events/points"),
  createMapPoint: (payload) => request("POST", "/events/points", payload),
  updateMapPoint: (id, payload) =>
    request("PATCH", `/events/points/${id}`, payload),
  deleteMapPoint: (id) => request("DELETE", `/events/points/${id}`),

  login: (email, password) =>
    sessionTransport ? sessionTransport.login(email, password) : request("POST", "/auth/login", { email, password }),
  logout: () => (sessionTransport ? sessionTransport.logout() : request("POST", "/auth/logout")),
  register: (email, password, firstName, lastName) =>
    request("POST", "/auth/register", { email, password, firstName, lastName }),
  validateInvite: (token) =>
    request("GET", `/auth/invite/${encodeURIComponent(token)}/validate`),
  acceptInvite: (token, password) =>
    request("POST", `/auth/invite/${encodeURIComponent(token)}`, { password }),
  me: () => request("GET", "/auth/me"),
  // L2: subscriber token of the live hub. Web: only the httpOnly cookie is set, the body has no token. Desktop
  // (token client): `X-Client-Type: desktop` + bearer, the token comes in the body and stays in memory
  // (src/live/liveClient.js). No X-Instance-Id: the token covers every instance of the user (D-L3).
  getLiveToken: () =>
    request("POST", "/auth/live/token", undefined, undefined, undefined, {
      instanceId: null,
      headers: sessionTransport ? { "X-Client-Type": "desktop" } : {},
      redirect: "error",
    }),

  getUsers: ({ page = 1, perPage = 10, search = "", role = "", status = "" } = {}) => {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("perPage", String(perPage));
    if (search.trim()) {
      params.set("search", search.trim());
    }
    // Server-side filters (W4): unknown role/status → 422.
    if (role) params.set("role", role);
    if (status) params.set("status", status);
    return request("GET", `/auth/users?${params.toString()}`);
  },
  /** `instanceId` (optional, F7b3-05): the checklist share dialog passes it; the call then refuses another instance. */
  getShareableUsers: ({ page = 1, perPage = 25, search = "" } = {}, ...instance) => {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("perPage", String(perPage));
    if (search.trim()) {
      params.set("search", search.trim());
    }
    if (instance.length) {
      const [instanceId] = instance;
      return requireInstance(instanceId) ?? request("GET", `/auth/users/options?${params.toString()}`, undefined, undefined, instanceId);
    }
    return request("GET", `/auth/users/options?${params.toString()}`);
  },
  /** @returns {Promise<ApiUser>} */
  getUserById: (userId) => request("GET", `/auth/users/${userId}`),
  createUser: (payload) => request("POST", "/auth/users", payload),
  updateUser: (userId, payload) =>
    request("PATCH", `/auth/users/${userId}`, payload),
  deleteUser: (userId) => request("DELETE", `/auth/users/${userId}`),
  // 409 when the user is not "invited", 429 after 3 per hour.
  resendInvite: (userId) => request("POST", `/auth/users/${userId}/invite/resend`),
  // { pending } — needs users.create or users.assign_roles.
  assignUserRole: (userId, role) =>
    request("PATCH", `/auth/users/${userId}/role`, { role }),

  getAccessSettings: () => request("GET", "/auth/settings/access"),
  getJwtSessionSettings: () => request("GET", "/auth/settings/jwt-session"),
  getJwtSessionSetting: (id) =>
    request("GET", `/auth/settings/jwt-session/${id}`),
  createJwtSessionSetting: (payload) =>
    request("POST", "/auth/settings/jwt-session", payload),
  updateJwtSessionSetting: (id, payload) =>
    request("PATCH", `/auth/settings/jwt-session/${id}`, payload),
  deleteJwtSessionSetting: (id) =>
    request("DELETE", `/auth/settings/jwt-session/${id}`),

  getRoles: () => request("GET", "/auth/roles"),
  createRole: (payload) => request("POST", "/auth/roles", payload),
  updateRole: (id, payload) => request("PUT", `/auth/roles/${id}`, payload),
  deleteRole: (id) => request("DELETE", `/auth/roles/${id}`),

  getInboxNotifications: () => request("GET", "/notification/inbox"),
  clearInboxNotifications: () => request("DELETE", "/notification/inbox"),
  markInboxRead: (notificationId) =>
    request("PATCH", `/notification/inbox/${notificationId}/read`),
  getNotificationTemplates: () =>
    request("GET", "/notification/settings/templates"),
  getNotificationTemplate: (templateKey) =>
    request(
      "GET",
      `/notification/settings/templates/${encodeURIComponent(templateKey)}`,
    ),
  updateNotificationTemplate: (templateKey, payload) =>
    request(
      "PUT",
      `/notification/settings/templates/${encodeURIComponent(templateKey)}`,
      payload,
    ),

  // ── Translation Service ───────────────────────────────────────────────
  getPublicTranslations: fetchPublicTranslations,
  getTranslations: (locale = "en") =>
    request("GET", `/translation/translations?locale=${locale}`),
  getAdminTranslations: () => request("GET", "/translation/admin/translations"),
  createTranslation: (payload) =>
    request("POST", "/translation/admin/translations", payload),
  updateTranslation: (translationKey, payload) =>
    request(
      "PUT",
      `/translation/admin/translations/${encodeURIComponent(translationKey)}`,
      payload,
    ),
  deleteTranslation: (translationKey) =>
    request(
      "DELETE",
      `/translation/admin/translations/${encodeURIComponent(translationKey)}`,
    ),

  // ── User language (own profile) ──────────────────────────────────────
  updateMyLanguage: (language) => request("PATCH", "/auth/me", { language }),
  updateMyDashboardLayout: (dashboardLayout) =>
    request("PATCH", "/auth/me", { dashboardLayout }),

  // ── Instance management ───────────────────────────────────────────────
  resolveInstanceBySubdomain: (subdomain) =>
    request(
      "GET",
      `/auth/instances/resolve?subdomain=${encodeURIComponent(subdomain)}`,
    ),
  getMyInstances: () => request("GET", "/auth/my-instances"),

  // ── Security logs (admin only) ────────────────────────────────────────
  getSecurityLogs: (service, { page = 1, perPage = 50 } = {}) =>
    request(
      "GET",
      `/${service}/admin/security-log?page=${page}&perPage=${perPage}`,
    ),
  clearSecurityLogs: (service) =>
    request("DELETE", `/${service}/admin/security-log/clear`),


  // ── AI integrations (F6, SR-15): the API key is write-only ────────────
  // `payload.apiKey` goes straight into the request body; the response never
  // contains it. Callers must not keep the payload (no mutation cache, no state).
  // `instanceId` = the instance the caller was rendered for; the call is refused (ApiError INSTANCE_CHANGED)
  // when another tab switched the stored instance meanwhile (F6b, SEC-01).
  /** @returns {Promise<ApiAiIntegrationList>} */
  getAiIntegrations: (instanceId) => request("GET", "/dashboard/settings/ai-integrations", undefined, undefined, instanceId),
  /** @returns {Promise<ApiAiIntegration>} */
  saveAiIntegration: (provider, payload, instanceId) =>
    requireInstance(instanceId) ??
    request("PUT", `/dashboard/settings/ai-integrations/${encodeURIComponent(provider)}`, payload, undefined, instanceId),
  deleteAiIntegration: (provider, instanceId) =>
    requireInstance(instanceId) ??
    request("DELETE", `/dashboard/settings/ai-integrations/${encodeURIComponent(provider)}`, undefined, undefined, instanceId),
  // ── Checklist sync (F7a, contract C0 4.2; backend not implemented yet) ──
  // Always for an explicit instance (the queue's, C37), never the stored one; X-Client-Version lets the
  // server answer 426 client_outdated (proposed contract, src/pwa/clientVersion.js).
  checklistsSync: (instanceId, payload) =>
    requireInstance(instanceId) ??
    request("POST", "/dashboard/checklists/sync", payload, undefined, undefined, {
      instanceId,
      headers: { [CLIENT_VERSION_HEADER]: APP_VERSION },
    }),
  checklistsChanges: (instanceId, cursor, limit = 500) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor !== null && cursor !== undefined) params.set("cursor", String(cursor));
    return (
      requireInstance(instanceId) ??
      request("GET", `/dashboard/checklists/changes?${params.toString()}`, undefined, undefined, undefined, {
        instanceId,
        headers: { [CLIENT_VERSION_HEADER]: APP_VERSION },
      })
    );
  },
  // ── Checklists, online-only REST (C-backend): trash, restore, share. Everything else goes through sync. ──
  // F7b3-05 (like F6b): every call names the instance the screen was rendered for (`scope.instanceId`); it is
  // refused (INSTANCE_CHANGED, nothing sent) when another tab switched the instance or the id is missing.
  getChecklistTemplateTrash: ({ page = 1, perPage = 50 } = {}, instanceId) =>
    requireInstance(instanceId) ??
    request("GET", `/dashboard/checklists/templates?trash=1&page=${page}&perPage=${perPage}`, undefined, undefined, instanceId),
  getChecklistRunTrash: ({ page = 1, perPage = 50 } = {}, instanceId) =>
    requireInstance(instanceId) ??
    request("GET", `/dashboard/checklists/runs?trash=1&page=${page}&perPage=${perPage}`, undefined, undefined, instanceId),
  /** Runs in progress with their counts (dashboard tile, task badges): no feed, so no full download is used. */
  getChecklistRunsInProgress: (instanceId) =>
    requireInstance(instanceId) ??
    request("GET", "/dashboard/checklists/runs?status=in_progress&page=1&perPage=100", undefined, undefined, instanceId),
  getChecklistTemplate: (id, instanceId) =>
    requireInstance(instanceId) ??
    request("GET", `/dashboard/checklists/templates/${encodeURIComponent(id)}`, undefined, undefined, instanceId),
  restoreChecklistTemplate: (id, instanceId) =>
    requireInstance(instanceId) ??
    request("POST", `/dashboard/checklists/templates/${encodeURIComponent(id)}/restore`, undefined, undefined, instanceId),
  restoreChecklistRun: (id, instanceId) =>
    requireInstance(instanceId) ??
    request("POST", `/dashboard/checklists/runs/${encodeURIComponent(id)}/restore`, undefined, undefined, instanceId),
  shareChecklistTemplate: (id, userId, instanceId) =>
    requireInstance(instanceId) ??
    request("POST", `/dashboard/checklists/templates/${encodeURIComponent(id)}/share`, { userId }, undefined, instanceId),
  unshareChecklistTemplate: (id, userId, instanceId) =>
    requireInstance(instanceId) ??
    request("DELETE", `/dashboard/checklists/templates/${encodeURIComponent(id)}/share/${encodeURIComponent(userId)}`, undefined, undefined, instanceId),

  /** @returns {Promise<ApiAiIntegrationAuditPage>} */
  getAiIntegrationAudit: ({ page = 1, perPage = 20 } = {}, instanceId) =>
    request("GET", `/dashboard/settings/ai-integrations/audit?page=${page}&perPage=${perPage}`, undefined, undefined, instanceId),

  // ── Tracking ──
  /** @returns {Promise<ApiTrackingMeta>} */
  getTrackingMeta: (instanceId) => request("GET", "/dashboard/tracking/meta", undefined, undefined, instanceId),
  /** @returns {Promise<ApiTrackingSettings>} */
  getTrackingSettings: (instanceId) => request("GET", "/dashboard/tracking/settings", undefined, undefined, instanceId),
  /** @returns {Promise<ApiTrackingSettings>} */
  saveTrackingSettings: (payload, instanceId) =>
    requireInstance(instanceId) ?? request("PUT", "/dashboard/tracking/settings", payload, undefined, instanceId),
  /** @returns {Promise<ApiTrackingTopicList>} */
  getTrackingTopics: (instanceId) => request("GET", "/dashboard/tracking/topics", undefined, undefined, instanceId),
  /** @returns {Promise<ApiTrackingTopic>} */
  getTrackingTopic: (id, instanceId) =>
    request("GET", `/dashboard/tracking/topics/${encodeURIComponent(id)}`, undefined, undefined, instanceId),
  /** @returns {Promise<ApiTrackingTopic>} */
  createTrackingTopic: (payload, instanceId) =>
    requireInstance(instanceId) ?? request("POST", "/dashboard/tracking/topics", payload, undefined, instanceId),
  /** @returns {Promise<ApiTrackingTopic>} */
  updateTrackingTopic: (id, payload, instanceId) =>
    requireInstance(instanceId) ??
    request("PATCH", `/dashboard/tracking/topics/${encodeURIComponent(id)}`, payload, undefined, instanceId),
  deleteTrackingTopic: (id, instanceId) =>
    requireInstance(instanceId) ??
    request("DELETE", `/dashboard/tracking/topics/${encodeURIComponent(id)}`, undefined, undefined, instanceId),
  /** @returns {Promise<ApiTrackingRun>} */
  runTrackingTopic: (id, instanceId) =>
    requireInstance(instanceId) ??
    request("POST", `/dashboard/tracking/topics/${encodeURIComponent(id)}/runs`, {}, undefined, instanceId),
  /** @returns {Promise<ApiTrackingResultList>} */
  getTrackingResults: (id, { view = "all", page = 1, perPage = 30 } = {}, instanceId) =>
    request("GET", `/dashboard/tracking/topics/${encodeURIComponent(id)}/results?view=${encodeURIComponent(view)}&page=${page}&perPage=${perPage}`, undefined, undefined, instanceId),
  /** @returns {Promise<ApiTrackingRunList>} */
  getTrackingRuns: (id, { page = 1, perPage = 20 } = {}, instanceId) =>
    request("GET", `/dashboard/tracking/topics/${encodeURIComponent(id)}/runs?page=${page}&perPage=${perPage}`, undefined, undefined, instanceId),
  /** @returns {Promise<ApiTrackingPriceList>} */
  getTrackingPrices: (id, instanceId) =>
    request("GET", `/dashboard/tracking/results/${encodeURIComponent(id)}/prices`, undefined, undefined, instanceId),
  /** `payload`: { version, status?, note? }. @returns {Promise<ApiTrackingResult>} */
  annotateTrackingResult: (id, payload, instanceId) =>
    requireInstance(instanceId) ??
    request("PATCH", `/dashboard/tracking/results/${encodeURIComponent(id)}/annotation`, payload, undefined, instanceId),
  updateTrackingResult: (id, state, instanceId) =>
    requireInstance(instanceId) ??
    request("PATCH", `/dashboard/tracking/results/${encodeURIComponent(id)}`, { state }, undefined, instanceId),
  markTrackingSeen: (id, upTo, instanceId) =>
    requireInstance(instanceId) ??
    request("POST", `/dashboard/tracking/topics/${encodeURIComponent(id)}/seen`, { upTo }, undefined, instanceId),
};

export default api;
