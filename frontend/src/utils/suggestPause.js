/**
 * Pause of category hints after a 429 (Retry-After). Lives at module level so
 * closing and reopening the product form (a new hook instance) does not lift
 * it; it is reset together with the query cache on logout / instance switch.
 */
export const DEFAULT_RATE_LIMIT_PAUSE_S = 30;
export const MAX_RATE_LIMIT_PAUSE_S = 120;

let suggestPausedUntil = 0;

export const getSuggestPausedUntil = () => suggestPausedUntil;

/** Extends (never shortens) the pause; `retryAfter` in seconds, capped at 120 s. */
export function pauseSuggestions(retryAfter, from = Date.now()) {
  const seconds = Math.min(Number(retryAfter) > 0 ? Number(retryAfter) : DEFAULT_RATE_LIMIT_PAUSE_S, MAX_RATE_LIMIT_PAUSE_S);
  suggestPausedUntil = Math.max(suggestPausedUntil, from + seconds * 1000);
  return suggestPausedUntil;
}

export function resetSuggestPause() {
  suggestPausedUntil = 0;
}
