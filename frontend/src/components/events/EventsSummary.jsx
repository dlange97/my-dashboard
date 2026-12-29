import "./events.css";
import React, { useState } from "react";
import { asList } from "../../api/lists";
import { useEventsQuery } from "../../api/queries";
import { findLive } from "../../live/useLiveDraft";
import { EventIcon, MapIcon } from "../icons/FeatureIcons";
import { useTranslation } from "../../context/TranslationContext";
import { EmptyState, VisuallyHidden } from "../ui";
import DashboardTile from "../dashboard/DashboardTile";
import EventPreviewModal from "./EventPreviewModal";
import MapModal from "./MapModal";
import { hasValidCoords } from "./coords";

const SHOWN = 4;

function upcomingEvents(events, now = new Date()) {
  return events
    .filter((event) => new Date(event.startAt) >= now)
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
}

export default function EventsSummary({ frame }) {
  const { t, locale } = useTranslation();
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [mapEvent, setMapEvent] = useState(null);
  // Same cache entry as the calendar tile: one request for both.
  const query = useEventsQuery();
  const upcoming = upcomingEvents(asList(query.data));
  const selectedLive = findLive(asList(query.data), selectedEvent).item;
  const dateFormat = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "pl-PL", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <>
      <DashboardTile
        frame={{ ...frame, errorTitle: t("dashboard.tile.events.error", "Couldn't load events.") }}
        title={t("dashboard.tile.events.title", "Upcoming events")}
        icon={<EventIcon size={18} />}
        count={query.data === undefined ? undefined : upcoming.length}
        link={{ to: "/events", label: t("events.viewAll", "View all") }}
        query={query}
        isEmpty={() => upcoming.length === 0}
        empty={<EmptyState variant="compact" as="h3" title={t("events.noUpcoming", "No upcoming events.")} />}
      >
        {() => (
          <ul className="dash-list">
            {upcoming.slice(0, SHOWN).map((event) => (
              <li key={event.id} className="dash-list__item">
                <button
                  type="button"
                  className="dash-list__button"
                  onClick={() => setSelectedEvent(event)}
                >
                  <span className="dash-list__text">{event.title}</span>
                  <span className="dash-list__meta">
                    {dateFormat.format(new Date(event.startAt))}
                    {hasValidCoords(event.location) && (
                      <>
                        {" "}
                        <MapIcon size={14} />
                        <VisuallyHidden>{t("events.hasLocation", "has a location")}</VisuallyHidden>
                      </>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DashboardTile>

      {selectedEvent && (
        <EventPreviewModal
          event={selectedLive}
          locale={locale}
          canManageEvents={false}
          onClose={() => {
            setSelectedEvent(null);
            setMapEvent(null);
          }}
          onShowMap={(event) => {
            setMapEvent(event ?? selectedLive);
            setSelectedEvent(null);
          }}
        />
      )}

      {mapEvent && (
        <MapModal
          location={mapEvent.location}
          eventId={mapEvent.id}
          title={mapEvent.title}
          onClose={() => setMapEvent(null)}
        />
      )}
    </>
  );
}
