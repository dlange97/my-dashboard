import { isKnownPortal, safeHref } from "./tracking";

/**
 * A result turned into the first values of an event or a task. Text from the web leaves tracking here and may reach a
 * push message or an e-mail when shared, so addresses are removed from it (SR-ZA03). The shared note never goes along
 * (SR-ZB11). Nothing here saves anything.
 */
const ABBREVIATION = /(^|[^\p{L}])(ul|al|os|pl|gen|im|ks|św|woj|pow)\.(?=\p{Lu})/giu;
const ADDRESS = /[a-z][a-z0-9+.-]*:\/\/\S*|(?:javascript|vbscript|data|mailto|tel):\S*|www[.．。]\S*|[\p{L}\p{N}_-]+(?:[.．。][\p{L}\p{N}_-]+)*[.．。]\p{L}{2,}(?:[/:?#]\S*)?/giu;

export function withoutAddresses(text, maxLength) {
  return String(text ?? "")
    // "ul.Krakowska" is a street, not a domain.
    .replace(ABBREVIATION, "$1$2. ")
    .replace(ADDRESS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
}

/** Seeds of EventForm. */
export function eventSeed(item, { property, price, t }) {
  const title = withoutAddresses(item.title, 200);
  const place = withoutAddresses(item.location, 120);
  const href = safeHref(item.url);
  const lines = [
    item.priceTrackable === false
      ? t("tracking.plan.redirect", "Source according to the search: {domain} (not confirmed), link through a Google redirect", { domain: item.domain })
      : t("tracking.source", "Source: {domain}", { domain: item.domain }),
    href,
    t("tracking.plan.price", "Price when saved: {price}", { price: price ?? t("tracking.unknown", "unknown") }),
    t("tracking.plan.check", "Data from a web search, check it at the source."),
  ];
  return {
    seedTitle: (property ? t("tracking.plan.viewingTitle", "Viewing: {title}", { title }) : title).slice(0, 255),
    seedLocation: place ? { display_name: place, lat: null, lon: null } : null,
    seedDescription: lines.filter(Boolean).join("\n").slice(0, 2500),
  };
}

/** Text of a task. Only a known portal is named: another domain would travel into notifications. */
export function todoSeed(item, { property, t }) {
  const title = withoutAddresses(item.title, 400);
  const text = property ? t("tracking.plan.call", "Call: {title}", { title }) : t("tracking.plan.check.title", "Check: {title}", { title });
  return (isKnownPortal(item.domain) ? `${text} (${item.domain})` : text).slice(0, 500);
}
