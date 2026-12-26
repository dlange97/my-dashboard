import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FullMap } from "../components/events/MapView";
import EventForm from "../components/events/EventForm";
import { useEventShare } from "../components/events/EventsSection";
import { Button } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { useEvents } from "../hooks/useEvents";
import { findLive } from "../live/useLiveDraft";
import "../components/events/events.css";

/**
 * Full-page map (`/map`, main menu item, map.view). `?event=<id>` focuses an
 * event, e.g. from "Open full map" in the event preview.
 */
export default function MapPage() {
  const { hasPermission, user } = useAuth();
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const canManageRoutes = hasPermission("routes.manage");
  const canManageEvents = hasPermission("events.manage");
  const { events, save, remove, share } = useEvents();
  const [shareDialog, openShare] = useEventShare(share);
  const [form, setForm] = useState(null); // { event, seedLocation, seedTitle }
  const [mapResetKey, setMapResetKey] = useState(0);
  const focusEventId = params.get("event");
  const editing = findLive(events, form?.event);

  // After a reset the button that had focus is gone: move focus to the page title.
  useEffect(() => {
    if (mapResetKey > 0) document.getElementById("map-page-title")?.focus();
  }, [mapResetKey]);

  const handleSave = async (payload) => {
    const body = !payload.location && form?.seedLocation ? { ...payload, location: form.seedLocation } : payload;
    await save(editing.item, body);
    setForm(null);
  };

  const resetMap = () => {
    setMapResetKey((key) => key + 1);
    setForm(null);
    if (params.has("event")) {
      const next = new URLSearchParams(params);
      next.delete("event");
      setParams(next, { replace: true });
    }
  };

  const actions = (
    <>
      {canManageEvents && (
        <Button size="sm" onClick={() => setForm({ event: null })}>
          {t("events.add", "Add event")}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={resetMap}>
        {t("map.reset", "Reset map")}
      </Button>
    </>
  );

  return (
    <div className="map-page-shell">
      {shareDialog}
      <FullMap
        key={`full-map-${mapResetKey}`}
        title={t("nav.map", "Map")}
        actions={actions}
        events={events}
        focusEventId={focusEventId}
        canManageRoutes={canManageRoutes}
        canManageEvents={canManageEvents}
        currentUserId={user?.id ?? null}
        onCreateEventAtLocation={(location) =>
          setForm({ event: null, seedLocation: location, seedTitle: location?.suggestedTitle ?? "" })
        }
        onEditEvent={(event) => setForm({ event })}
        onDeleteEvent={(event) => event?.id && remove(event)}
        onShareEvent={openShare}
      />

      {form && (
        <EventForm
          initial={editing.item}
          removed={editing.removed}
          seedLocation={form.seedLocation ?? null}
          seedTitle={form.seedTitle ?? ""}
          canShare={Boolean(editing.item) && !editing.removed && editing.item.ownerId === user?.id}
          onShare={openShare}
          onSave={handleSave}
          onCancel={() => setForm(null)}
        />
      )}
    </div>
  );
}
