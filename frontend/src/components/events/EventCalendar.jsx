import "./events.css";
import React, { useState } from "react";
import AppCalendar from "../calendar/AppCalendar";
import EventForm from "./EventForm";
import EventPreviewModal from "./EventPreviewModal";
import { useTranslation } from "../../context/TranslationContext";
import { useEvents } from "../../hooks/useEvents";
import { findLive } from "../../live/useLiveDraft";

/**
 * Calendar of events: click an event → preview Dialog; click an empty day
 * (only with events.manage) → create form seeded with that day. Saving goes
 * through the shared events cache (useEvents), so list, map and tiles update.
 */
export default function EventCalendar({ events, canManageEvents = false, compact = false, className = "", onShowMap }) {
  const { locale } = useTranslation();
  const { save, events: allEvents } = useEvents();
  const [form, setForm] = useState(null); // { event, seedStartAt }
  const [previewEvent, setPreviewEvent] = useState(null);
  // Live versions of the picked event (a refresh updates the open dialog in place).
  const editing = findLive(allEvents, form?.event);
  const previewLive = findLive(allEvents, previewEvent);

  const openCreate = (start = null) => {
    if (!canManageEvents) return;
    setForm({ event: null, seedStartAt: start });
  };

  const handleSave = async (payload) => {
    await save(editing.item, payload);
    setForm(null);
  };

  return (
    <>
      <AppCalendar
        events={events}
        compact={compact}
        className={className}
        onSelectEvent={(event) => event && setPreviewEvent(event)}
        onSelectSlot={({ start }) => openCreate(start)}
      />

      {previewEvent && (
        <EventPreviewModal
          event={previewLive.item}
          locale={locale}
          canManageEvents={canManageEvents}
          onClose={() => setPreviewEvent(null)}
          onShowMap={onShowMap}
          onEdit={() => {
            setForm({ event: previewLive.item, seedStartAt: null });
            setPreviewEvent(null);
          }}
        />
      )}

      {form && (
        <EventForm
          initial={editing.item}
          removed={editing.removed}
          seedStartAt={form.seedStartAt}
          onSave={handleSave}
          onCancel={() => setForm(null)}
        />
      )}
    </>
  );
}
