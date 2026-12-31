export const SUPPORTED_LOCALES = ["pl", "en"];
export const LOCALE_STORAGE_KEY = "dashboard_lang";

/**
 * Bundled translations used before login and whenever the service is down. One chunk per language: only the
 * language in use is downloaded (both are precached by the service worker, so switching works offline).
 */
export const FALLBACK_MESSAGES = {};
const FALLBACK_LOADERS = {
  pl: () => import("./fallback.pl.json"),
  en: () => import("./fallback.en.json"),
};

/** Loads the bundled messages of `locale` once. Never rejects: without them the call-site fallbacks are shown. */
export async function loadFallbackMessages(locale) {
  if (FALLBACK_MESSAGES[locale] || !SUPPORTED_LOCALES.includes(locale)) return;
  try {
    FALLBACK_MESSAGES[locale] = (await FALLBACK_LOADERS[locale]()).default;
  } catch {
    // offline without a cached copy, or a replaced release: translation-service still has the messages
  }
}

/** Stored choice → browser language (pl/en) → en. Mirrors index.html script. */
export function detectInitialLocale() {
  try {
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (SUPPORTED_LOCALES.includes(stored)) return stored;
  } catch {
    // storage unavailable
  }
  const nav = typeof navigator !== "undefined" ? navigator.language || "" : "";
  return /^pl\b/i.test(nav) ? "pl" : "en";
}

/** Replaces `{name}` placeholders. Unknown placeholders are left untouched. */
export function formatMessage(template, params) {
  if (typeof template !== "string" || !params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    params[name] !== undefined && params[name] !== null
      ? String(params[name])
      : match,
  );
}

// ── Plurals (U2: Polish 1 zmiana / 2 zmiany / 5 zmian / 22 zmiany) ─────────
// Catalog keys: `<key>.one|few|many|other` (flat, like every other key of translation-service).
// The category comes from Intl.PluralRules; a missing form falls back to `.other`.
export const PLURAL_CATEGORIES = ["zero", "one", "two", "few", "many", "other"];

const pluralRulesCache = new Map();
const numberFormatCache = new Map();

function cached(cache, locale, create) {
  if (!cache.has(locale)) {
    try {
      cache.set(locale, create(locale));
    } catch {
      cache.set(locale, create("en"));
    }
  }
  return cache.get(locale);
}

/** CLDR plural category of `count` in `locale` (pl: one/few/many/other, en: one/other). */
export function pluralCategory(locale, count) {
  const rules = cached(pluralRulesCache, locale, (l) => new Intl.PluralRules(l));
  return rules.select(Number(count));
}

function formatCount(locale, count) {
  const format = cached(numberFormatCache, locale, (l) => new Intl.NumberFormat(l));
  return Number.isFinite(Number(count)) ? format.format(Number(count)) : String(count);
}

/**
 * Plural message: `{n}` is the locale-formatted count. Lookup per form: service → bundled fallback;
 * then `.other`; then the call-site fallback (a string or `{ one, few, many, other }`); then the key.
 */
export function resolvePlural({ key, locale, remote, count, fallback, params }) {
  const category = pluralCategory(locale, count);
  const lookup = (form) => remote?.[`${key}.${form}`] ?? FALLBACK_MESSAGES[locale]?.[`${key}.${form}`];
  const fromFallback =
    fallback && typeof fallback === "object" ? (fallback[category] ?? fallback.other) : fallback;
  const raw = lookup(category) ?? lookup("other") ?? fromFallback ?? key;
  return formatMessage(raw, { n: formatCount(locale, count), ...params });
}

/**
 * Resolution order: service translations → bundled fallback for the
 * locale → call-site fallback → key.
 */
export function resolveMessage({ key, locale, remote, fallback, params }) {
  const raw =
    remote?.[key] ??
    FALLBACK_MESSAGES[locale]?.[key] ??
    (fallback !== undefined ? fallback : key);
  return formatMessage(raw, params);
}
