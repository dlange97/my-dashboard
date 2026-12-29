/**
 * Found results on the client: the state kept in the address, filters, sorting, comparison. Pure functions.
 * Texts are compared with `includes`, never with a pattern built from data (SR-ZA09).
 */
export const PER_PAGE = 100;
export const MAX_PAGES = 3;
export const MAX_COMPARED = 4;

export const VIEWS = ["new", "all", "saved", "hidden"];
export const STATUSES = ["to_view", "contacted", "viewed", "rejected"];
const SORTS = ["first", "price", "ppm", "area", "rooms", "title"];

export const EMPTY_FILTERS = {
  priceMin: null, priceMax: null, areaMin: null, areaMax: null, rooms: [], site: "", status: "", priced: false, criteria: false, changed: false,
};
const FLAGS = ["priced", "criteria", "changed"];
const AMOUNTS = ["priceMin", "priceMax", "areaMin", "areaMax"];

/** SR-ZA08: only known values are read from the address; anything else is ignored. The searched text is never there. */
export function readView(params) {
  const oneOf = (key, allowed, fallback) => (allowed.includes(params.get(key)) ? params.get(key) : fallback);
  const filters = { ...EMPTY_FILTERS };
  AMOUNTS.forEach((key) => {
    if (/^\d{1,10}(\.\d{1,2})?$/.test(params.get(key) ?? "")) filters[key] = Number(params.get(key));
  });
  FLAGS.forEach((key) => (filters[key] = params.get(key) === "1"));
  filters.rooms = [1, 2, 3, 4].filter((n) => (params.get("rooms") ?? "").split(",").includes(String(n)));
  filters.site = /^[a-z0-9.-]{1,253}$/.test(params.get("site") ?? "") ? params.get("site") : "";
  filters.status = oneOf("status", ["none", ...STATUSES], "");
  return { view: oneOf("view", VIEWS, "all"), sort: oneOf("sort", SORTS, "first"), dir: oneOf("dir", ["asc", "desc"], "desc"), filters };
}

/** Only what differs from the defaults goes into the address. */
export function writeView({ view, sort, dir, filters }) {
  const params = {};
  if (view !== "all") params.view = view;
  if (sort !== "first" || dir !== "desc") Object.assign(params, { sort, dir });
  AMOUNTS.forEach((key) => filters[key] !== null && (params[key] = String(filters[key])));
  FLAGS.forEach((key) => filters[key] && (params[key] = "1"));
  if (filters.rooms.length) params.rooms = filters.rooms.join(",");
  if (filters.site) params.site = filters.site;
  if (filters.status) params.status = filters.status;
  return params;
}

export const countFilters = (filters, view) =>
  [...AMOUNTS, ...FLAGS].filter((key) => filters[key] !== null && filters[key] !== false).length +
  (filters.rooms.length ? 1 : 0) + (filters.site ? 1 : 0) + (filters.status && view === "saved" ? 1 : 0);

/** All results of a tab, at most 3 pages, one after another; a result that moved between pages appears once (SR-ZA11). */
export async function loadResults(getPage) {
  const first = await getPage(1);
  const items = [...first.items];
  for (let page = 2; page <= Math.min(MAX_PAGES, Math.ceil(first.total / PER_PAGE)); page += 1) {
    items.push(...(await getPage(page)).items);
  }
  return { ...first, items: [...new Map(items.map((item) => [item.id, item])).values()] };
}

/** Prices are compared only in PLN, as on the server; another currency counts as unknown. */
const pln = (item) => (item.currency === "PLN" ? item.price : null);
const within = (value, min, max) => value === null || value === undefined || ((min ?? null) === null || value >= min) && ((max ?? null) === null || value <= max);
const inRooms = (rooms, wanted) => !rooms || !wanted?.length || wanted.includes(Math.min(rooms, 4));
const inDomains = (domain, domains) => !domains?.length || domains.some((d) => domain === d || domain.endsWith(`.${d}`));

/** The rule of ResultFilter (server) for results found under earlier criteria; shared cases: criteria-cases.json. */
export function matchesCriteria(item, criteria = {}) {
  const title = item.title.toLowerCase();
  if (!inDomains(item.domain, criteria.domains) || (criteria.excludeWords ?? []).some((word) => title.includes(word.toLowerCase()))) return false;
  return (
    item.kind !== "listing" ||
    (within(pln(item), criteria.priceMin, criteria.priceMax) && within(item.areaM2, criteria.areaMin, criteria.areaMax) && inRooms(item.rooms, criteria.rooms))
  );
}

/** A result without a value stays, because it may match; `priced` is there to remove those. */
export function filterResults(items, { query, filters, view, criteria }) {
  const text = query.trim().toLowerCase();
  return items.filter(
    (item) =>
      (!text || [item.title, item.location, item.domain, item.note].some((value) => value?.toLowerCase().includes(text))) &&
      within(pln(item), filters.priceMin, filters.priceMax) &&
      within(item.areaM2, filters.areaMin, filters.areaMax) &&
      inRooms(item.rooms, filters.rooms) &&
      (!filters.site || item.domain === filters.site) &&
      (!filters.status || view !== "saved" || (item.status ?? "none") === filters.status) &&
      (!filters.priced || Boolean(item.price)) &&
      (!filters.changed || Boolean(priceChange(item))) &&
      (!filters.criteria || matchesCriteria(item, criteria)),
  );
}

export const pricePerM2 = (item) => (item.price && item.areaM2 ? item.price / item.areaM2 : null);

/** The most frequent currency: prices in another one are never compared with it. */
export function mainCurrency(items) {
  const counts = {};
  items.forEach((item) => item.price && (counts[item.currency] = (counts[item.currency] ?? 0) + 1));
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] ?? "PLN";
}

const SORT_VALUES = {
  first: (item) => item.firstSeenAt,
  title: (item) => item.title,
  price: (item) => item.price,
  ppm: pricePerM2,
  area: (item) => item.areaM2,
  rooms: (item) => item.rooms,
};

/** Unknown values are last in both directions; prices in another currency are behind the main one. */
export function sortResults(items, sort, dir, locale) {
  const value = SORT_VALUES[sort];
  const currency = mainCurrency(items);
  const money = sort === "price" || sort === "ppm";
  const rank = (item) => (value(item) ? (money && item.currency !== currency ? 1 : 0) : 2);
  const sign = dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank || rank(a) === 2) return byRank;
    const [x, y] = [value(a), value(b)];
    return sign * (typeof x === "string" ? x.localeCompare(y, locale) : x - y);
  });
}

/** { diff, suspicious } of the last price change, or null. More than twofold: rather misread than cheaper. */
export function priceChange(item) {
  if (!item.price || !item.previousPrice) return null;
  const ratio = item.price / item.previousPrice;
  return { diff: item.price - item.previousPrice, suspicious: ratio > 2 || ratio < 0.5 };
}

/** The lowest of at least two known values in one currency, else null. */
export function lowest(items, value) {
  const currency = mainCurrency(items);
  const known = items.filter((item) => item.currency === currency).map(value).filter(Boolean);
  return known.length > 1 ? Math.min(...known) : null;
}

