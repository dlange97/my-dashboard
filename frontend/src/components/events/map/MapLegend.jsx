import React, { useId, useState } from "react";
import { useTranslation } from "../../../context/TranslationContext";

const ITEMS = [
  { swatch: <span className="map-legend-swatch map-marker-dot map-marker-dot-upcoming" />, label: "Zbliżające się" },
  { swatch: <span className="map-legend-swatch map-marker-dot map-marker-dot-today" />, label: "Trwające" },
  { swatch: <span className="map-legend-swatch map-marker-dot map-marker-dot-past" />, label: "Minione" },
  { swatch: <span className="map-legend-icon">🛤️</span>, label: "Trasa" },
  { swatch: <span className="map-legend-icon">📌</span>, label: "Punkt własny" },
];

/** Collapsible legend floating over the map (disclosure button with aria-expanded). */
export default function MapLegend({ loadingPoints, defaultOpen = true }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = `${useId().replace(/:/g, "")}-legend`;

  return (
    <div className={`map-legend${open ? "" : " map-legend--collapsed"}`}>
      <button
        type="button"
        className="map-legend__toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        {t("map.legend", "Legend")}
        <span aria-hidden="true">{open ? " ▾" : " ▸"}</span>
      </button>
      <ul id={bodyId} className="map-legend__items" hidden={!open}>
        {ITEMS.map(({ swatch, label }) => (
          <li key={label} className="map-legend-item">
            <span aria-hidden="true">{swatch}</span>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      {loadingPoints && <div className="map-legend-loading">Ładowanie punktów...</div>}
    </div>
  );
}
