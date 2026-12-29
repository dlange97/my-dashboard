import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, Field, Input, Select, Textarea, useToast } from "../ui";
import { emptyForm, ERROR_CODES, filtersFromForm, formFromTopic, KNOWN_PORTALS } from "../../utils/tracking";
import { violationsToErrors } from "../../utils/violations";

const SOON = [
  ["cars", "Used cars", "make, year, mileage, price"],
  ["jobs", "Job offers", "position, place, salary"],
  ["prices", "Product price", "target price, shops"],
  ["flights", "Flights", "route, dates, price"],
  ["tickets", "Tickets and events", "artist, city, date"],
];

const TEMPLATES = [
  ["grants", "Grants and subsidies", "New calls for home energy storage subsidies in Lower Silesia"],
  ["tenders", "Public tenders", "New public tenders for small IT services in Poland"],
  ["plots", "Plots near a forest", "Plots for sale next to a forest within 40 km of Wrocław"],
  ["releases", "Releases and premieres", "Release dates of new e-book readers"],
];

/** Step 1 of a new topic: what to track. Types that are not built yet are shown as "coming soon". */
export function TypePicker({ onPick }) {
  const { t } = useTranslation();
  return (
    <div className="tracking-form">
      <h2 className="tracking-detail__title">{t("tracking.pickType", "What do you want to track?")}</h2>
      <div className="tracking-tiles">
        <button type="button" className="tracking-tile" onClick={() => onPick("real_estate")}>
          <strong>{t("tracking.type.real_estate", "Real estate")}</strong>
          <span>{t("tracking.type.real_estate.hint", "buy or rent: city, price, area, rooms")}</span>
        </button>
        <button type="button" className="tracking-tile" onClick={() => onPick("custom")}>
          <strong>{t("tracking.type.custom", "Own topic")}</strong>
          <span>{t("tracking.type.custom.hint", "describe in your words what to look for")}</span>
        </button>
        {SOON.map(([id, name, hint]) => (
          <button key={id} type="button" className="tracking-tile" disabled>
            <strong>{t(`tracking.soon.${id}`, name)}</strong>
            <span>{t(`tracking.soon.${id}.hint`, hint)}</span>
            <em>{t("tracking.soon", "coming soon")}</em>
          </button>
        ))}
      </div>
      <h3 className="tracking-subtitle">{t("tracking.templates", "Ideas for an own topic")}</h3>
      <div className="tracking-actions">
        {TEMPLATES.map(([id, name, query]) => (
          <Button
            key={id}
            variant="secondary"
            onClick={() => onPick("custom", { name: t(`tracking.template.${id}`, name), query: t(`tracking.template.${id}.query`, query) })}
          >
            {t(`tracking.template.${id}`, name)}
          </Button>
        ))}
      </div>
    </div>
  );
}

