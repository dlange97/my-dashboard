import React from "react";
import { Badge, Dialog } from "../ui";
import { MQ, useMediaQuery } from "../../hooks/useMediaQuery";
import { useTranslation } from "../../context/TranslationContext";
import { formatArea, formatPrice, formatWhen, statusText } from "../../utils/tracking";
import { lowest, mainCurrency, priceChange, pricePerM2 } from "../../utils/trackingResults";
import { SourceLink } from "./ResultParts";

/** 2 to 4 saved results side by side; on a phone feature by feature, so nothing scrolls sideways. */
export default function CompareDialog({ items, property, onClose }) {
  const { t, locale } = useTranslation();
  const wide = useMediaQuery(MQ.md);
  const missing = t("tracking.compare.missing", "no data");
  const minPrice = lowest(items, (i) => i.price);
  const minPpm = lowest(items, pricePerM2);
  const currency = mainCurrency(items);
  const isLowest = (item, value, min) => min !== null && item.currency === currency && value === min;
  const best = <Badge variant="success">{t("tracking.compare.lowest", "lowest")}</Badge>;
  const known = (value) => value ?? missing;

  const rows = [
    [t("tracking.col.price", "Price"), (i) => {
      if (!i.price) return t("tracking.unknown", "unknown");
      const text = formatPrice(locale, i.price, i.currency);
      if (isLowest(i, i.price, minPrice)) return <>{text} {best}</>;
      return minPrice !== null && i.currency === currency ? `${text} (+${formatPrice(locale, i.price - minPrice, currency)})` : text;
    }],
    property && [t("tracking.col.ppm", "Price per m²"), (i) => (pricePerM2(i) ? <>{formatPrice(locale, pricePerM2(i), i.currency)} {isLowest(i, pricePerM2(i), minPpm) && best}</> : missing)],
    property && [t("tracking.col.area", "Area"), (i) => (i.areaM2 ? formatArea(locale, i.areaM2) : missing)],
    property && [t("tracking.field.rooms", "Rooms"), (i) => known(i.rooms)],
    [t("tracking.col.location", "Location"), (i) => known(i.location)],
    [t("tracking.price.change", "Price change"), (i) => (priceChange(i) ? `${formatPrice(locale, i.previousPrice, i.currency)} → ${formatPrice(locale, i.price, i.currency)}` : t("tracking.price.none", "no change recorded"))],
    [t("tracking.status", "Status"), (i) => t(...statusText(i.status ?? "none", property))],
    [t("tracking.note.short", "Note"), (i) => (i.note ? <span className="tracking-note">{i.note}</span> : "–")],
    [t("tracking.col.first", "Found"), (i) => formatWhen(locale, i.firstSeenAt)],
    [t("tracking.sourceLabel", "Source"), (i) => <SourceLink item={i} property={property} />],
  ].filter(Boolean);

  return (
    <Dialog open onClose={onClose} size="lg" title={t("tracking.compare.title", "Comparison")}>
      {wide ? (
        // Focus starts at the top, not on the first link at the bottom.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div className="data-table-wrap" role="region" aria-label={t("tracking.compare.title", "Comparison")} tabIndex={0} data-autofocus>
          <table className="data-table tracking-compare">
            <thead>
              <tr>
                <th scope="col"><span className="visually-hidden">{t("tracking.compare.feature", "Feature")}</span></th>
                {items.map((item) => <th key={item.id} scope="col">{item.title}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, show]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  {items.map((item) => <td key={item.id}>{show(item)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <ol className="tracking-compare__names" tabIndex={-1} data-autofocus>{items.map((item) => <li key={item.id}>{item.title}</li>)}</ol>
          <dl className="tracking-compare__list">
            {rows.map(([name, show]) => (
              <div key={name}>
                <dt>{name}</dt>
                {items.map((item, index) => <dd key={item.id}>{index + 1}. {show(item)}</dd>)}
              </div>
            ))}
          </dl>
        </>
      )}
      <p className="tracking-card__meta">{t("tracking.readByMachine", "Data read automatically. Check it at the source.")}</p>
    </Dialog>
  );
}
