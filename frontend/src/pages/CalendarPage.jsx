import React, { Suspense, useState } from "react";
import EventCalendar from "../components/events/EventCalendar";
import ChunkBoundary from "../components/pwa/ChunkBoundary";
import EventForm from "../components/events/EventForm";
import { EventsSectionHeader } from "../components/events/EventsSection";
import { CalendarSkeleton, QueryBoundary } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { useEvents } from "../hooks/useEvents";
import { lazyChunk } from "../app/lazyChunk";
import "../components/events/events.css";

const MapModal = lazyChunk(() => import("../components/events/MapModal"));

export default function CalendarPage() {
  const { hasPermission } = useAuth();
  const { t } = useTranslation();
  const canManage = hasPermission("events.manage");
  const { query, events, save } = useEvents();
  const [adding, setAdding] = useState(false);
  const [mapEvent, setMapEvent] = useState(null);

  return (
    <div className="events-page">
      <EventsSectionHeader
        onAdd={() => setAdding(true)}
        description={canManage ? t("calendar.hint", "Click a day to add an event.") : null}
      />

      <QueryBoundary query={query} loading={<CalendarSkeleton />} isEmpty={() => false}>
        {() => <EventCalendar events={events} canManageEvents={canManage} onShowMap={setMapEvent} />}
      </QueryBoundary>

      {adding && (
        <EventForm
          initial={null}
          onSave={async (payload) => {
            await save(null, payload);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      {mapEvent && (
        <ChunkBoundary onClose={() => setMapEvent(null)}>
          <Suspense fallback={null}>
            <MapModal location={mapEvent.location} title={mapEvent.title} eventId={mapEvent.id} onClose={() => setMapEvent(null)} />
          </Suspense>
        </ChunkBoundary>
      )}
    </div>
  );
}
