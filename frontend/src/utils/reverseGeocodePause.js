/**
 * Pause of reverse geocoding on the map after 429 / 503 (G2, GEO-29). Module level so it outlives the map
 * component; reset with the query cache on logout and instance switch (G2-fix, G23-05), because another
 * session or instance may have geocoding enabled.
 */
const DEFAULT_PAUSE_S = 30;
const MAX_PAUSE_S = 300;

let pausedUntil = 0;

export const isReverseGeocodePaused = (now = Date.now()) => pausedUntil > now;

/** `geocoding_disabled`: paused until the session or instance changes. */
export function disableReverseGeocode() {
  pausedUntil = Infinity;
}

/** 429 / geocoding_unavailable: paused for Retry-After seconds (default 30, at most 300). */
export function pauseReverseGeocode(retryAfter, now = Date.now()) {
  const seconds = Number(retryAfter) > 0 ? Math.min(Number(retryAfter), MAX_PAUSE_S) : DEFAULT_PAUSE_S;
  pausedUntil = Math.max(pausedUntil, now + seconds * 1000);
}

export function resetReverseGeocodePause() {
  pausedUntil = 0;
}
