import React, { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import RouteDrawing from "./RouteDrawing";
import MapEventList from "./MapEventList";
import { ConfirmModal } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import {
  DEFAULT_STATUS_FILTERS,
  EVENT_STATUSES,
  NARROW_QUERY,
  POLAND_CENTER,
  POLAND_ZOOM,
  buildFallbackLocation,
  filterMapEvents,
  getEventStatus,
  hasValidCoords,
  resolveLocationForClick,
  toNumber,
} from "./map/mapConfig";
import { FocusEvent, MapClickCapture, MapResizer } from "./map/leafletHelpers";
import { BaseLayers, EventMarkers, PointMarkers, RouteLayers } from "./map/MapLayers";
import { useMapData } from "./map/useMapData";
import MapFilters from "./map/MapFilters";
import MapLegend from "./map/MapLegend";
import MapPanel from "./map/MapPanel";
import { MapModeBanner, MapTools } from "./map/MapTools";
import PointFormDialog from "./map/PointFormDialog";

const focusRequestFor = (event) => ({
  id: event.id,
  lat: toNumber(event.location.lat),
  lon: toNumber(event.location.lon),
  at: Date.now(),
});

/**
 * Full-page map (F8): Leaflet fills the content area; filters, the "On the
 * map" list and page actions live in a collapsible side panel (bottom sheet
 * ≤ 768 px); drawing tools and the legend float over the map.
 *
 * `focusEventId` (from `/map?event=<id>`) centres the map on that event once
 * it is loaded, enabling its status filter when needed.
 */
export function FullMap({
  events = [],
  canManageRoutes = false,
  canManageEvents = false,
  currentUserId = null,
  title,
  actions = null,
  focusEventId = null,
  onCreateEventAtLocation,
  onEditEvent,
  onDeleteEvent,
  onShareEvent,
}) {
  const { t } = useTranslation();
  const isNarrow = useMediaQuery(NARROW_QUERY);
  const [statuses, setStatuses] = useState(DEFAULT_STATUS_FILTERS);
  const [dateRange, setDateRange] = useState({ start: "", end: "" });
  const [searchText, setSearchText] = useState("");
  const [showRouteDrawing, setShowRouteDrawing] = useState(false);
  const [mode, setMode] = useState(null); // null | "point" | "event"
  const [routeActionRequest, setRouteActionRequest] = useState(null);
  const [pointForm, setPointForm] = useState(null);
  const [mapError, setMapError] = useState("");
  const [pendingDeletePointId, setPendingDeletePointId] = useState(null);
  const [pendingDeleteEvent, setPendingDeleteEvent] = useState(null);
  const [focusRequest, setFocusRequest] = useState(null);
  // The sheet starts collapsed on narrow screens so the map is visible.
  const [panelOpen, setPanelOpen] = useState(() => !isNarrow);
  const markerRefs = useRef(new Map());
  const focusedFromUrl = useRef(null);
  const data = useMapData();

  const mappableEvents = useMemo(() => events.filter((event) => hasValidCoords(event.location)), [events]);
  const filteredEvents = filterMapEvents(mappableEvents, { statuses, searchText, dateRange });
  const counts = Object.fromEntries(
    EVENT_STATUSES.map((status) => [status, mappableEvents.filter((e) => getEventStatus(e) === status).length]),
  );

  // Deep link: /map?event=<id> focuses the event once it is available.
  useEffect(() => {
    if (focusEventId == null || focusedFromUrl.current === String(focusEventId)) return;
    const event = mappableEvents.find((item) => String(item.id) === String(focusEventId));
    if (!event) return;
    focusedFromUrl.current = String(focusEventId);
    const status = getEventStatus(event);
    setStatuses((prev) => (prev[status] ? prev : { ...prev, [status]: true }));
    setFocusRequest(focusRequestFor(event));
  }, [focusEventId, mappableEvents]);

  // Esc leaves the placement mode (not while a dialog is open: it closes the dialog).
  useEffect(() => {
    if (!mode || pointForm) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) setMode(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mode, pointForm]);

  const toggleMode = (next) => setMode((current) => (current === next ? null : next));

  const handleClearFilters = () => {
    setStatuses(DEFAULT_STATUS_FILTERS);
    setDateRange({ start: "", end: "" });
    setSearchText("");
  };

  const handleRouteAction = (type, routeId) => {
    if (!canManageRoutes || !routeId) return;
    setShowRouteDrawing(true);
    setRouteActionRequest({ key: `${type}-${routeId}-${Date.now()}`, type, routeId });
  };

  const openPointForm = (point) => {
    setMapError("");
    setPointForm({
      id: point?.id ?? null,
      name: point?.name ?? "",
      description: point?.description ?? "",
      lat: Number(point?.lat ?? 0),
      lon: Number(point?.lon ?? 0),
    });
  };

  const placeEvent = async (latLng) => {
    if (!canManageEvents) return;
    const lat = Number(latLng.lat);
    const lon = Number(latLng.lng);
    const fallbackLocation = buildFallbackLocation(lat, lon);

    setMode(null);
    onCreateEventAtLocation?.(fallbackLocation);

    const resolvedLocation = await resolveLocationForClick(lat, lon);
    if (
      resolvedLocation.display_name !== fallbackLocation.display_name ||
      resolvedLocation.suggestedTitle !== fallbackLocation.suggestedTitle
    ) {
      onCreateEventAtLocation?.(resolvedLocation);
    }
  };

  const handleMapClick = (latLng) => {
    if (!latLng) return;
    if (mode === "point") openPointForm({ lat: latLng.lat, lon: latLng.lng });
    else if (mode === "event") placeEvent(latLng);
  };

  const handlePointSave = async (payload) => {
    await data.savePoint(pointForm.id, payload);
    setPointForm(null);
  };

  const handlePointDelete = async () => {
    if (!pendingDeletePointId) return;
    try {
      await data.deletePoint(pendingDeletePointId);
      setPendingDeletePointId(null);
    } catch (error) {
      setPendingDeletePointId(null);
      setMapError(error.message || "Nie udało się usunąć punktu.");
    }
  };

  const handleEventDelete = async () => {
    if (!pendingDeleteEvent || !onDeleteEvent) {
      setPendingDeleteEvent(null);
      return;
    }
    await onDeleteEvent(pendingDeleteEvent);
    setPendingDeleteEvent(null);
  };

  const selectFromList = (event) => {
    setFocusRequest(focusRequestFor(event));
    // On a phone the sheet would cover the popup: get it out of the way.
    if (isNarrow) setPanelOpen(false);
  };

  return (
    <div className={`map-layout${panelOpen ? " map-layout--panel-open" : ""}`}>
      <MapPanel
        title={title ?? t("nav.map", "Map")}
        titleId="map-page-title"
        actions={actions}
        open={panelOpen}
        onToggle={() => setPanelOpen((value) => !value)}
        summary={t("map.onMapCount", "{count} on the map", { count: filteredEvents.length })}
      >
        <MapFilters
          statuses={statuses}
          onToggleStatus={(status) => setStatuses((prev) => ({ ...prev, [status]: !prev[status] }))}
          searchText={searchText}
          onSearchChange={setSearchText}
          dateRange={dateRange}
          onDateChange={setDateRange}
          counts={counts}
          onClear={handleClearFilters}
          summary={{
            filtered: filteredEvents.length,
            total: mappableEvents.length,
            routes: data.loadingRoutes ? 0 : data.routes.length,
            points: data.loadingPoints ? 0 : data.points.length,
          }}
        />
        <MapEventList events={filteredEvents} activeId={focusRequest?.id ?? null} onSelect={selectFromList} />
      </MapPanel>

      <div className="map-stage">
        <MapContainer center={POLAND_CENTER} zoom={POLAND_ZOOM} className="map-stage__leaflet">
          <MapResizer layoutKey={panelOpen} />
          <FocusEvent request={focusRequest} markerRefs={markerRefs} />
          <MapClickCapture enabled={Boolean(mode)} onMapClick={handleMapClick} />

          {showRouteDrawing && canManageRoutes && (
            <RouteDrawing
              onRouteSave={data.createRoute}
              onRouteUpdate={data.updateRoute}
              onRouteDelete={data.deleteRoute}
              onCancel={() => setShowRouteDrawing(false)}
              existingRoutes={data.routes}
              requestedAction={routeActionRequest}
            />
          )}

          <BaseLayers />
          <EventMarkers
            events={filteredEvents}
            markerRefs={markerRefs}
            canManageEvents={canManageEvents}
            currentUserId={currentUserId}
            onShare={onShareEvent}
            onEdit={onEditEvent}
            onDelete={setPendingDeleteEvent}
          />
          <PointMarkers
            points={data.points}
            canManageEvents={canManageEvents}
            onEdit={openPointForm}
            onDelete={setPendingDeletePointId}
            onCreateEvent={onCreateEventAtLocation}
          />
          <RouteLayers routes={data.routes} canManageRoutes={canManageRoutes} onRouteAction={handleRouteAction} />
        </MapContainer>

        <MapTools
          canManageRoutes={canManageRoutes}
          canManageEvents={canManageEvents}
          showRouteDrawing={showRouteDrawing}
          onToggleRouteDrawing={() => setShowRouteDrawing((prev) => !prev)}
          addPointMode={mode === "point"}
          onTogglePointMode={() => toggleMode("point")}
          addEventMode={mode === "event"}
          onToggleEventMode={() => toggleMode("event")}
        />
        <div className="map-stage__notices">
          <MapModeBanner mode={mode} onCancel={() => setMode(null)} />
          {mapError && (
            <div className="map-error" role="alert">
              <span>{mapError}</span>
              <button type="button" className="map-mode-banner__cancel" onClick={() => setMapError("")}>
                {t("common.close", "Close")}
              </button>
            </div>
          )}
        </div>
        <MapLegend loadingPoints={data.loadingPoints} defaultOpen={!isNarrow} />
      </div>

      {pointForm && <PointFormDialog point={pointForm} onSave={handlePointSave} onClose={() => setPointForm(null)} />}

      {pendingDeletePointId && (
        <ConfirmModal
          title="Usunąć punkt?"
          message="Punkt zostanie trwale usunięty z mapy."
          confirmLabel="Usuń"
          cancelLabel="Anuluj"
          onConfirm={handlePointDelete}
          onCancel={() => setPendingDeletePointId(null)}
        />
      )}

      {pendingDeleteEvent && (
        <ConfirmModal
          title="Usunąć event?"
          message={`Event "${pendingDeleteEvent.title}" zostanie trwale usunięty.`}
          confirmLabel="Usuń"
          cancelLabel="Anuluj"
          onConfirm={handleEventDelete}
          onCancel={() => setPendingDeleteEvent(null)}
        />
      )}
    </div>
  );
}
