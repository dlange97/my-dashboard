import React, { useEffect, useState } from "react";
import { Button, Dialog, Input, Segmented, Select } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { countFilters, EMPTY_FILTERS } from "../../utils/trackingResults";
import ResultsFilters from "./ResultsFilters";

const SORTS = [
  ["first:desc", "tracking.sort.newest", "Newest", () => true],
  ["price:asc", "tracking.sort.priceAsc", "Price, low to high", (i) => i.price],
  ["price:desc", "tracking.sort.priceDesc", "Price, high to low", (i) => i.price],
  ["ppm:asc", "tracking.sort.ppm", "Price per m², low to high", (i, property) => property && i.price && i.areaM2],
  ["area:desc", "tracking.sort.area", "Area, large to small", (i) => i.areaM2],
];

/** Tells a screen reader how many are left, half a second after the last change. */
function Announced({ text }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSaid(text), 500);
    return () => clearTimeout(timer);
  }, [text]);
  return <span role="status" className="visually-hidden">{said}</span>;
}

export default function ResultsToolbar({ state, onChange, query, onQuery, items, shown, total, property, wide, layout, onLayout }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { filters, view } = state;
  const count = countFilters(filters, view);
  const active = count > 0 || query.trim() !== "";
  const clear = () => {
    onQuery("");
    onChange({ filters: EMPTY_FILTERS });
  };
  const sortValue = `${state.sort}:${state.dir}`;
  const sorts = SORTS.filter(([value, , , available]) => value === sortValue || items.some((item) => available(item, property)) || value === "first:desc");
  const summary = active ? t("tracking.filters.shown", "Showing {shown} of {total}", { shown, total: items.length }) : t("tracking.filters.total", "Results: {count}", { count: shown });
  const fields = <ResultsFilters filters={filters} onChange={(next) => onChange({ filters: next })} items={items} view={view} property={property} />;

  return (
    <>
      <div className="tracking-toolbar">
        <Input type="search" className="tracking-toolbar__search" aria-label={t("tracking.search", "Search the results")} placeholder={t("tracking.search", "Search the results")} value={query} maxLength={100} autoComplete="off" onChange={(event) => onQuery(event.target.value)} />
        <Button variant="secondary" aria-expanded={wide ? open : undefined} aria-haspopup={wide ? undefined : "dialog"} aria-controls={wide && open ? "tracking-filters" : undefined} onClick={() => setOpen(!open)}>
          {count ? t("tracking.filters.count", "Filters ({count})", { count }) : t("tracking.filters", "Filters")}
        </Button>
        <Select
          className="tracking-toolbar__sort"
          aria-label={t("tracking.sort", "Sort")}
          value={sortValue}
          onChange={(event) => {
            const [sort, dir] = event.target.value.split(":");
            onChange({ sort, dir });
          }}
        >
          {sorts.map(([value, key, text]) => <option key={value} value={value}>{t(key, text)}</option>)}
          {!sorts.some(([value]) => value === sortValue) && <option value={sortValue}>{t("tracking.sort.column", "By column")}</option>}
        </Select>
        {wide && (
          <Segmented
            label={t("tracking.layout", "Layout")}
            value={layout}
            onChange={onLayout}
            options={[{ value: "cards", label: t("tracking.layout.cards", "Cards") }, { value: "table", label: t("tracking.layout.table", "Table") }]}
          />
        )}
      </div>
      {wide && open && <section id="tracking-filters" className="tracking-card" aria-label={t("tracking.filters", "Filters")}>{fields}</section>}
      {!wide && (
        <Dialog
          open={open}
          placement="bottom"
          title={t("tracking.filters", "Filters")}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={clear} disabled={!active}>{t("tracking.filters.clear", "Clear filters")}</Button>
              <Button onClick={() => setOpen(false)}>{t("tracking.filters.show", "Show results ({count})", { count: shown })}</Button>
            </>
          }
        >
          {fields}
        </Dialog>
      )}
      <div className="tracking-toolbar__summary">
        <p className="tracking-card__meta">{summary}</p>
        <Announced text={summary} />
        {active && <Button variant="ghost" onClick={clear}>{t("tracking.filters.clear", "Clear filters")}</Button>}
      </div>
      {total > items.length && (
        <p className="tracking-card__meta">{t("tracking.cutoff", "Showing the newest {shown} of {total}. Filters and sorting cover only these.", { shown: items.length, total })}</p>
      )}
    </>
  );
}
