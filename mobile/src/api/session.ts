/**
 * In-memory session state backed by SecureStore (contract K1, mobile).
 *
 * SecureStore is read once (`hydrateSession`); afterwards every request reads
 * tokens from memory. Writes go to both memory and SecureStore.
 */
import * as SecureStore from 'expo-secure-store';
import { resetSuggestPause } from '../utils/suggestPause';
import { resetGeocodingPause } from '../utils/geocoding';

export const TOKEN_KEY = 'dashboard_token';
export const REFRESH_TOKEN_KEY = 'dashboard_refresh_token';
export const INSTANCE_KEY = 'dashboard_instance_id';

export interface SessionSnapshot {
  accessToken: string | null;
  refreshToken: string | null;
  instanceId: string | null;
}

const EMPTY: SessionSnapshot = {
  accessToken: null,
  refreshToken: null,
  instanceId: null,
};

let state: SessionSnapshot = { ...EMPTY };
let hydration: Promise<void> | null = null;

// L3-02: changes with every sign-in and sign-out. Work started in an older epoch (a refresh in flight,
// a late 401) must not write tokens, end the session or be retried with another session's token.
let epoch = 0;

export function sessionEpoch(): number {
  return epoch;
}

/** Cuts off the current session's work at once, before its tokens are removed. */
export function bumpSessionEpoch(): void {
  epoch += 1;
}

// L2W-02: pause between refresh attempts after a transient failure (408, 429, 5xx, network).
const REFRESH_BACKOFF_MAX_MS = 60_000;
const REFRESH_RETRY_AFTER_MAX_MS = 15 * 60_000;
let refreshNotBefore = 0;
let refreshFailures = 0;

function resetRefreshPause(): void {
  refreshNotBefore = 0;
  refreshFailures = 0;
}

export function refreshPaused(nowMs = Date.now()): boolean {
  return nowMs < refreshNotBefore;
}

/** Full jitter 1 s to 60 s; a Retry-After (seconds) is a floor, capped at 15 min. */
export function noteRefreshFailure(retryAfter: unknown, nowMs = Date.now(), random = Math.random): void {
  const ceiling = Math.min(REFRESH_BACKOFF_MAX_MS, 1000 * 2 ** Math.min(refreshFailures, 16));
  refreshFailures += 1;
  const seconds = Number(retryAfter);
  const floor = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, REFRESH_RETRY_AFTER_MAX_MS) : 0;
  refreshNotBefore = nowMs + Math.max(floor, Math.floor(random() * ceiling));
}

async function writeOrDelete(key: string, value: string | null): Promise<void> {
  if (value) {
    await SecureStore.setItemAsync(key, value);
  } else {
    await SecureStore.deleteItemAsync(key);
  }
}

/** Loads tokens from SecureStore once; later calls return the memory copy. */
export async function hydrateSession(): Promise<SessionSnapshot> {
  if (!hydration) {
    hydration = (async () => {
      const [accessToken, refreshToken, instanceId] = await Promise.all([
        SecureStore.getItemAsync(TOKEN_KEY),
        SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
        SecureStore.getItemAsync(INSTANCE_KEY),
      ]);
      state = {
        // Values written before hydration finished win over stored ones.
        accessToken: state.accessToken ?? accessToken,
        refreshToken: state.refreshToken ?? refreshToken,
        instanceId: state.instanceId ?? instanceId,
      };
    })();
  }
  await hydration;
  return { ...state };
}

export function getSession(): SessionSnapshot {
  return { ...state };
}

/** Stores a new access token and, when given, a new (rotated) refresh token. */
export async function setTokens(
  accessToken: string,
  refreshToken?: string | null,
): Promise<void> {
  state.accessToken = accessToken;
  resetRefreshPause();
  const writes = [writeOrDelete(TOKEN_KEY, accessToken)];
  if (refreshToken !== undefined) {
    state.refreshToken = refreshToken;
    writes.push(writeOrDelete(REFRESH_TOKEN_KEY, refreshToken));
  }
  await Promise.all(writes);
}

/** Sign-in: a new epoch, then the new tokens. `setTokens` alone is a rotation within the same session. */
export async function startSession(accessToken: string, refreshToken: string | null): Promise<void> {
  bumpSessionEpoch();
  await setTokens(accessToken, refreshToken);
}

export async function setInstanceId(instanceId: string | null): Promise<void> {
  if (state.instanceId !== instanceId) {
    resetSuggestPause();
    resetGeocodingPause();
  }
  state.instanceId = instanceId;
  await writeOrDelete(INSTANCE_KEY, instanceId);
}

export async function clearSession(): Promise<void> {
  bumpSessionEpoch();
  resetSuggestPause();
  resetGeocodingPause();
  resetRefreshPause();
  state = { ...EMPTY };
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.deleteItemAsync(INSTANCE_KEY),
  ]);
}

function decodePayload(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`;
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

/**
 * True when the JWT is malformed or expires within `skewSeconds`.
 * A token without `exp` is treated as not expired (the server decides).
 */
export function isTokenExpired(
  token: string | null,
  skewSeconds = 30,
  nowMs = Date.now(),
): boolean {
  if (!token) return true;
  const claims = decodePayload(token);
  if (!claims) return true;
  const exp = claims.exp;
  if (typeof exp !== 'number') return false;
  return exp * 1000 <= nowMs + skewSeconds * 1000;
}

/** Test helper: forget the in-memory state and the hydration promise. */
export function __resetSessionForTests(): void {
  state = { ...EMPTY };
  hydration = null;
  bumpSessionEpoch();
  resetRefreshPause();
}

/**
 * C37: id of the user the current access token was issued to (`id` claim), or null. The token comes from the
 * server (login / refresh), so this is the verified identity, unlike the cached profile in AsyncStorage.
 */
export function sessionUserId(): string | null {
  const token = state.accessToken;
  if (!token) return null;
  const id = decodePayload(token)?.id;
  return typeof id === 'string' && id ? id : null;
}

/** Session TTL of the current token (`sessionTtlSeconds` claim) in ms, or null: retention of the offline store (C38). */
export function sessionTtlMs(): number | null {
  const token = state.accessToken;
  if (!token) return null;
  const ttl = decodePayload(token)?.sessionTtlSeconds;
  return typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0 ? ttl * 1000 : null;
}