export default function TopicForm({ type, topic, template, instanceId, meta }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  // The version the form was filled from: a change made elsewhere meanwhile is a conflict, never overwritten silently.
  const [version, setVersion] = useState(topic?.version);
  const [form, setForm] = useState(() => (topic ? formFromTopic(topic) : emptyForm(type, template)));
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const kind = topic?.type ?? type;

  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));
  const toggle = (key, value) => setForm((f) => ({ ...f, [key]: f[key].includes(value) ? f[key].filter((v) => v !== value) : [...f[key], value] }));

  const canCheck = Boolean(meta?.enabled && meta.providers.some((p) => p.state === "ready"));
  const offerCheck = (id) =>
    toast.show({
      message: t("tracking.criteria.saved", "Criteria saved. The results stayed."),
      variant: "success",
      action: canCheck
        ? {
            label: t("tracking.run", "Check now"),
            onClick: () =>
              api
                .runTrackingTopic(id, instanceId)
                .catch((error) => toast.error(ERROR_CODES[error?.code] ? t(...ERROR_CODES[error.code]) : t("tracking.error.generic", "That did not work. Try again.")))
                .finally(() => client.invalidateQueries({ queryKey: queryKeys.tracking(instanceId) })),
          }
        : undefined,
    });
  const keepAfterConflict = async () => {
    try {
      setVersion((await api.getTrackingTopic(topic.id, instanceId)).version);
      setFailure(t("tracking.criteria.conflict", "Someone changed this topic in the meantime. Your values are still in the fields. Save again to keep them."));
    } catch {
      setFailure(t("tracking.error.generic", "That did not work. Try again."));
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    const missing = {};
    if (!form.name.trim()) missing.name = t("tracking.required", "This field is required.");
    if (kind === "real_estate" && !form.city.trim()) missing.city = t("tracking.required", "This field is required.");
    if (kind === "custom" && !form.query.trim()) missing.query = t("tracking.required", "This field is required.");
    setErrors(missing);
    setFailure(null);
    if (Object.keys(missing).length) return undefined;

    const body = { name: form.name.trim(), schedule: form.schedule, filters: filtersFromForm(kind, form) };
    setBusy(true);
    try {
      const saved = topic
        ? await api.updateTrackingTopic(topic.id, { ...body, version }, instanceId)
        : await api.createTrackingTopic({ type: kind, ...body }, instanceId);
      await client.invalidateQueries({ queryKey: queryKeys.tracking(instanceId) });
      if (topic) offerCheck(saved.id);
      navigate(`/tracking/${saved.id}`);
    } catch (error) {
      setBusy(false);
      if (topic && error?.code === "version_conflict") return keepAfterConflict();
      const { fields } = violationsToErrors(error);
      // "filters.city" belongs to the field "city".
      Object.keys(fields).forEach((name) => (fields[name.replace(/^filters\./, "")] = fields[name]));
      setErrors(fields);
      setFailure(ERROR_CODES[error?.code] ? t(...ERROR_CODES[error.code]) : t("tracking.error.save", "Not saved. Check the fields and try again."));
    }
    return undefined;
  };

  const input = (key, label, props = {}) => (
    <Field label={label} error={errors[key]}>
      <Input value={form[key]} onChange={set(key)} {...props} />
    </Field>
  );
  const select = (key, label, options) => (
    <Field label={label} error={errors[key]}>
      <Select value={form[key]} onChange={set(key)}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>{text}</option>
        ))}
      </Select>
    </Field>
  );
  const chips = (key, label, options) => (
    <fieldset className="tracking-chips">
      <legend>{label}</legend>
      {options.map(([value, text]) => (
        <button key={value} type="button" className="tracking-chip" aria-pressed={form[key].includes(value)} onClick={() => toggle(key, value)}>
          {text}
        </button>
      ))}
    </fieldset>
  );
  const commas = t("tracking.commas", "Separate with commas, at most 10.");

  return (
    <form className="tracking-form" onSubmit={submit} noValidate>
      {topic && (
        <Alert variant="info">
          {t("tracking.criteria.keep", "Changing the criteria does not remove results. Those that no longer match are marked “outside the criteria”. Saving does not start a check.")}
        </Alert>
      )}
      <h2 className="tracking-detail__title">
        {kind === "custom" ? t("tracking.type.custom", "Own topic") : t("tracking.type.real_estate", "Real estate")}
      </h2>
      {failure && <Alert variant="error" live="assertive">{failure}</Alert>}
      {input("name", t("tracking.field.name", "Name"), { maxLength: 100 })}

      {kind === "real_estate" ? (
        <>
          <div className="tracking-row">
            {select("deal", t("tracking.field.deal", "Deal"), [["sale", t("tracking.deal.sale", "Buy")], ["rent", t("tracking.deal.rent", "Rent")]])}
            {select("propertyType", t("tracking.field.propertyType", "Property"), [
              ["flat", t("tracking.property.flat", "Flat")],
              ["house", t("tracking.property.house", "House")],
              ["plot", t("tracking.property.plot", "Plot")],
            ])}
          </div>
          <div className="tracking-row">
            {input("city", t("tracking.field.city", "City"), { maxLength: 60 })}
            {input("district", t("tracking.field.district", "District"), { maxLength: 60 })}
          </div>
          <div className="tracking-row">
            {input("priceMin", t("tracking.field.priceMin", "Price from (PLN)"), { inputMode: "numeric" })}
            {input("priceMax", t("tracking.field.priceMax", "Price to (PLN)"), { inputMode: "numeric" })}
          </div>
          <div className="tracking-row">
            {input("areaMin", t("tracking.field.areaMin", "Area from (m²)"), { inputMode: "numeric" })}
            {input("areaMax", t("tracking.field.areaMax", "Area to (m²)"), { inputMode: "numeric" })}
          </div>
          {form.propertyType !== "plot" && chips("rooms", t("tracking.field.rooms", "Rooms"), [[1, "1"], [2, "2"], [3, "3"], [4, "4+"]])}
          <details>
            <summary>{t("tracking.moreFilters", "More filters (best effort)")}</summary>
            <div className="tracking-form">
              <div className="tracking-row">
                {select("market", t("tracking.field.market", "Market"), [["any", t("tracking.any", "Any")], ["primary", t("tracking.market.primary", "New build")], ["secondary", t("tracking.market.secondary", "Resale")]])}
                {select("seller", t("tracking.field.seller", "Seller"), [["any", t("tracking.any", "Any")], ["private", t("tracking.seller.private", "Private")], ["agency", t("tracking.seller.agency", "Agency")]])}
              </div>
              <div className="tracking-row">
                {input("floorMin", t("tracking.field.floorMin", "Floor from"), { inputMode: "numeric" })}
                {input("floorMax", t("tracking.field.floorMax", "Floor to"), { inputMode: "numeric" })}
                {input("yearMin", t("tracking.field.yearMin", "Built after"), { inputMode: "numeric" })}
              </div>
              {chips("amenities", t("tracking.field.amenities", "Amenities"), [
                ["balcony", t("tracking.amenity.balcony", "Balcony")],
                ["elevator", t("tracking.amenity.elevator", "Lift")],
                ["garage", t("tracking.amenity.garage", "Garage")],
                ["garden", t("tracking.amenity.garden", "Garden")],
              ])}
              {input("excludeWords", t("tracking.field.excludeWords", "Skip words"), { placeholder: commas })}
            </div>
          </details>
        </>
      ) : (
        <>
          <Field label={t("tracking.field.query", "What to look for")} error={errors.query}>
            <Textarea rows={3} maxLength={500} value={form.query} onChange={set("query")} />
          </Field>
          {input("mustInclude", t("tracking.field.mustInclude", "Must mention"), { placeholder: commas })}
          {input("excludeWords", t("tracking.field.excludeWords", "Skip words"), { placeholder: commas })}
          <div className="tracking-row">
            {select("maxAgeDays", t("tracking.field.maxAge", "Not older than"), [
              ["7", t("tracking.age.7", "7 days")],
              ["30", t("tracking.age.30", "30 days")],
              ["90", t("tracking.age.90", "90 days")],
              ["", t("tracking.any", "Any")],
            ])}
            {select("language", t("tracking.field.language", "Language"), [["pl", "polski"], ["en", "English"]])}
          </div>
        </>
      )}

      <Field label={t("tracking.field.domains", "Only these sites")} error={errors.domains} hint={t("tracking.domains.hint", "Empty = the whole web. Known sites protect best against fake offers.")}>
        <Textarea rows={2} value={form.domains} onChange={set("domains")} />
      </Field>
      {kind === "real_estate" && (
        <Button variant="ghost" onClick={() => setForm((f) => ({ ...f, domains: KNOWN_PORTALS.join(", ") }))}>
          {t("tracking.domains.known", "Use known property portals")}
        </Button>
      )}
      {select("schedule", t("tracking.field.schedule", "How often"), [
        ["weekly", t("tracking.schedule.weekly", "Once a week")],
        ["daily", t("tracking.schedule.daily", "Every day")],
        ["manual", t("tracking.schedule.manual", "Only by hand")],
      ])}
      <Alert variant="info">
        {t("tracking.privacy", "The criteria are sent to external search and AI providers (outside the EU). Do not enter personal data.")}
      </Alert>
      <div className="tracking-actions">
        <Button type="submit" loading={busy}>{topic ? t("common.save", "Save") : canCheck ? t("tracking.saveAndSearch", "Save and search") : t("tracking.saveTopic", "Save topic")}</Button>
        <Button variant="ghost" onClick={() => navigate(topic ? `/tracking/${topic.id}` : "/tracking")}>{t("common.cancel", "Cancel")}</Button>
      </div>
    </form>
  );
}
