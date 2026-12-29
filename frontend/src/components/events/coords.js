export const POLAND_CENTER = { lat: 52.0, lon: 19.0 };

/** null, undefined, "" and booleans are "no coordinate" (Number(null) would be 0, a point in the Gulf of Guinea). */
export function toNumber(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return NaN;
  return Number(value);
}

export function hasValidCoords(location) {
  const lat = toNumber(location?.lat);
  const lon = toNumber(location?.lon);

  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

export function getSafeMapLocation(location) {
  if (hasValidCoords(location)) {
    return {
      lat: toNumber(location.lat),
      lon: toNumber(location.lon),
    };
  }

  return POLAND_CENTER;
}
