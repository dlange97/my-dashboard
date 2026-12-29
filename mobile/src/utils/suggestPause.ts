/**
 * Pause of category hints after a 429 (Retry-After). Module level on purpose:
 * closing and reopening the product form (a new hook instance) must not lift
 * it. Reset on logout and when the instance changes (see api/session.ts).
 */
export const DEFAULT_RATE_LIMIT_PAUSE_S = 30;
export const MAX_RATE_LIMIT_PAUSE_S = 120;

let suggestPausedUntil = 0;

export const getSuggestPausedUntil = (): number => suggestPausedUntil;

/** Extends (never shortens) the pause; `retryAfter` in seconds, capped at 120 s. */
export function pauseSuggestions(retryAfter: unknown, from: number = Date.now()): number {
  const requested = Number(retryAfter);
  const seconds = Math.min(Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_RATE_LIMIT_PAUSE_S, MAX_RATE_LIMIT_PAUSE_S);
  suggestPausedUntil = Math.max(suggestPausedUntil, from + seconds * 1000);
  return suggestPausedUntil;
}

export function resetSuggestPause(): void {
  suggestPausedUntil = 0;
}
