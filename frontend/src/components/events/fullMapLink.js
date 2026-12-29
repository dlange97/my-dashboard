import { useAuth } from "../../context/AuthContext";
import { hasValidCoords } from "./coords";

/** `/map?event=<id>` that focuses the event on the full map. */
export function fullMapHref(eventId) {
  return `/map?event=${encodeURIComponent(String(eventId))}`;
}

/**
 * Link target of "Open full map" for an event, or null when the user lacks
 * map.view or the event has no id / valid coordinates.
 */
export function useFullMapHref(event) {
  const { hasPermission } = useAuth();
  if (!hasPermission("map.view") || event?.id == null || !hasValidCoords(event?.location)) return null;
  return fullMapHref(event.id);
}
