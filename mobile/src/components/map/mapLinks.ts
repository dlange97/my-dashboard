import { isLat, isLon } from "./mapBridge";

/**
 * "Open in maps" link with coordinates ONLY (K25, GEO-P26): no title, no
 * description, no place name, so nothing about the event reaches the
 * external maps app. Coordinates are numbers formatted with toFixed(6).
 * Returns null for an invalid point or a platform without a maps scheme.
 */
export function buildMapsUrl(lat: unknown, lon: unknown, os: string): string | null {
  const la = Number(lat);
  const lo = Number(lon);
  if (!isLat(la) || !isLon(lo)) return null;
  const point = `${la.toFixed(6)},${lo.toFixed(6)}`;
  if (os === "ios") return `maps:0,0?q=${point}`;
  if (os === "android") return `geo:${point}?q=${point}`;
  return null;
}
