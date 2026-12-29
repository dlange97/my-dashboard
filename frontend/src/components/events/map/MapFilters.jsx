import React, { useId } from "react";
import { useTranslation } from "../../../context/TranslationContext";

const STATUS_LABELS = [
  { key: "upcoming", icon: "📅", label: "Zbliżające się" },
  { key: "today", icon: "🔴", label: "Trwające" },
  { key: "past", icon: "⚫", label: "Minione" },
];

/** Search, start-date range and status filters of the map plus the result summary. */
export default function MapFilters({
  statuses,
  onToggleStatus,
  searchText,
  onSearchChange,
  dateRange,
  onDateChange,
  counts,
  onClear,
  summary,
}) {
  const { t } = useTranslation();
  const headingId = `${useId().replace(/:/g, "")}-filters`;

  return (
    <section className="map-filters" aria-labelledby={headingId}>
      <div className="map-filters__header">
        <h2 id={headingId} className="map-filters__title">
          {t("map.filters", "Filters")}
        </h2>
        <button type="button" className="map-filter-clear-btn" onClick={onClear} title="Wyczyść wszystkie filtry">
          Wyczyść
        </button>
      </div>

      <div className="map-filter-row">
        <input
          type="search"
          placeholder="Szukaj po nazwie lub lokalizacji..."
          aria-label={t("map.search", "Search by name or place")}
          value={searchText}
          onChange={(e) => onSearchChange(e.target.value)}
          className="map-filter-search"
        />
      </div>

      <div className="map-filter-row map-filter-row-dates">
        <label>
          Od:
          <input
            type="date"
            value={dateRange.start}
            onChange={(e) => onDateChange({ ...dateRange, start: e.target.value })}
            className="map-filter-date"
          />
        </label>
        <label>
          Do:
          <input
            type="date"
            value={dateRange.end}
            onChange={(e) => onDateChange({ ...dateRange, end: e.target.value })}
            className="map-filter-date"
          />
        </label>
      </div>

      <fieldset className="map-filter-row map-filter-statuses">
        <legend className="visually-hidden">{t("map.status", "Event status")}</legend>
        {STATUS_LABELS.map(({ key, icon, label }) => (
          <label key={key} className="map-filter-checkbox">
            <input type="checkbox" checked={statuses[key]} onChange={() => onToggleStatus(key)} />
            <span>
              <span aria-hidden="true">{icon}</span> {label} ({counts[key]})
            </span>
          </label>
        ))}
      </fieldset>

      <div className="map-filter-info" role="status">
        <div className="map-filter-info-row">
          <span>
            Wyniki: <strong>{summary.filtered}</strong> z <strong>{summary.total}</strong> eventów
          </span>
          {summary.routes > 0 && (
            <span>
              Trasy: <strong>{summary.routes}</strong>
            </span>
          )}
          {summary.points > 0 && (
            <span>
              Punkty: <strong>{summary.points}</strong>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
