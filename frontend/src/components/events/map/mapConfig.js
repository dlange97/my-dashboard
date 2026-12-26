import L from "leaflet";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import api from "../../../api/api";
import { sanitizeGeocodeItem } from "../../../utils/geocoding";
import { disableReverseGeocode, isReverseGeocodePaused, pauseReverseGeocode } from "../../../utils/reverseGeocodePause";

delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

export const POLAND_CENTER = [52.0, 19.0];
export const POLAND_ZOOM = 6;
export const DEFAULT_ROUTE_COLOR = "#6366f1";
/** Narrow screens: the side panel becomes a bottom sheet (F8). */
export const NARROW_QUERY = "(max-width: 768px)";

export const MAP_LAYERS = {
  osm: {
    name: "OpenStreetMap",
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  satellite: {
    name: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: '&copy; <a href="https://www.esri.com/">Esri</a>',
  },
  topo: {
    name: "Topographic",
    url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
    attribution: '&copy; <a href="https://opentopomap.org/">OpenTopoMap</a>',
  },
};

export const DEFAULT_STATUS_FILTERS = { upcoming: true, today: true, past: false };
export const EVENT_STATUSES = ["upcoming", "today", "past"];

/** null, undefined, "" and booleans are "no coordinate" (a location typed by hand has lat/lon null). */
export const toNumber = (value) =>
  value === null || value === undefined || value === "" || typeof value === "boolean" ? NaN : Number(value);
const normalizeText = (value) => String(value ?? "").toLowerCase();

export const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

export const hasValidCoords = (location) => {
  const lat = toNumber(location?.lat);
  const lon = toNumber(location?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon);
};

const dotIcon = (status) =>
  L.divIcon({
    className: `map-marker-dot map-marker-dot-${status}`,
    html: "<span></span>",
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -10],
  });

export const EVENT_MARKER_ICONS = {
  upcoming: dotIcon("upcoming"),
  today: dotIcon("today"),
  past: dotIcon("past"),
};

export const POINT_MARKER_ICON = L.divIcon({
  className: "map-marker-pin",
  html: "<span>📌</span>",
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  popupAnchor: [0, -12],
});

export function buildFallbackLocation(lat, lon) {
  const latFixed = lat.toFixed(5);
  const lonFixed = lon.toFixed(5);

  return {
    display_name: `Współrzędne: ${latFixed}, ${lonFixed}`,
    lat,
    lon,
    suggestedTitle: `Event (${latFixed}, ${lonFixed})`,
  };
}

/**
 * Reverse-geocodes a clicked point through our proxy (G2, GEO-12; events.manage), 2.5 s budget; any
 * failure (429, 503, timeout, no place within 1 km) falls back to the raw coordinates (GEO-29).
 */
export async function resolveLocationForClick(lat, lon, lang = "pl") {
  const fallback = buildFallbackLocation(lat, lon);
  if (isReverseGeocodePaused()) return fallback;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), 2500);

  try {
    const payload = await api.geocodeReverse({ lat, lon, lang }, timeoutController.signal);
    const item = sanitizeGeocodeItem(payload?.item);
    if (!item) return fallback;

    // The proxy sends one composed name ("name, street, postcode, city, …"): its first part titles the event.
    const place = item.displayName.split(",")[0].trim() || "Wybrana lokalizacja";
    return { display_name: item.displayName, lat, lon, suggestedTitle: `Event: ${place}` };
  } catch (error) {
    if (error?.status === 503 && error?.code === "geocoding_disabled") disableReverseGeocode();
    else if (error?.status === 429 || error?.status === 503) pauseReverseGeocode(error.retryAfter);
    return fallback;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function getEventStatus(event) {
  if (!event?.startAt) return "upcoming";

  const now = new Date();
  const eventStart = new Date(event.startAt);
  const eventEnd = event.endAt ? new Date(event.endAt) : eventStart;
  if (Number.isNaN(eventStart.getTime()) || Number.isNaN(eventEnd.getTime())) return "upcoming";

  if (now > eventEnd) return "past";
  if (now >= eventStart && now <= eventEnd) return "today";
  return "upcoming";
}

/** Status / text (title, place) / start-date range filter of the map. */
export function filterMapEvents(events, { statuses, searchText, dateRange }) {
  const search = searchText.trim().toLowerCase();
  return events.filter((event) => {
    if (!statuses[getEventStatus(event)]) return false;
    if (
      search &&
      !normalizeText(event.title).includes(search) &&
      !normalizeText(event.location?.display_name).includes(search)
    ) {
      return false;
    }

    const eventDate = new Date(event.startAt);
    if (Number.isNaN(eventDate.getTime())) return false;
    if (dateRange.start && eventDate < new Date(dateRange.start)) return false;
    if (dateRange.end) {
      const endDate = new Date(dateRange.end);
      endDate.setHours(23, 59, 59, 999);
      if (eventDate > endDate) return false;
    }
    return true;
  });
}
