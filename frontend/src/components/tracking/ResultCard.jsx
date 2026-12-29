import React from "react";
import { Badge, Button } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { formatPrice, formatWhen, isKnownPortal, safeHref } from "../../utils/tracking";

/** One found item: only facts and the link to the source. Everything from the web is plain text (SR-T06). */
export default function ResultCard({ item, type, canManage, onState }) {
  const { t, locale } = useTranslation();
  const href = safeHref(item.url);
  const facts = [
    item.areaM2 && `${item.areaM2} m²`,
    item.rooms && t("tracking.roomsShort", "{count} rooms", { count: item.rooms }),
    item.location,
  ].filter(Boolean);

  return (
    <li className="tracking-card">
      {(item.isNew || type === "real_estate") && (
        <p className="tracking-card__top">
          {item.isNew && <Badge>{t("tracking.new.badge", "New")}</Badge>}
          {type === "real_estate" && (
            <span className="tracking-card__price">
              {item.price ? formatPrice(locale, item.price, item.currency) : t("tracking.priceUnknown", "price unknown")}
            </span>
          )}
        </p>
      )}
      <h3 className="tracking-card__title">{item.title}</h3>
      {facts.length > 0 && <p className="tracking-card__meta">{facts.join(" · ")}</p>}
      <p className="tracking-card__meta">
        {t("tracking.firstSeen", "first seen {when}", { when: formatWhen(locale, item.firstSeenAt) })}
      </p>
      <p>
        {href ? (
          <a className="tracking-card__source" href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
            {t("tracking.source", "Source: {domain}", { domain: item.domain })} <span aria-hidden="true">↗</span>
            <span className="visually-hidden"> {t("tracking.opensNewTab", "(opens in a new tab)")}</span>
          </a>
        ) : (
          item.domain
        )}
        {type === "real_estate" && !isKnownPortal(item.domain) && (
          <Badge variant="warning">{t("tracking.unknownSite", "unknown site")}</Badge>
        )}
      </p>
      {canManage && (
        <div className="tracking-actions">
          <Button variant="secondary" aria-pressed={item.state === "saved"} onClick={() => onState(item, item.state === "saved" ? "active" : "saved")}>
            {item.state === "saved" ? t("tracking.saved", "★ Saved") : t("tracking.save", "☆ Save")}
          </Button>
          <Button variant="ghost" onClick={() => onState(item, item.state === "hidden" ? "active" : "hidden")}>
            {item.state === "hidden" ? t("tracking.restore", "Restore") : t("tracking.hide", "Hide")}
          </Button>
        </div>
      )}
    </li>
  );
}
