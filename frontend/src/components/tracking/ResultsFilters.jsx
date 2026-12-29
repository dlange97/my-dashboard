import React, { useEffect, useState } from "react";
import { Checkbox, Field, Input, Select } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { parseAmount, statusText } from "../../utils/tracking";
import { STATUSES } from "../../utils/trackingResults";

/** Keeps what was typed ("650 000") while the filter works on the number. */
function Amount({ value, onChange, id, "aria-describedby": describedBy }) {
  const [text, setText] = useState(value ?? "");
  useEffect(() => {
    setText((current) => (parseAmount(current) === value ? current : (value ?? "")));
  }, [value]);
  return (
    <Input
      id={id}
      aria-describedby={describedBy}
      inputMode="decimal"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const amount = parseAmount(event.target.value);
        onChange(amount !== null && amount >= 0 ? amount : null);
      }}
    />
  );
}

/** Fields of the filters, in the panel (desktop) and in the sheet (phone). Fields without any data are left out. */
export default function ResultsFilters({ filters, onChange, items, view, property, idPrefix = "f" }) {
  const { t } = useTranslation();
  const set = (key) => (value) => onChange({ ...filters, [key]: value });
  const sites = [...new Set([...items.map((item) => item.domain), filters.site].filter(Boolean))].sort();
  const has = (key) => items.some((item) => item[key]);
  const amount = (key, label) => (
    <Field label={label} id={`${idPrefix}-${key}`}><Amount value={filters[key]} onChange={set(key)} /></Field>
  );
  const flag = (key, label) => <Checkbox label={label} checked={filters[key]} onChange={(event) => set(key)(event.target.checked)} />;

  return (
    <div className="tracking-filters">
      <div className="tracking-filters__fields">
        {has("price") && amount("priceMin", t("tracking.field.priceMin", "Price from (PLN)"))}
        {has("price") && amount("priceMax", t("tracking.field.priceMax", "Price to (PLN)"))}
        {has("areaM2") && amount("areaMin", t("tracking.field.areaMin", "Area from (m²)"))}
        {has("areaM2") && amount("areaMax", t("tracking.field.areaMax", "Area to (m²)"))}
        <Field label={t("tracking.filters.site", "Site")} id={`${idPrefix}-site`}>
          <Select value={filters.site} onChange={(event) => set("site")(event.target.value)}>
            <option value="">{t("tracking.filters.any", "All")}</option>
            {sites.map((site) => <option key={site} value={site}>{site}</option>)}
          </Select>
        </Field>
        {view === "saved" && (
          <Field label={t("tracking.status", "Status")} id={`${idPrefix}-status`}>
            <Select value={filters.status} onChange={(event) => set("status")(event.target.value)}>
              <option value="">{t("tracking.filters.any", "All")}</option>
              {["none", ...STATUSES].map((status) => <option key={status} value={status}>{t(...statusText(status, property))}</option>)}
            </Select>
          </Field>
        )}
      </div>
      {has("rooms") && (
        <fieldset className="tracking-chips">
          <legend>{t("tracking.field.rooms", "Rooms")}</legend>
          {[1, 2, 3, 4].map((n) => (
            <button
              key={n}
              type="button"
              className="tracking-chip"
              aria-pressed={filters.rooms.includes(n)}
              onClick={() => set("rooms")(filters.rooms.includes(n) ? filters.rooms.filter((r) => r !== n) : [...filters.rooms, n].sort())}
            >
              {n === 4 ? "4+" : n}
            </button>
          ))}
        </fieldset>
      )}
      <div className="tracking-actions">
        {has("price") && flag("priced", t("tracking.filters.priced", "Only with a price"))}
        {flag("criteria", t("tracking.filters.criteria", "Only matching the topic criteria"))}
        {has("previousPrice") && flag("changed", t("tracking.filters.changed", "Only with a price change"))}
      </div>
      <p className="tracking-card__meta">{t("tracking.filters.unknown", "A result without a value stays on the list, because it may match.")}</p>
    </div>
  );
}
