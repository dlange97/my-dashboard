/** Tracking: pure helpers shared by the screens. */
export const TRACKING_VIEW = "tracking.view";
export const TRACKING_MANAGE = "tracking.manage";

/** Suggested sources of property searches (SR-T06): a known portal is the best protection against fake offers. */
export const KNOWN_PORTALS = ["otodom.pl", "olx.pl", "morizon.pl", "gratka.pl", "nieruchomosci-online.pl", "adresowo.pl"];

export const isActiveRun = (run) => run?.status === "queued" || run?.status === "running";

/** Only https links are rendered (SR-T06), whatever the server sent. */
export function safeHref(url) {
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export const isKnownPortal = (domain) => KNOWN_PORTALS.some((p) => domain === p || domain.endsWith(`.${p}`));

export const splitWords = (text) =>
  String(text ?? "")
    .split(/[,;\n]/)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 10);

const number = (value) => {
  const text = String(value ?? "").replace(/\s/g, "").replace(",", ".");
  if (text === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

export function emptyForm(type, template) {
  return {
    name: template?.name ?? "",
    schedule: "weekly",
    deal: "sale",
    propertyType: "flat",
    city: "",
    district: "",
    priceMin: "",
    priceMax: "",
    areaMin: "",
    areaMax: "",
    rooms: [],
    market: "any",
    seller: "any",
    floorMin: "",
    floorMax: "",
    yearMin: "",
    amenities: [],
    query: template?.query ?? "",
    mustInclude: "",
    excludeWords: "",
    maxAgeDays: "30",
    language: "pl",
    domains: type === "real_estate" ? KNOWN_PORTALS.join(", ") : "",
  };
}

export function formFromTopic(topic) {
  const form = emptyForm(topic.type);
  const f = topic.filters ?? {};
  Object.keys(form).forEach((key) => {
    if (key in f) {
      const value = f[key];
      if (key === "rooms" || key === "amenities") form[key] = value ?? [];
      else if (Array.isArray(value)) form[key] = value.join(", ");
      else form[key] = value === null ? "" : String(value);
    }
  });
  return { ...form, name: topic.name, schedule: topic.schedule, maxAgeDays: f.maxAgeDays ? String(f.maxAgeDays) : "" };
}

export function filtersFromForm(type, form) {
  const shared = { excludeWords: splitWords(form.excludeWords), domains: splitWords(form.domains) };
  if (type === "custom") {
    return {
      ...shared,
      query: form.query.trim(),
      mustInclude: splitWords(form.mustInclude),
      maxAgeDays: form.maxAgeDays === "" ? null : Number(form.maxAgeDays),
      language: form.language,
    };
  }
  return {
    ...shared,
    deal: form.deal,
    propertyType: form.propertyType,
    city: form.city.trim(),
    district: form.district.trim() || null,
    priceMin: number(form.priceMin),
    priceMax: number(form.priceMax),
    areaMin: number(form.areaMin),
    areaMax: number(form.areaMax),
    rooms: form.rooms,
    market: form.market,
    seller: form.seller,
    floorMin: number(form.floorMin),
    floorMax: number(form.floorMax),
    yearMin: number(form.yearMin),
    amenities: form.amenities,
  };
}

export function formatPrice(locale, price, currency) {
  return new Intl.NumberFormat(locale, { style: "currency", currency: currency || "PLN", maximumFractionDigits: 0 }).format(price);
}

export function formatWhen(locale, value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** Why a key cannot be used now, as a translation key with an English fallback. */
export const PROVIDER_STATES = {
  ready: ["tracking.key.ready", "Ready"],
  no_key: ["tracking.key.noKey", "No key"],
  disabled: ["tracking.key.disabled", "Switched off"],
  model_not_allowed: ["tracking.key.model", "Model not on the allowed list"],
  blocked: ["tracking.key.blocked", "Paused after an error"],
  quota_used: ["tracking.key.quota", "Limit used up"],
  budget: ["tracking.key.budget", "Monthly money limit used up"],
};

export const OUTCOMES = {
  ok: ["tracking.outcome.ok", "answered"],
  auth: ["tracking.outcome.auth", "key rejected"],
  quota: ["tracking.outcome.quota", "limit used up"],
  quota_used: ["tracking.outcome.quota", "limit used up"],
  rate_limited: ["tracking.outcome.rateLimited", "too many requests"],
  blocked: ["tracking.outcome.blocked", "paused after an earlier error"],
  unavailable: ["tracking.outcome.unavailable", "service unavailable"],
  timeout: ["tracking.outcome.timeout", "no answer in time"],
  rejected: ["tracking.outcome.rejected", "request refused (model or account)"],
  no_result: ["tracking.outcome.noResult", "no usable answer"],
  budget: ["tracking.outcome.budget", "monthly money limit used up"],
  model_not_allowed: ["tracking.outcome.model", "model not allowed"],
};

export const ERROR_CODES = {
  tracking_disabled: ["tracking.error.disabled", "Tracking is switched off on the server."],
  tracking_ai_not_configured: ["tracking.error.noKey", "No usable key. Add one in the AI integrations."],
  tracking_run_in_progress: ["tracking.error.inProgress", "This topic is already being checked."],
  tracking_budget_exceeded: ["tracking.error.budget", "The monthly money limit is used up."],
  tracking_rate_limited: ["tracking.error.daily", "The daily limit of checks was reached."],
  tracking_providers_exhausted: ["tracking.error.exhausted", "All keys have reached their limits for now."],
  tracking_topic_limit: ["tracking.error.topicLimit", "You can track at most 10 topics."],
  version_conflict: ["tracking.error.conflict", "Someone changed this topic in the meantime. Reload and try again."],
};
