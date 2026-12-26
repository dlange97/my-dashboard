// The phone side of the live connection: a token client like the desktop. POST /auth/live/token (Bearer +
// X-Client-Type through the API client) returns the hub token in the body; it lives only in this process's
// memory and travels only in the `Authorization` header (SR-L47, SR-L48): never in a URL, log or storage.
// The stream is `expo/fetch` (no extra dependency, PoC P7) with `redirect: "error"` (L2W-06).
import { fetch as expoFetch } from "expo/fetch";
import { LiveConnection } from "@mydashboard/sync-core";
import type { LiveConnectionOptions, LiveFetchInit, LiveFetchResponse, LiveToken } from "@mydashboard/sync-core";
import api, { apiBaseUrl } from "../api/api";
import { getSession } from "../api/session";

export const HUB_PATH = "/.well-known/mercure";
/** Server TTL of a subscriber token (SR-L04). */
export const LIVE_TOKEN_TTL_MS = 600_000;

/** Only the hub under the API origin (SR-L43): the relative path of the contract, or that origin written out. */
export function resolveHubUrl(hubUrl: unknown, base: string = apiBaseUrl()): string | null {
  if (!base) return null;
  if (hubUrl === HUB_PATH) return `${base}${HUB_PATH}`;
  const origin = /^https?:\/\/[^/?#]+/i.exec(base)?.[0];
  return origin && hubUrl === `${origin}${HUB_PATH}` ? `${base}${HUB_PATH}` : null;
}

/** The server's expiry, never later than a fresh token's TTL from now (clock skew). */
export function localExpiry(expiresAt: unknown, now = Date.now()): number {
  const ttl = typeof expiresAt === "string" ? Date.parse(expiresAt) - now : NaN;
  return now + (ttl > 0 && ttl <= LIVE_TOKEN_TTL_MS ? ttl : LIVE_TOKEN_TTL_MS);
}

/** Carries nothing of the response: no body, no token. */
function tokenFailure(status: number, retryAfter: number | null = null): Error {
  return Object.assign(new Error("live token unavailable"), { status, retryAfter });
}

export async function issueLiveToken(): Promise<LiveToken> {
  let data;
  try {
    data = await api.getLiveToken();
  } catch (error) {
    const { status, retryAfter } = (error ?? {}) as { status?: number; retryAfter?: number | null };
    // A 401 while the session still has a refresh token is a refresh that could not run yet (offline, 429):
    // retry with backoff. A really ended session is closed by AuthContext (stopLive).
    const ended = status === 401 && !getSession().refreshToken;
    throw tokenFailure(ended || status !== 401 ? (status ?? 0) : 0, retryAfter ?? null);
  }
  const hubUrl = resolveHubUrl(data?.hubUrl);
  const token = typeof data?.token === "string" && /^[A-Za-z0-9._-]+$/.test(data.token) ? data.token : null;
  if (!hubUrl || !token || !Array.isArray(data.topics)) throw tokenFailure(0);
  return {
    hubUrl,
    topics: data.topics,
    expiresAtMs: localExpiry(data.expiresAt),
    headers: { Authorization: `Bearer ${token}` },
    credentials: "omit",
  };
}

function streamFetch(url: string, init: LiveFetchInit): Promise<LiveFetchResponse> {
  return expoFetch(url, {
    method: init.method,
    headers: init.headers,
    signal: init.signal as never,
    credentials: "omit",
    redirect: "error",
  });
}

export function createLiveConnection(
  handlers: Pick<LiveConnectionOptions, "onEnvelope" | "onStatus"> & Partial<LiveConnectionOptions>,
): LiveConnection {
  return new LiveConnection({ fetch: streamFetch, issueToken: issueLiveToken, ...handlers });
}
