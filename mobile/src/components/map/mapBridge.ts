/**
 * Native side of the map WebView bridge (G3, GEO-42).
 *
 * WebView → RN messages are untrusted: `parseMapMessage` accepts only the
 * known schema (version, type, exact keys, coordinates in range, safe ids)
 * and drops everything else. RN → WebView messages are plain JSON data built
 * here; the page validates them again and renders them without HTML.
 */

export const MAP_PROTOCOL_VERSION = 1;
/** Fixed attribution target (GEO-40); opened with Linking, never inside the WebView. */
export const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";
export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";

/** Longest WebView → RN message accepted (the real ones are < 120 chars). */
const MAX_INBOUND_LENGTH = 512;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const MAX_TITLE_LENGTH = 200;

export type MarkerKind = "event" | "point";

export interface LatLon {
  lat: number;
  lon: number;
}

export interface MapMarker extends LatLon {
  kind: MarkerKind;
  id: string;
  title: string;
  color: string;
}

export interface MapLine {
  id: string;
  color: string;
  /** [lat, lon] pairs. */
  coords: Array<[number, number]>;
}

export interface MapSelection {
  kind: MarkerKind;
  id: string;
}

export type MapInboundMessage =
  | { type: "ready" }
  | ({ type: "press" } & LatLon)
  | ({ type: "select" } & MapSelection);

export const isLat = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= -90 && v <= 90;
export const isLon = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= -180 && v <= 180;
export const isSafeId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);

function exactKeys(obj: Record<string, unknown>, keys: string[]): boolean {
  const own = Object.keys(obj);
  return own.length === keys.length && own.every((k) => keys.includes(k));
}

/**
 * Validates a message posted by the map page. Returns null for anything that
 * is not exactly one of the known messages (callers ignore it).
 */
export function parseMapMessage(raw: unknown): MapInboundMessage | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_INBOUND_LENGTH) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return null;
  const m = msg as Record<string, unknown>;
  if (m.v !== MAP_PROTOCOL_VERSION) return null;

  switch (m.type) {
    case "ready":
      return exactKeys(m, ["type", "v"]) ? { type: "ready" } : null;
    case "press":
      if (!exactKeys(m, ["type", "lat", "lon", "v"]) || !isLat(m.lat) || !isLon(m.lon)) return null;
      return { type: "press", lat: m.lat, lon: m.lon };
    case "select":
      if (!exactKeys(m, ["type", "kind", "id", "v"])) return null;
      if ((m.kind !== "event" && m.kind !== "point") || !isSafeId(m.id)) return null;
      return { type: "select", kind: m.kind, id: m.id };
    default:
      return null;
  }
}

/**
 * Navigation guard of the map WebView: the page is an inline document
 * (about:blank) and never navigates. Every other request is refused.
 */
export function shouldStartLoad(request: { url?: unknown }): boolean {
  return request?.url === "about:blank";
}

/**
 * `originWhitelist` of the map WebView. react-native-webview checks it BEFORE
 * `onShouldStartLoadWithRequest` and hands every URL that fails it to
 * `Linking.openURL` (i.e. opens it in another app). A narrow list would
 * therefore let a navigation escape the WebView; routing everything to
 * `shouldStartLoad` (which allows only about:blank) blocks it instead.
 */
export const MAP_ORIGIN_WHITELIST = ["*"];

function cleanTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  // Control characters and bidi overrides are dropped; the page uses textContent.
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, MAX_TITLE_LENGTH);
}

export function safeColor(value: unknown, fallback: string): string {
  return typeof value === "string" && COLOR_PATTERN.test(value) ? value : fallback;
}

/** Marker data for the page; entries with invalid ids or coordinates are left out. */
export function toMapMarker(input: {
  kind: MarkerKind;
  id: unknown;
  lat: unknown;
  lon: unknown;
  title?: unknown;
  color: string;
}): MapMarker | null {
  // Number(null) is 0: a missing coordinate must not become a marker at 0,0.
  const lat = input.lat == null || input.lat === "" ? NaN : Number(input.lat);
  const lon = input.lon == null || input.lon === "" ? NaN : Number(input.lon);
  const id = mapId(input.id);
  if (id === null || !isLat(lat) || !isLon(lon)) return null;
  return { kind: input.kind, id, lat, lon, title: cleanTitle(input.title), color: safeColor(input.color, "#4f46e5") };
}

/** Ids travel as strings (the API serves integers; older types say string). */
export function mapId(value: unknown): string | null {
  const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
  return isSafeId(id) ? id : null;
}

export function viewMessage(center: LatLon, zoom: number): string {
  return JSON.stringify({ v: MAP_PROTOCOL_VERSION, type: "view", lat: center.lat, lon: center.lon, zoom });
}

export function optionsMessage(interactive: boolean, tapToPick: boolean): string {
  return JSON.stringify({ v: MAP_PROTOCOL_VERSION, type: "options", interactive, tapToPick });
}

export function layersMessage(layers: {
  markers: MapMarker[];
  lines: MapLine[];
  picked: LatLon | null;
  selected: MapSelection | null;
}): string {
  return JSON.stringify({
    v: MAP_PROTOCOL_VERSION,
    type: "layers",
    markers: layers.markers.map(({ kind, id, lat, lon, title, color }) => ({ kind, id, lat, lon, title, color })),
    lines: layers.lines.map(({ id, color, coords }) => ({ id, color, coords })),
    picked: layers.picked ? { lat: layers.picked.lat, lon: layers.picked.lon } : null,
    selected: layers.selected ? { kind: layers.selected.kind, id: layers.selected.id } : null,
  });
}
