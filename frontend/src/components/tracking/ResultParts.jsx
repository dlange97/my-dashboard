import React from "react";
import { Badge, Button, Checkbox, IconButton, Menu } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { formatPrice, isKnownPortal, safeHref, statusText } from "../../utils/tracking";
import { MAX_COMPARED, priceChange } from "../../utils/trackingResults";

/** Pieces of a result shared by the card, the table and the comparison. Text from the web is always a text node. */

const Of = ({ item }) => <span className="visually-hidden">: {item.title}</span>;

export function SourceLink({ item, property }) {
  const { t } = useTranslation();
  const href = safeHref(item.url);
  return (
    <>
      {href ? (
        <a className="tracking-card__source" href={href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
          <span className="visually-hidden">{t("tracking.sourceLabel", "Source")}: </span>
          {item.domain} <span aria-hidden="true">↗</span>
          <span className="visually-hidden"> {t("tracking.opensNewTab", "(opens in a new tab)")}, {item.title}</span>
        </a>
      ) : (
        <span>{item.domain}</span>
      )}
      {property && !isKnownPortal(item.domain) && <Badge variant="warning">{t("tracking.unknownSite", "unknown site")}</Badge>}
    </>
  );
}

export function Flags({ item, property, outside }) {
  const { t } = useTranslation();
  return (
    <>
      {item.isNew && <Badge variant="primary">{t("tracking.new.badge", "New")}</Badge>}
      {outside && <Badge>{t("tracking.outside", "outside the criteria")}</Badge>}
      {item.status && <Badge variant={item.status === "rejected" ? "neutral" : "success"}>{t(...statusText(item.status, property))}</Badge>}
    </>
  );
}

/** "cheaper by …" in words and an arrow, never as an invitation to act (SR-ZB22). Opens the price history. */
export function PriceChange({ item, onOpen }) {
  const { t, locale } = useTranslation();
  const change = priceChange(item);
  if (!change) return null;
  const amount = formatPrice(locale, Math.abs(change.diff), item.currency);
  let text = change.diff < 0 ? `↓ ${t("tracking.price.down", "{amount} cheaper", { amount })}` : `↑ ${t("tracking.price.up", "{amount} more expensive", { amount })}`;
  if (change.suspicious) text = t("tracking.price.suspicious", "big difference, possibly misread");
  return (
    <button type="button" className="tracking-change" onClick={() => onOpen("prices", item)}>
      {text}
      <span className="visually-hidden">, {t("tracking.price.history", "Price history")}: {item.title}</span>
    </button>
  );
}

export function SaveButton({ item, onState }) {
  const { t } = useTranslation();
  if (item.state === "hidden") {
    return <Button variant="secondary" onClick={() => onState(item, "active")}>{t("tracking.restore", "Restore")}<Of item={item} /></Button>;
  }
  const saved = item.state === "saved";
  return (
    <Button variant="secondary" aria-pressed={saved} onClick={() => onState(item, saved ? "active" : "saved")}>
      {saved ? t("tracking.saved", "★ Saved") : t("tracking.save", "☆ Save")}<Of item={item} />
    </Button>
  );
}

export function ComparePick({ item, picked, onPick, compact = false }) {
  const { t } = useTranslation();
  const checked = picked.includes(item.id);
  return (
    <Checkbox
      className="tracking-pick"
      checked={checked}
      disabled={!checked && picked.length >= MAX_COMPARED}
      onChange={() => onPick(checked ? picked.filter((id) => id !== item.id) : [...picked, item.id])}
      label={<><span className={compact ? "visually-hidden" : undefined}>{t("tracking.compare", "Compare")}</span><Of item={item} /></>}
    />
  );
}

/** "⋯" of a result: what is not allowed for the person is not listed (the server checks it anyway, SR-ZA10). */
export function ResultMenu({ item, property, can, onOpen, onState }) {
  const { t } = useTranslation();
  const items = [
    can.annotate && { id: "annotate", label: t("tracking.annotate", "Status and note"), onSelect: () => onOpen("annotate", item) },
    can.events && { id: "event", label: property ? t("tracking.plan.viewing", "Plan a viewing") : t("tracking.plan.event", "Add an event"), onSelect: () => onOpen("event", item) },
    can.todos && { id: "todo", label: t("tracking.plan.todo", "Add a task"), onSelect: () => onOpen("todo", item) },
    item.price && { id: "prices", label: t("tracking.price.history", "Price history"), onSelect: () => onOpen("prices", item) },
    can.annotate && { id: "hide", label: t("tracking.hide", "Hide"), onSelect: () => onState(item, "hidden") },
  ].filter(Boolean);
  if (item.state === "hidden" || items.length === 0) return null;
  const label = t("tracking.more", "More actions: {title}", { title: item.title });
  return <Menu label={label} items={items} trigger={({ ref, props }) => <IconButton ref={ref} icon="more" size="md" variant="ghost" label={label} title="" {...props} />} />;
}
