import { useEffect } from "react";
import { useMap, useMapEvents } from "react-leaflet";

/** Centres the map on the requested event and opens its popup with focus. */
export function FocusEvent({ request, markerRefs }) {
  const map = useMap();

  useEffect(() => {
    if (!request) return undefined;
    const marker = markerRefs.current.get(request.id);
    if (!marker) return undefined;
    const target = [request.lat, request.lon];
    const zoom = Math.max(map.getZoom?.() ?? 13, 13);
    const reduceMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    let timer;
    const open = () => {
      marker.openPopup?.();
      timer = setTimeout(() => {
        const el = marker.getPopup?.()?.getElement?.();
        el?.querySelector?.("[data-popup-focus]")?.focus();
      }, 0);
    };
    if (reduceMotion || typeof map.flyTo !== "function") {
      map.setView?.(target, zoom, { animate: false });
      open();
    } else {
      map.once?.("moveend", open);
      map.flyTo(target, zoom, { duration: 0.6 });
    }
    return () => {
      clearTimeout(timer);
      map.off?.("moveend", open);
    };
  }, [request, map, markerRefs]);

  return null;
}

export function MapClickCapture({ enabled, onMapClick }) {
  useMapEvents({
    click(event) {
      if (!enabled) return;
      onMapClick?.(event.latlng);
    },
  });

  return null;
}

/**
 * Keeps Leaflet's size in sync with its container: once after mount (flex
 * layout settles), whenever `layoutKey` changes (panel collapsed/expanded)
 * and on every container resize (window, sidebar, sheet) via ResizeObserver.
 */
export function MapResizer({ layoutKey }) {
  const map = useMap();

  useEffect(() => {
    const id = setTimeout(() => map.invalidateSize?.(), 100);
    return () => clearTimeout(id);
  }, [map, layoutKey]);

  useEffect(() => {
    const container = map.getContainer?.();
    if (!container || typeof ResizeObserver === "undefined") return undefined;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => map.invalidateSize?.());
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [map]);

  return null;
}
