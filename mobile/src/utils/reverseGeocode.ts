import api from "../api/api";
import {
  MAX_GEOCODE_PAUSE_S,
  REVERSE_BUDGET_MS,
  isReverseGeocodingPaused,
  pauseReverseGeocoding,
  toGeocodePlace,
} from "./geocoding";
import { isLat, isLon } from "../components/map/mapBridge";

/**
 * Name of the place at a tapped point, through our proxy (GEO-29). Resolves to
 * null (the caller falls back to coordinates) when nothing is near, when the
 * lookup takes longer than 2.5 s, or on any error; never retries by itself.
 * 429/503 pause further lookups for Retry-After; geocoding_disabled for the maximum pause (5 min).
 */
export async function reverseGeocodeName(
  lat: number,
  lon: number,
  options: { lang?: "pl" | "en"; budgetMs?: number } = {},
): Promise<string | null> {
  if (!isLat(lat) || !isLon(lon) || isReverseGeocodingPaused()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.budgetMs ?? REVERSE_BUDGET_MS);
  try {
    const data = await api.geocodeReverse(
      options.lang ? { lat, lon, lang: options.lang } : { lat, lon },
      controller.signal,
    );
    if (controller.signal.aborted) return null;
    return toGeocodePlace((data as { item?: unknown } | null)?.item)?.displayName ?? null;
  } catch (err: unknown) {
    const e = err as { status?: number; code?: string | null; retryAfter?: unknown };
    if (e?.status === 503 && e.code === "geocoding_disabled") pauseReverseGeocoding(MAX_GEOCODE_PAUSE_S);
    else if (e?.status === 429 || e?.status === 503) pauseReverseGeocoding(e.retryAfter);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
