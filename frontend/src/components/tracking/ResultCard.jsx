import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import { formatArea, formatPrice, formatWhen } from "../../utils/tracking";
import { pricePerM2 } from "../../utils/trackingResults";
import { ComparePick, Flags, PriceChange, ResultMenu, SaveButton, SourceLink } from "./ResultParts";

/** One found item: only facts and the link to the source. Everything from the web is plain text (SR-T06). */
export default function ResultCard({ item, property, outside, can, picked, onPick, onOpen, onState }) {
  const { t, locale } = useTranslation();
  const perM2 = property && pricePerM2(item);
  const facts = [
    item.areaM2 && formatArea(locale, item.areaM2),
    perM2 && `${formatPrice(locale, perM2, item.currency)}/m²`,
    item.rooms && t("tracking.roomsShort", "{count} rooms", { count: item.rooms }),
    item.location,
  ].filter(Boolean);

  return (
    <li className="tracking-card">
      <div className="tracking-card__top">
        {(property || item.price) && (
          <span className="tracking-card__price">{item.price ? formatPrice(locale, item.price, item.currency) : t("tracking.priceUnknown", "price unknown")}</span>
        )}
        <PriceChange item={item} onOpen={onOpen} />
        <Flags item={item} property={property} outside={outside} />
      </div>
      <h3 className="tracking-card__title" id={`result-${item.id}`} tabIndex={-1}>{item.title}</h3>
      {facts.length > 0 && <p className="tracking-card__meta">{facts.join(" · ")}</p>}
      {item.note && <p className="tracking-note"><strong>{t("tracking.note.short", "Note")}:</strong> {item.note}</p>}
      <p className="tracking-card__meta">
        {t("tracking.firstSeen", "first seen {when}", { when: formatWhen(locale, item.firstSeenAt) })}
        {item.lastSeenAt && ` · ${t("tracking.lastSeen", "last seen {when}", { when: formatWhen(locale, item.lastSeenAt) })}`}
      </p>
      <div className="tracking-card__actions">
        <SourceLink item={item} property={property} />
        {onPick && <ComparePick item={item} picked={picked} onPick={onPick} />}
        {can.annotate && <SaveButton item={item} onState={onState} />}
        <ResultMenu item={item} property={property} can={can} onOpen={onOpen} onState={onState} />
      </div>
    </li>
  );
}
