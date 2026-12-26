import type { MapRoute } from "../../types";
import { isLat, isLon, mapId, safeColor, type MapLine } from "./mapBridge";

export const ROUTE_COLORS = ["#2563eb", "#16a34a", "#ea580c", "#9333ea", "#dc2626"];

type Pair = [number, number];

function fromLonLatArray(coords: unknown): Pair[] {
  if (!Array.isArray(coords)) return [];
  const out: Pair[] = [];
  for (const c of coords) {
    if (Array.isArray(c) && isLon(c[0]) && isLat(c[1])) out.push([c[1], c[0]]);
  }
  return out;
}

/**
 * [lat, lon] pairs of a route: GeoJSON FeatureCollection, Feature or
 * LineString (coordinates are [lon, lat]), or the legacy flat array.
 * Points out of range are dropped.
 */
export function routeCoords(route: MapRoute): Pair[] {
  const gj = route.geoJson as { type?: unknown; features?: unknown; geometry?: { type?: unknown; coordinates?: unknown }; coordinates?: unknown } | undefined;
  if (gj) {
    if (gj.type === "FeatureCollection" && Array.isArray(gj.features)) {
      const out: Pair[] = [];
      for (const feature of gj.features as Array<{ geometry?: { type?: unknown; coordinates?: unknown } } | null>) {
        if (feature?.geometry?.type === "LineString") out.push(...fromLonLatArray(feature.geometry.coordinates));
      }
      return out;
    }
    if (gj.type === "Feature" && gj.geometry?.type === "LineString") return fromLonLatArray(gj.geometry.coordinates);
    if (gj.type === "LineString") return fromLonLatArray(gj.coordinates);
  }
  return (route.coordinates ?? [])
    .filter((c) => isLat(c?.lat) && isLon(c?.lng))
    .map((c) => [c.lat, c.lng] as Pair);
}

/** Lines for the map page; routes with fewer than 2 valid points are skipped. */
export function routesToLines(routes: MapRoute[]): MapLine[] {
  const lines: MapLine[] = [];
  routes.forEach((route, index) => {
    const id = mapId(route.id);
    const coords = routeCoords(route);
    if (id === null || coords.length < 2) return;
    lines.push({ id, coords, color: safeColor(route.color, ROUTE_COLORS[index % ROUTE_COLORS.length]) });
  });
  return lines;
}
