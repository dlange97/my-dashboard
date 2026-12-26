import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import { IconButton, Menu } from "../ui";
import { hasValidCoords } from "./coords";

const localeTag = (locale) => (locale === "en" ? "en-GB" : "pl-PL");

function timeRange(event, locale) {
  if (!event.startAt) return null;
  const start = new Date(event.startAt);
  const fmt = new Intl.DateTimeFormat(localeTag(locale), { hour: "2-digit", minute: "2-digit" });
  const end = event.endAt ? new Date(event.endAt) : null;
  return end && !Number.isNaN(end.getTime()) ? `${fmt.format(start)}–${fmt.format(end)}` : fmt.format(start);
}

/** One event in the grouped list: date badge, title (opens preview), meta, ⋯ menu. */
export default React.memo(function EventRow({ event, canManage, canShare, onOpen, onEdit, onShare, onShowMap, onDelete }) {
  const { t, locale } = useTranslation();
  const start = event.startAt ? new Date(event.startAt) : null;
  const place = event.location?.display_name?.split(",")[0];
  const items = [
    ...(canManage ? [{ id: "edit", label: t("common.edit", "Edit"), onSelect: () => onEdit(event) }] : []),
    ...(canManage && canShare ? [{ id: "share", label: t("common.share", "Share"), onSelect: () => onShare(event) }] : []),
    ...(hasValidCoords(event.location) ? [{ id: "map", label: t("events.openFullMap", "Show on map"), onSelect: () => onShowMap(event) }] : []),
    ...(canManage
      ? [{ type: "separator", id: "sep" }, { id: "delete", label: t("events.delete.menu", "Delete…"), danger: true, onSelect: () => onDelete(event) }]
      : []),
  ];

  return (
    <li className="event-row">
      {start && (
        <time className="event-row__date" dateTime={event.startAt}>
          <span className="event-row__day">{start.getDate()}</span>
          <span className="event-row__weekday">
            {new Intl.DateTimeFormat(localeTag(locale), { weekday: "short" }).format(start)}
          </span>
        </time>
      )}
      <div className="event-row__body">
        <button type="button" className="event-row__title" onClick={() => onOpen(event)}>
          {event.title || "–"}
        </button>
        <p className="event-row__meta">
          {timeRange(event, locale)}
          {place && <span> · {place}</span>}
        </p>
      </div>
      {items.length > 0 && (
        <Menu
          items={items}
          label={t("events.actionsFor", "Actions for {name}", { name: event.title })}
          trigger={({ ref, props }) => (
            <IconButton
              ref={ref}
              icon="more"
              variant="ghost"
              label={t("events.actionsFor", "Actions for {name}", { name: event.title })}
              {...props}
            />
          )}
        />
      )}
    </li>
  );
});
