import React from "react";
import { useTranslation } from "../../context/TranslationContext";

/**
 * Keyboard-accessible list of events shown on the map. Selecting one centres
 * the map on it and opens its popup (focus moves into the popup).
 */
export default function MapEventList({ events, activeId, onSelect }) {
  const { t, locale } = useTranslation();
  const fmt = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "pl-PL", { dateStyle: "medium" });

  return (
    <section className="map-event-list" aria-labelledby="map-event-list-title">
      <h2 id="map-event-list-title" className="map-event-list__title">
        {t("map.onMap", "On the map ({count})", { count: events.length })}
      </h2>
      {events.length === 0 ? (
        <p className="map-event-list__empty">{t("map.onMapEmpty", "No events match the filters.")}</p>
      ) : (
        <ul className="map-event-list__items">
          {events.map((event) => (
            <li key={event.id}>
              <button
                type="button"
                className="map-event-list__item"
                aria-current={activeId === event.id ? "true" : undefined}
                onClick={() => onSelect(event)}
              >
                <span className="map-event-list__name">{event.title}</span>
                {event.startAt && <span className="map-event-list__date">{fmt.format(new Date(event.startAt))}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
