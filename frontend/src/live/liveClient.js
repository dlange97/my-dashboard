// The web/desktop side of the live connection: how a subscriber token is obtained and where the hub is.
// - Web: POST /auth/live/token sets the httpOnly hub cookie; JS never sees a token. The stream is a same-origin
//   fetch with credentials "include".
// - Desktop (Tauri, token client): the same request with X-Client-Type: desktop and the access bearer (the
//   existing session transport, src/platform/desktop/session.js) returns the hub token in the body. It is kept
//   only in this closure and sent as `Authorization: Bearer` to the hub (SR-L47): never in a URL, a log,
//   localStorage or sessionStorage.
// The hub is always under the API origin (SR-L43): a hubUrl pointing elsewhere is refused, so CSP stays as is.
import { LiveConnection } from "@mydashboard/sync-core";
import api, { apiBaseUrl, isTokenClient } from "../api/api";

export const HUB_PATH = "/.well-known/mercure";
/** Server TTL of a subscriber token (SR-L04); a skewed client clock never makes a token look longer-lived. */
export const LIVE_TOKEN_TTL_MS = 600_000;

function originOf(base, location) {
  if (base) {
    try {
      return new URL(base).origin;
    } catch {
      return null;
    }
  }
  return location?.origin ?? null;
}

/**
 * The hub URL to use for `hubUrl` of the token response, or null when it is not the hub under the API origin.
 * Accepts the relative path (the contract's value) or the same URL written absolutely.
 */
export function resolveHubUrl(hubUrl, base = apiBaseUrl(), location = typeof window !== "undefined" ? window.location : undefined) {
  if (typeof hubUrl !== "string" || hubUrl === "") return null;
  if (hubUrl === HUB_PATH) return `${base}${HUB_PATH}`;
  const origin = originOf(base, location);
  if (!origin) return null;
  let parsed;
  try {
    parsed = new URL(hubUrl);
  } catch {
    return null;
  }
  if (parsed.origin !== origin || parsed.pathname !== HUB_PATH || parsed.search !== "" || parsed.hash !== "" || parsed.username || parsed.password) {
    return null;
  }
  return `${base || origin}${HUB_PATH}`;
}

/** Local expiry: the server's expiresAt, but never later than a fresh token's TTL from now (clock skew). */
export function localExpiry(expiresAt, now = Date.now()) {
  const parsed = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
  const ttl = Number.isFinite(parsed) ? parsed - now : LIVE_TOKEN_TTL_MS;
  return now + (ttl > 0 && ttl <= LIVE_TOKEN_TTL_MS ? ttl : LIVE_TOKEN_TTL_MS);
}

/** A failure the connection understands ({ status, retryAfter }), with no response body or token in it. */
function tokenFailure(error) {
  const failure = new Error("live token unavailable");
  failure.status = typeof error?.status === "number" ? error.status : 0;
  failure.retryAfter = typeof error?.retryAfter === "number" ? error.retryAfter : null;
  return failure;
}

/**
 * `issueToken` for LiveConnection. Throws `{ status: 0 }` for a malformed answer (backoff), the ApiError's
 * status otherwise (401 = the session path of api.js has already run, the connection stops).
 */
export function createTokenIssuer({ getLiveToken = api.getLiveToken, tokenClient = isTokenClient, base = apiBaseUrl, now = () => Date.now() } = {}) {
  return async function issueToken() {
    let data;
    try {
      data = await getLiveToken();
    } catch (error) {
      throw tokenFailure(error);
    }
    const hubUrl = resolveHubUrl(data?.hubUrl, base());
    if (!hubUrl || !Array.isArray(data?.topics)) throw tokenFailure(null);
    const expiresAtMs = localExpiry(data?.expiresAt, now());
    if (tokenClient()) {
      const token = typeof data?.token === "string" && /^[A-Za-z0-9._-]+$/.test(data.token) ? data.token : null;
      if (!token) throw tokenFailure(null);
      return { hubUrl, topics: data.topics, expiresAtMs, headers: { Authorization: `Bearer ${token}` }, credentials: "omit" };
    }
    // Web: a token in the body would be a contract violation; it is ignored, never kept.
    return { hubUrl, topics: data.topics, expiresAtMs, credentials: "include" };
  };
}

/** The browser/webview fetch, bound (a detached `fetch` throws "Illegal invocation" in some engines). */
function hostFetch(url, init) {
  return globalThis.fetch(url, init);
}

export function createLiveConnection({ onEnvelope, onStatus, onRejected, fetchImpl = hostFetch, issueToken = createTokenIssuer(), ...rest }) {
  return new LiveConnection({ fetch: fetchImpl, issueToken, onEnvelope, onStatus, onRejected, ...rest });
}
