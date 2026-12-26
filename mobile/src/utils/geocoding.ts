/**
 * Client rules for the geocoding proxy (G3, K22/K23, GEO-P10…P13, GEO-25/27).
 * All geocoding goes through our server (`/events/geocode/*`); the app never
 * talks to a geocoder directly.
 */
import { OSM_ATTRIBUTION, OSM_COPYRIGHT_URL, isLat, isLon } from "../components/map/mapBridge";

/** Server limit after G1-fix; the client trims to it before sending. */
export const GEOCODE_MAX_QUERY = 100;
export const GEOCODE_MIN_QUERY = 3;
export const GEOCODE_DEBOUNCE_MS = 300;
/** Hard client limit per field (GEO-P12). */
export const GEOCODE_MAX_PER_MINUTE = 30;
export const GEOCODE_CACHE_SIZE = 20;
export const DEFAULT_GEOCODE_PAUSE_S = 30;
/** Retry-After is honoured, but a broken header cannot freeze the field for long (same cap as web). */
export const MAX_GEOCODE_PAUSE_S = 300;
/** Budget of the reverse lookup after a tap; coordinates are used when it runs out. */
export const REVERSE_BUDGET_MS = 2500;

/** Server limit of `location.display_name`, in code points. */
export const MAX_DISPLAY_NAME = 255;
const MAX_ITEMS = 5;
const TYPE_PATTERN = /^[a-z_]{1,32}$/;
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const LINE_BREAKS = /[\t\n\r\u0085\u2028\u2029]+/g;
// Private use and specials: removed from saved names, like `\p{C}` on web.
const OTHER_UNSAFE = /[\ue000-\uf8ff\ufff0-\uffff]/g;
const ALLOWED_ATTRIBUTION_URLS = new Set([OSM_COPYRIGHT_URL, "https://openstreetmap.org/copyright"]);

/**
 * NFC, without control/bidi characters, whitespace collapsed, trimmed and cut
 * to the server limit. This exact string is what is sent and cached.
 */
export function normalizeGeocodeQuery(text: string): string {
  const cleaned = String(text ?? "")
    .normalize("NFC")
    .replace(UNSAFE_TEXT, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cutCodePoints(cleaned, GEOCODE_MAX_QUERY).trim();
}

/**
 * Cuts by code points (never inside a surrogate pair), drops lone surrogates
 * and keeps at most `max` code points.
 */
export function cutCodePoints(text: string, max: number): string {
  return Array.from(text)
    .filter((ch) => !(ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff))
    .slice(0, max)
    .join("");
}

/** At least 3 characters, 2 of them letters or digits (the server rejects less). */
export function isSearchableQuery(normalized: string): boolean {
  const length = Array.from(normalized).length; // code points, like the server
  if (length < GEOCODE_MIN_QUERY || length > GEOCODE_MAX_QUERY) return false;
  // Latin (incl. Polish), Greek and Cyrillic letters and digits; no \p{} so it
  // does not depend on the JS engine's Unicode property support.
  const alnum = normalized.match(/[0-9A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/g);
  return (alnum?.length ?? 0) >= 2;
}

export interface GeocodePlace {
  lat: number;
  lon: number;
  displayName: string;
  type: string | null;
}

export interface GeocodeAttribution {
  text: string;
  url: string;
}

export const DEFAULT_GEOCODE_ATTRIBUTION: GeocodeAttribution = {
  text: `${OSM_ATTRIBUTION} (ODbL)`,
  url: OSM_COPYRIGHT_URL,
};

/**
 * `display_name` safe to save and show (equivalent of web `cleanDisplayName`):
 * NFC, line breaks as spaces, no control/bidi/private-use characters or lone
 * surrogates, at most 255 code points; `null` when nothing is left.
 */
export function cleanDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .normalize("NFC")
    .replace(LINE_BREAKS, " ")
    .replace(UNSAFE_TEXT, "")
    .replace(OTHER_UNSAFE, "")
    .replace(/\s+/g, " ")
    .trim();
  const cut = cutCodePoints(text, MAX_DISPLAY_NAME).trim();
  return cut === "" ? null : cut;
}

/** Defence in depth on top of the server normalisation (GEO-25): invalid items are dropped. */
export function toGeocodePlace(value: unknown): GeocodePlace | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const lat = typeof v.lat === "number" ? v.lat : NaN;
  const lon = typeof v.lon === "number" ? v.lon : NaN;
  const displayName = cleanDisplayName(v.displayName);
  if (!isLat(lat) || !isLon(lon) || !displayName) return null;
  const type = typeof v.type === "string" && TYPE_PATTERN.test(v.type) ? v.type : null;
  return { lat, lon, displayName, type };
}

export function parseGeocodeItems(data: unknown): GeocodePlace[] {
  const items = (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const out: GeocodePlace[] = [];
  for (const item of items) {
    const place = toGeocodePlace(item);
    if (place) out.push(place);
    if (out.length === MAX_ITEMS) break;
  }
  return out;
}

/** Attribution from the server; its link is used only if it is one of the known OSM pages. */
export function parseGeocodeAttribution(data: unknown): GeocodeAttribution {
  const d = (data ?? {}) as { attribution?: unknown; attributionUrl?: unknown };
  const text = cleanDisplayName(d.attribution)?.slice(0, 120) ?? DEFAULT_GEOCODE_ATTRIBUTION.text;
  const url = typeof d.attributionUrl === "string" && ALLOWED_ATTRIBUTION_URLS.has(d.attributionUrl)
    ? d.attributionUrl
    : OSM_COPYRIGHT_URL;
  return { text, url };
}

/** Seconds to pause after a 429/503, from Retry-After (default 30 s, max 5 min). */
export function geocodePauseSeconds(retryAfter: unknown): number {
  const requested = Number(retryAfter);
  const seconds = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_GEOCODE_PAUSE_S;
  return Math.min(Math.ceil(seconds), MAX_GEOCODE_PAUSE_S);
}

export const formatCoords = (lat: number, lon: number): string => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;

// ── Reverse pause (module level: a closed and reopened form keeps it) ──

let reversePausedUntil = 0;

export function pauseReverseGeocoding(retryAfter: unknown, from: number = Date.now()): void {
  reversePausedUntil = Math.max(reversePausedUntil, from + geocodePauseSeconds(retryAfter) * 1000);
}

export const isReverseGeocodingPaused = (now: number = Date.now()): boolean => now < reversePausedUntil;

export function resetGeocodingPause(): void {
  reversePausedUntil = 0;
}
