import React from "react";
import { useTranslation } from "../../../context/TranslationContext";

/**
 * Drawing tools floating over the map: route drawing (routes.manage), point
 * placement and event placement (events.manage). Labels stay in the
 * accessibility tree; on narrow screens they are only visually hidden.
 */
export function MapTools({
  canManageRoutes,
  canManageEvents,
  showRouteDrawing,
  onToggleRouteDrawing,
  addPointMode,
  onTogglePointMode,
  addEventMode,
  onToggleEventMode,
}) {
  const { t } = useTranslation();

  return (
    <div className="map-tools" role="group" aria-label={t("map.tools", "Map tools")}>
      <button
        type="button"
        className="map-tool map-route-btn"
        disabled={!canManageRoutes}
        title={canManageRoutes ? "Rysuj trasę" : "Brak uprawnienia: routes.manage"}
        onClick={onToggleRouteDrawing}
      >
        <span className="map-tool__icon" aria-hidden="true">
          🛤️
        </span>
        <span className="map-tool__label">{showRouteDrawing ? "Zamknij trasę" : "Trasa"}</span>
      </button>
      <button
        type="button"
        className={`map-tool map-point-btn${addPointMode ? " active" : ""}`}
        aria-pressed={addPointMode}
        title="Tryb dodawania punktów"
        onClick={onTogglePointMode}
      >
        <span className="map-tool__icon" aria-hidden="true">
          📌
        </span>
        <span className="map-tool__label">Dodaj punkt</span>
      </button>
      <button
        type="button"
        className={`map-tool map-event-btn${addEventMode ? " active" : ""}`}
        aria-pressed={addEventMode}
        disabled={!canManageEvents}
        title={canManageEvents ? "Tryb dodawania eventu po kliknięciu mapy" : "Brak uprawnienia: events.manage"}
        onClick={onToggleEventMode}
      >
        <span className="map-tool__icon" aria-hidden="true">
          ➕
        </span>
        <span className="map-tool__label">Dodaj event</span>
      </button>
    </div>
  );
}

/** Banner of the active placement mode with a cancel button (Esc also cancels). */
export function MapModeBanner({ mode, onCancel }) {
  const { t } = useTranslation();
  if (!mode) return null;

  return (
    <div className="map-mode-banner" role="status">
      <span className={mode === "point" ? "map-point-mode-note" : "map-event-mode-note"}>
        {mode === "point"
          ? "Kliknij mapę, aby dodać punkt. Każdy punkt można potem edytować lub usunąć."
          : "Kliknij mapę, aby otworzyć formularz nowego eventu z tą lokalizacją."}
      </span>
      <button type="button" className="map-mode-banner__cancel" onClick={onCancel}>
        {t("map.mode.cancel", "Cancel (Esc)")}
      </button>
    </div>
  );
}
