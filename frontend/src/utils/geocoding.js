/**
 * G2: client-side hygiene for geocoding through our proxy (/events/geocode/*).
 * Mirrors the server TextNormalizer (GEO-25, GEO-P09): NFC, line breaks and tabs become spaces, every
 * `\p{C}` code point (controls, bidi overrides, zero-width, private use, unassigned) is removed, white
 * space is collapsed and the text is cut on a code point boundary. Pure functions, no React: candidates
 * for sharing with mobile (G3).
 */

/** Client limit of the search text (G1-fix: `q` up to 100 characters). */
export const GEOCODE_QUERY_MAX = 100;
/** GEO-P10: at least 3 characters, of which at least 2 letters or digits. */
export const GEOCODE_QUERY_MIN = 3;
export const GEOCODE_QUERY_MIN_ALNUM = 2;
/** Event `location.display_name` limit of the API (GEO-28): longer or with controls is a 422. */
export const DISPLAY_NAME_MAX = 255;

export const DEFAULT_ATTRIBUTION = "© OpenStreetMap contributors, ODbL";
export const DEFAULT_ATTRIBUTION_URL = "https://www.openstreetmap.org/copyright";

const LINE_BREAKS = /[\t\n\r\u0085\u2028\u2029]+/g;
const OTHER = /\p{C}+/gu;
const SPACES = /[\s\u00A0\u2000-\u200A\u202F\u205F\u3000]+/g;
const TYPE_PATTERN = /^[a-z_]{1,32}$/;

function cutCodePoints(text, max) {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join("").trimEnd() : text;
}

/** NFC, no control/format characters, single spaces, trimmed, at most `max` code points. */
export function cleanGeoText(value, max) {
  if (value === null || value === undefined) return "";
  const text = String(value)
    .normalize("NFC")
    .replace(LINE_BREAKS, " ")
    .replace(OTHER, "")
    .replace(SPACES, " ")
    .trim();
  return cutCodePoints(text, max);
}

/** Text sent as `q`: cleaned and cut to GEOCODE_QUERY_MAX. */
export const normalizeGeocodeQuery = (value) => cleanGeoText(value, GEOCODE_QUERY_MAX);

/** GEO-P10: worth a request (≥ 3 characters, ≥ 2 letters or digits). Expects a normalized query. */
export function isSearchableQuery(query) {
  if (Array.from(query).length < GEOCODE_QUERY_MIN) return false;
  return (query.match(/[\p{L}\p{N}]/gu) ?? []).length >= GEOCODE_QUERY_MIN_ALNUM;
}

/** `display_name` safe to save (≤ 255, no control characters or line breaks); `null` when empty. */
export function cleanDisplayName(value) {
  const text = cleanGeoText(value, DISPLAY_NAME_MAX);
  return text === "" ? null : text;
}

function coordinate(value, bound) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= -bound && number <= bound ? number : null;
}

/** One proxy item `{lat, lon, displayName, type}` checked again on the client (untrusted text), or null. */
export function sanitizeGeocodeItem(item) {
  if (!item || typeof item !== "object") return null;
  const lat = coordinate(item.lat, 90);
  const lon = coordinate(item.lon, 180);
  const displayName = typeof item.displayName === "string" ? cleanDisplayName(item.displayName) : null;
  if (lat === null || lon === null || !displayName) return null;
  const type = typeof item.type === "string" && TYPE_PATTERN.test(item.type) ? item.type : null;
  return { lat, lon, displayName, type };
}

/** Up to 5 valid items of a search response. */
export function sanitizeGeocodeItems(items) {
  if (!Array.isArray(items)) return [];
  return items.map(sanitizeGeocodeItem).filter(Boolean).slice(0, 5);
}

/**
 * Attribution link of the proxy: only `https` on openstreetmap.org (or its subdomains) is used as an
 * href, anything else falls back to the fixed copyright page (no javascript:, data: or foreign hosts).
 */
export function safeAttributionUrl(value) {
  try {
    const url = new URL(String(value ?? ""));
    const host = url.hostname.toLowerCase();
    const allowedHost = host === "openstreetmap.org" || host.endsWith(".openstreetmap.org");
    if (url.protocol === "https:" && allowedHost && !url.username && !url.password && !url.port) return url.href;
  } catch {
    // fall through
  }
  return DEFAULT_ATTRIBUTION_URL;
}

/** Attribution text of the proxy as plain text (≤ 120 characters) or the ODbL default. */
export function safeAttributionText(value) {
  return cleanGeoText(typeof value === "string" ? value : "", 120) || DEFAULT_ATTRIBUTION;
}

/** UI locale → `lang` of the proxy (enum pl/en). */
export const geocodeLang = (locale) => (String(locale ?? "").toLowerCase().startsWith("en") ? "en" : "pl");
