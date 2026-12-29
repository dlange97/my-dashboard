import React from "react";
import "../ui/DataList.css";
import { useTranslation } from "../../context/TranslationContext";
import { formatArea, formatDay, formatPrice } from "../../utils/tracking";
import { pricePerM2 } from "../../utils/trackingResults";
import { ComparePick, Flags, PriceChange, ResultMenu, SaveButton, SourceLink } from "./ResultParts";

/** Many offers at once, from 768 px. A column exists only when at least one result has a value for it. */
export default function ResultsTable({ items, caption, property, isOutside, can, sort, dir, onSort, picked, onPick, onOpen, onState }) {
  const { t, locale } = useTranslation();
  const columns = [
    { key: "price", header: t("tracking.col.price", "Price"), value: (i) => i.price, show: (i) => <>{i.price ? formatPrice(locale, i.price, i.currency) : t("tracking.unknown", "unknown")}<PriceChange item={i} onOpen={onOpen} /></> },
    { key: "ppm", header: t("tracking.col.ppm", "Price per m²"), value: (i) => property && pricePerM2(i), show: (i) => formatPrice(locale, pricePerM2(i), i.currency) },
    { key: "area", header: t("tracking.col.area", "Area"), value: (i) => i.areaM2, show: (i) => formatArea(locale, i.areaM2) },
    { key: "rooms", header: t("tracking.field.rooms", "Rooms"), value: (i) => i.rooms, show: (i) => i.rooms },
  ].filter((column) => items.some(column.value));

  const heading = (key, header) => {
    const sorted = sort === key ? dir : null;
    return (
      <th key={key} scope="col" className={columns.some((c) => c.key === key) ? "tracking-table__number" : undefined} aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className="data-table__sort" onClick={() => onSort(key)}>
          {header}
          <span aria-hidden="true">{sorted ? (sorted === "asc" ? " ▲" : " ▼") : ""}</span>
        </button>
      </th>
    );
  };

  return (
    // A scrolling region must be reachable with the keyboard.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="data-table-wrap tracking-table" role="region" aria-label={t("tracking.table.scroll", "Table of results, can be scrolled sideways")} tabIndex={0}>
      <table className="data-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {onPick && <th scope="col">{t("tracking.compare", "Compare")}</th>}
            {heading("title", t("tracking.col.title", "Listing"))}
            {columns.map((column) => heading(column.key, column.header))}
            {heading("first", t("tracking.col.first", "Found"))}
            <th scope="col">{t("tracking.sourceLabel", "Source")}</th>
            <th scope="col"><span className="visually-hidden">{t("tracking.col.actions", "Actions")}</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              {onPick && <td><ComparePick item={item} picked={picked} onPick={onPick} compact /></td>}
              <td className="tracking-table__title">
                <strong id={`result-${item.id}`} tabIndex={-1}>{item.title}</strong>
                {item.location && <span className="tracking-card__meta">{item.location}</span>}
                {item.note && <span className="tracking-note">{item.note}</span>}
                <span className="tracking-card__top"><Flags item={item} property={property} outside={isOutside(item)} /></span>
              </td>
              {columns.map((column) => (
                <td key={column.key} className="tracking-table__number">{column.value(item) || column.key === "price" ? column.show(item) : "–"}</td>
              ))}
              <td>{formatDay(locale, item.firstSeenAt)}</td>
              <td><SourceLink item={item} property={property} /></td>
              <td>
                <div className="tracking-table__actions">
                  {can.annotate && <SaveButton item={item} onState={onState} />}
                  <ResultMenu item={item} property={property} can={can} onOpen={onOpen} onState={onState} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
