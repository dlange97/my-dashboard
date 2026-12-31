import React, { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import ChunkBoundary from "../components/pwa/ChunkBoundary";
import EventForm from "../components/events/EventForm";
import EventPreviewModal from "../components/events/EventPreviewModal";
import EventRow from "../components/events/EventRow";
import { EventsSectionHeader, useEventShare } from "../components/events/EventsSection";
import { Button, Checkbox, EmptyState, Field, Input, ListSkeleton, QueryBoundary, Segmented, useConfirm } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { useEvents } from "../hooks/useEvents";
import { findLive } from "../live/useLiveDraft";
import { lazyChunk } from "../app/lazyChunk";
import "../components/events/events.css";

const MapModal = lazyChunk(() => import("../components/events/MapModal"));

const WHEN = ["upcoming", "past", "all"];

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Applies URL filters (q, when, mine) to the sorted event list. */
export function filterEvents(events, { q, when, mine, userId }) {
  const needle = q.trim().toLowerCase();
  const today = startOfToday();
  return events.filter((event) => {
    const end = new Date(event.endAt || event.startAt);
    if (when === "upcoming" && end < today) return false;
    if (when === "past" && end >= today) return false;
    if (mine && event.ownerId !== userId) return false;
    if (!needle) return true;
    return [event.title, event.description, event.location?.display_name]
      .filter(Boolean)
      .some((text) => String(text).toLowerCase().includes(needle));
  });
}

function groupByMonth(events, locale) {
  const fmt = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "pl-PL", { month: "long", year: "numeric" });
  const groups = new Map();
  events.forEach((event) => {
    const date = new Date(event.startAt);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    if (!groups.has(key)) groups.set(key, { key, label: fmt.format(date), items: [] });
    groups.get(key).items.push(event);
  });
  return [...groups.values()];
}

export default function EventsPage() {
  const { hasPermission, user } = useAuth();
  const { t, locale } = useTranslation();
  const canManage = hasPermission("events.manage");
  const { query, events, save, remove, share } = useEvents();
  const [confirmDialog, confirm] = useConfirm();
  const [shareDialog, openShare] = useEventShare(share);
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState(null); // { event }
  const [preview, setPreview] = useState(null);
  const [mapEvent, setMapEvent] = useState(null);

  const q = params.get("q") ?? "";
  const when = WHEN.includes(params.get("when")) ? params.get("when") : "upcoming";
  const mine = params.get("mine") === "1";
  const filtersActive = Boolean(q) || when !== "upcoming" || mine;

  const setParam = (name, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  };

  const visible = useMemo(() => {
    const list = filterEvents(events, { q, when, mine, userId: user?.id });
    return when === "past" ? list.slice().reverse() : list;
  }, [events, q, when, mine, user?.id]);
  const groups = useMemo(() => groupByMonth(visible, locale), [visible, locale]);
  // Dialogs show the live event (a refresh updates them in place), not the snapshot taken on click.
  const editing = findLive(events, form?.event);
  const previewLive = findLive(events, preview);

  const handleDelete = async (event) => {
    const ok = await confirm({
      title: t("events.delete.title", "Delete event “{name}”?", { name: event.title }),
      confirmLabel: t("events.delete.confirm", "Delete event"),
    });
    if (ok) remove(event);
  };

  const handleSave = async (payload) => {
    await save(editing.item, payload);
    setForm(null);
  };

  const openAdd = () => setForm({ event: null });

  return (
    <div className="events-page">
      {confirmDialog}
      {shareDialog}
      <EventsSectionHeader onAdd={openAdd} />

      <div className="events-filters" role="search">
        <Field label={t("events.filter.search", "Search events")}>
          <Input type="search" value={q} onChange={(e) => setParam("q", e.target.value)} />
        </Field>
        <Segmented
          label={t("events.filter.when", "Time range")}
          value={when}
          onChange={(value) => setParam("when", value === "upcoming" ? "" : value)}
          options={[
            { value: "upcoming", label: t("events.filter.upcoming", "Upcoming") },
            { value: "past", label: t("events.filter.past", "Past") },
            { value: "all", label: t("events.filter.all", "All") },
          ]}
        />
        <Checkbox
          label={t("events.filter.mine", "Only mine")}
          checked={mine}
          onChange={(e) => setParam("mine", e.target.checked ? "1" : "")}
        />
      </div>

      <QueryBoundary query={query} loading={<ListSkeleton rows={5} />} isEmpty={() => false}>
        {() =>
          visible.length === 0 ? (
            filtersActive && events.length > 0 ? (
              <EmptyState variant="filtered" onClearFilters={() => setParams({}, { replace: true })} />
            ) : (
              <EmptyState
                title={t("events.empty.title", "No upcoming events")}
                body={canManage ? t("events.empty.body", "Add the first event to see it here, in the calendar and on the map.") : null}
                action={canManage ? <Button onClick={openAdd}>{t("events.add", "Add event")}</Button> : null}
              />
            )
          ) : (
            <div className="events-groups">
              {groups.map((group) => (
                <section key={group.key} className="events-group" aria-labelledby={`events-month-${group.key}`}>
                  <h2 id={`events-month-${group.key}`} className="events-group__title">
                    {group.label}
                  </h2>
                  <ul className="events-group__list">
                    {group.items.map((event) => (
                      <EventRow
                        key={event.id}
                        event={event}
                        canManage={canManage}
                        canShare={event.ownerId === user?.id}
                        onOpen={setPreview}
                        onEdit={(ev) => setForm({ event: ev })}
                        onShare={openShare}
                        onShowMap={setMapEvent}
                        onDelete={handleDelete}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )
        }
      </QueryBoundary>

      {preview && (
        <EventPreviewModal
          event={previewLive.item}
          locale={locale}
          canManageEvents={canManage}
          onClose={() => setPreview(null)}
          onShowMap={(ev) => {
            setPreview(null);
            setMapEvent(ev);
          }}
          onEdit={() => {
            setForm({ event: previewLive.item });
            setPreview(null);
          }}
        />
      )}

      {form && (
        <EventForm
          initial={editing.item}
          removed={editing.removed}
          canShare={Boolean(editing.item) && !editing.removed && editing.item.ownerId === user?.id}
          onShare={openShare}
          onSave={handleSave}
          onCancel={() => setForm(null)}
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
