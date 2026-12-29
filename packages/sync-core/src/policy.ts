// Local data lifecycle: forced logout (P5/D8, SR-C36) and local expiry (SR-C38).

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Upper bound of offline work: refresh token TTL (K1). */
export const MAX_OFFLINE_MS = 30 * DAY_MS;
/**
 * Tolerance for the device clock. A clock set back by more than this cannot stretch a local validity (SR-C38)
 * or a kept queue (SR-C36); a `refresh_missing` counts as expiry only from `refreshExpiresAt - CLOCK_SKEW_MS`.
 */
export const CLOCK_SKEW_MS = 60 * 60 * 1000;

/** `code` of a 401 from the refresh endpoint (W10, SR-C27f). Unknown values are treated as the strictest case. */
export const SESSION_END_CODES = Object.freeze({
  REFRESH_MISSING: "refresh_missing",
  REFRESH_EXPIRED: "refresh_expired",
  REFRESH_INVALID: "refresh_invalid",
  REFRESH_REVOKED: "refresh_revoked",
  REFRESH_REUSED: "refresh_reused",
  ACCOUNT_INACTIVE: "account_inactive",
  CLIENT_TYPE_MISMATCH: "client_type_mismatch",
  /** Not a server code: the refresh could not reach the server (network). */
  TRANSIENT: "transient",
});

/**
 * - `none`: nothing is deleted (network trouble, C41).
 * - `keep_queue`: only the encrypted queue stays (no copy of data), max 30 days from its oldest op.
 * - `wipe_all`: copy, queue, meta and keys of the user go now; only a count of lost changes may remain.
 */
export type SessionEndAction = "none" | "keep_queue" | "wipe_all";

/**
 * How the client holds its refresh token:
 * - `web`: httpOnly cookie (Max-Age = TTL). A missing cookie MAY be its natural expiry;
 * - `token`: mobile / desktop keep it in the OS keychain. A missing token is never an expiry
 *   (lost token, client bug, mixed transport), so it is never a reason to keep anything.
 */
export type ClientType = "web" | "token";

export interface SessionEndOptions {
  /** "This is my device" opt-in (SR-C33). Without it nothing durable may stay. */
  persistentAllowed: boolean;
  clientType: ClientType;
  /** Web: absolute expiry of the refresh token (ms since epoch) from the last login / refresh response. */
  refreshExpiresAt?: number | null;
  /** Device time (ms since epoch); required to judge `refresh_missing` on the web. */
  now?: number;
}

/** Web only: the cookie is missing because it really expired (with the clock tolerance). Unknown expiry = no. */
function missingMeansExpiry({ clientType, refreshExpiresAt, now }: SessionEndOptions): boolean {
  if (clientType !== "web") return false;
  if (typeof refreshExpiresAt !== "number" || !Number.isFinite(refreshExpiresAt)) return false;
  if (typeof now !== "number" || !Number.isFinite(now)) return false;
  return now >= refreshExpiresAt - CLOCK_SKEW_MS;
}

export function sessionEndAction(code: string | null | undefined, options: SessionEndOptions): SessionEndAction {
  const { persistentAllowed } = options;
  switch (code) {
    case SESSION_END_CODES.TRANSIENT:
      return "none";
    // Plain expiry after up to 30 days without contact, verified by the server.
    case SESSION_END_CODES.REFRESH_EXPIRED:
      return persistentAllowed ? "keep_queue" : "wipe_all";
    // S02: only a web cookie that is gone at (or after) its known expiry is the same field case. A cookie that
    // vanished earlier (cleared by a security 401 whose wipe did not finish, by the user, an extension) and
    // every token client: wipe.
    case SESSION_END_CODES.REFRESH_MISSING:
      return persistentAllowed && missingMeansExpiry(options) ? "keep_queue" : "wipe_all";
    // Security decisions (lost device, token theft, deactivation, transport mix), invalid tokens, anything unknown.
    case SESSION_END_CODES.REFRESH_INVALID:
    case SESSION_END_CODES.REFRESH_REVOKED:
    case SESSION_END_CODES.REFRESH_REUSED:
    case SESSION_END_CODES.ACCOUNT_INACTIVE:
    case SESSION_END_CODES.CLIENT_TYPE_MISMATCH:
    default:
      return "wipe_all";
  }
}

/**
 * Clock guard (N2): `highWater` = the highest device time ever recorded for the scope (encrypted meta,
 * enforceRetention). A clock set back or stopped after that point does not move "now" back.
 */
export interface ClockGuard {
  highWater?: number | null;
  /** When the queue was kept (forced logout). The window starts at the EARLIER of this and the oldest op. */
  keptSince?: number | null;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** max(now, highWater): the clock can stop, it cannot go back. */
export function effectiveNow(now: number, highWater?: number | null): number {
  return finite(highWater) ? Math.max(now, highWater) : now;
}

/**
 * SR-C36: a queue kept after expiry lives at most 30 days from its OLDEST operation (or from queueKeptSince,
 * whichever is earlier). A clock set back by more than CLOCK_SKEW_MS before that reference expires it too (I3),
 * and "now" never goes below the recorded high-water mark (N2).
 */
export function keptQueueExpired(oldestEnqueuedAt: number | null, now: number, maxAgeMs = MAX_OFFLINE_MS, guard: ClockGuard = {}): boolean {
  if (oldestEnqueuedAt === null) return false;
  const reference = finite(guard.keptSince) ? Math.min(oldestEnqueuedAt, guard.keptSince) : oldestEnqueuedAt;
  if (now < reference - CLOCK_SKEW_MS) return true;
  return effectiveNow(now, guard.highWater) - reference > maxAgeMs;
}

/** SR-C38: local copy validity = min(30 days, session TTL known from the last refresh). */
export function localValidityMs(sessionTtlMs?: number | null): number {
  if (typeof sessionTtlMs === "number" && Number.isFinite(sessionTtlMs) && sessionTtlMs > 0) {
    return Math.min(MAX_OFFLINE_MS, sessionTtlMs);
  }
  return MAX_OFFLINE_MS;
}

/**
 * True when the local copy must be deleted and the offline start blocked until sign-in.
 * A copy that never synced counts from when it was created (`createdAt`). A clock set far back
 * (more than CLOCK_SKEW_MS before the reference) cannot be used to stretch the validity: the copy expires.
 * `highWater` (N2): "now" never goes below the highest time recorded for the scope.
 */
export function localCopyExpired(
  {
    lastSyncAt,
    createdAt,
    sessionTtlMs,
    highWater,
  }: { lastSyncAt?: number | null; createdAt?: number | null; sessionTtlMs?: number | null; highWater?: number | null },
  now: number,
): boolean {
  const reference = lastSyncAt ?? createdAt ?? null;
  if (reference === null) return false;
  if (now < reference - CLOCK_SKEW_MS) return true;
  return effectiveNow(now, highWater) - reference > localValidityMs(sessionTtlMs);
}
