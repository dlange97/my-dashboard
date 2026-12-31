import React, { Suspense } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Button, Dialog } from "../ui";
import { Link } from "react-router";
import { lazyChunk } from "../../app/lazyChunk";
import ChunkBoundary from "../pwa/ChunkBoundary";
import { hasValidCoords } from "./coords";
import { useFullMapHref } from "./fullMapLink";
const EventLocationMap = lazyChunk(() => import("./EventLocationMap"));

function formatDateTime(value, locale) {
  if (!value) return "–";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleString(locale === "en" ? "en-GB" : "pl-PL", { dateStyle: "medium", timeStyle: "short" });
}

/** Event preview Dialog: dates, description, place + mini map, [Edit] [Open full map] (map.view) or [Show on map]. */
export default function EventPreviewModal({ event, locale, canManageEvents = false, onClose, onEdit, onShowMap }) {
  const { t } = useTranslation();
  // With map.view the preview links to the full-page map focused on the event (F8).
  const fullMap = useFullMapHref(event);
  if (!event) return null;
  const hasLocation = hasValidCoords(event.location);
  const place =
    event.location?.display_name ||
    (hasLocation ? `${Number(event.location.lat).toFixed(4)}, ${Number(event.location.lon).toFixed(4)}` : null);

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={event.title || "–"}
      footer={
        <>
          {fullMap ? (
            <Link className="btn btn--ghost btn--md" to={fullMap}>
              {t("events.openFullMapPage", "Open full map")}
            </Link>
          ) : (
            hasLocation &&
            onShowMap && (
              <Button variant="ghost" onClick={() => onShowMap(event)}>
                {t("events.openFullMap", "Show on map")}
              </Button>
            )
          )}
          <Button variant="secondary" onClick={onClose}>
            {t("common.close", "Close")}
          </Button>
          {canManageEvents && onEdit && <Button onClick={onEdit}>{t("common.edit", "Edit")}</Button>}
        </>
      }
    >
      <dl className="event-preview">
        <dt>{t("events.previewStart", "Start")}</dt>
        <dd>{formatDateTime(event.startAt, locale)}</dd>
        {event.endAt && (
          <>
            <dt>{t("events.previewEnd", "End")}</dt>
            <dd>{formatDateTime(event.endAt, locale)}</dd>
          </>
        )}
        {event.description && (
          <>
            <dt>{t("events.form.descriptionLabel", "Description")}</dt>
            <dd className="event-preview__description">{event.description}</dd>
          </>
        )}
        {place && (
          <>
            <dt>{t("events.previewLocation", "Location")}</dt>
            <dd>{place}</dd>
          </>
        )}
      </dl>
      {hasLocation && (
        <div className="event-preview__map">
          <ChunkBoundary compact>
            <Suspense fallback={<div className="event-preview__map-placeholder" aria-hidden="true" />}>
              <EventLocationMap location={event.location} title={event.title} />
            </Suspense>
          </ChunkBoundary>
        </div>
      )}
    </Dialog>
  );
}
