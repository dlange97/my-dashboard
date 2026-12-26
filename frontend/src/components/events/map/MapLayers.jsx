import React from "react";
import { GeoJSON, LayersControl, Marker, Popup, TileLayer } from "react-leaflet";
import {
  DEFAULT_ROUTE_COLOR,
  EVENT_MARKER_ICONS,
  MAP_LAYERS,
  POINT_MARKER_ICON,
  escapeHtml,
  getEventStatus,
  toNumber,
} from "./mapConfig";

export function BaseLayers() {
  return (
    <LayersControl position="topright">
      {Object.entries(MAP_LAYERS).map(([key, layer]) => (
        <LayersControl.BaseLayer key={key} name={layer.name} checked={key === "osm"}>
          <TileLayer attribution={layer.attribution} url={layer.url} />
        </LayersControl.BaseLayer>
      ))}
    </LayersControl>
  );
}

/** Event markers (colour = status) with details and, with events.manage, share/edit/delete. */
export function EventMarkers({ events, markerRefs, canManageEvents, currentUserId, onShare, onEdit, onDelete }) {
  return events.map((event) => (
    <Marker
      key={event.id}
      position={[toNumber(event.location.lat), toNumber(event.location.lon)]}
      icon={EVENT_MARKER_ICONS[getEventStatus(event)] ?? EVENT_MARKER_ICONS.upcoming}
      title={event.title}
      ref={(marker) => {
        if (marker) markerRefs.current.set(event.id, marker);
        else markerRefs.current.delete(event.id);
      }}
    >
      <Popup className="map-event-popup">
        <div className="map-event-popup-content" tabIndex={-1} data-popup-focus>
          <strong className="map-popup-title">{event.title}</strong>
          <div className="map-popup-detail">📍 {event.location.display_name}</div>
          <div className="map-popup-detail">📅 {new Date(event.startAt).toLocaleDateString("pl-PL")}</div>
          <div className="map-popup-detail">
            🕒{" "}
            {new Date(event.startAt).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}
          </div>
          {event.description && <div className="map-popup-description">{event.description}</div>}
          {canManageEvents && (
            <div className="map-popup-actions">
              {event.ownerId && currentUserId && event.ownerId === currentUserId && (
                <button
                  type="button"
                  className="map-popup-action-btn"
                  onClick={() => onShare?.(event)}
                  title="Udostępnij"
                  aria-label="Udostępnij"
                >
                  <span aria-hidden="true">👥</span>
                </button>
              )}
              <button type="button" className="map-popup-action-btn map-popup-action-btn-edit" onClick={() => onEdit?.(event)}>
                Edytuj
              </button>
              <button type="button" className="map-popup-action-btn map-popup-action-btn-delete" onClick={() => onDelete(event)}>
                Usuń
              </button>
            </div>
          )}
        </div>
      </Popup>
    </Marker>
  ));
}

/** Custom points with edit/delete and (events.manage) "create event here". */
export function PointMarkers({ points, canManageEvents, onEdit, onDelete, onCreateEvent }) {
  return points.map((point) => (
    <Marker key={point.id} position={[point.lat, point.lon]} icon={POINT_MARKER_ICON}>
      <Popup className="map-event-popup">
        <div className="map-event-popup-content">
          <strong className="map-popup-title">📌 {point.name}</strong>
          <div className="map-popup-detail">
            {point.lat.toFixed(5)}, {point.lon.toFixed(5)}
          </div>
          {point.description && <div className="map-popup-description">{point.description}</div>}
          <div className="map-popup-actions">
            <button type="button" className="map-popup-action-btn map-popup-action-btn-edit" onClick={() => onEdit(point)}>
              Edytuj punkt
            </button>
            <button type="button" className="map-popup-action-btn map-popup-action-btn-delete" onClick={() => onDelete(point.id)}>
              Usuń punkt
            </button>
          </div>
          {canManageEvents && (
            <div className="map-popup-secondary-actions">
              <button
                type="button"
                className="map-popup-action-btn"
                onClick={() =>
                  onCreateEvent?.({
                    lat: point.lat,
                    lon: point.lon,
                    display_name: point.name,
                    suggestedTitle: `Event: ${point.name}`,
                  })
                }
              >
                Utwórz event tutaj
              </button>
            </div>
          )}
        </div>
      </Popup>
    </Marker>
  ));
}

/** Saved routes as GeoJSON; the popup (Leaflet HTML, escaped) offers edit/delete with routes.manage. */
export function RouteLayers({ routes, canManageRoutes, onRouteAction }) {
  return routes
    .filter((route) => route?.geoJson && typeof route.geoJson === "object" && !Array.isArray(route.geoJson))
    .map((route) => (
      <GeoJSON
        key={`route-${route.id ?? route.name}`}
        data={route.geoJson}
        style={{ color: route?.color || DEFAULT_ROUTE_COLOR, weight: 4, opacity: 0.8 }}
        onEachFeature={(_feature, layer) => {
          const distKm =
            route.distanceMeters != null
              ? `<br/><span style="font-size:0.82em">📏 ${(route.distanceMeters / 1000).toFixed(2)} km</span>`
              : "";
          const actionButtons =
            canManageRoutes && route.id
              ? `<div class="map-route-popup-actions"><button type="button" class="map-route-popup-btn map-route-popup-btn-edit js-route-edit">Edytuj</button><button type="button" class="map-route-popup-btn map-route-popup-btn-delete js-route-delete">Usuń</button></div>`
              : "";

          layer.bindPopup(
            `<div class="map-route-popup-content"><strong class="map-route-popup-title">🛤️ ${escapeHtml(route.name || "Trasa")}</strong>${distKm}${actionButtons}</div>`,
          );

          layer.on("popupopen", (event) => {
            if (!canManageRoutes || !route.id) return;
            const popupElement = event.popup?.getElement();
            if (!popupElement) return;
            const bind = (selector, type) => {
              const button = popupElement.querySelector(selector);
              if (!button) return;
              button.onclick = (popupEvent) => {
                popupEvent.preventDefault();
                popupEvent.stopPropagation();
                onRouteAction(type, route.id);
              };
            };
            bind(".js-route-edit", "edit");
            bind(".js-route-delete", "delete");
          });
        }}
      />
    ));
}
