/** Tracking: pure helpers shared by the screens. */
export const TRACKING_VIEW = "tracking.view";
export const TRACKING_MANAGE = "tracking.manage";
export const TRACKING_ANNOTATE = "tracking.annotate";
export const INTEGRATIONS_MANAGE = "integrations.manage";
export const NOTE_MAX = 1000;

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

/** "650 000,50" → 650000.5; empty or not a number → null. */
export const parseAmount = (value) => {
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
    priceMin: parseAmount(form.priceMin),
    priceMax: parseAmount(form.priceMax),
    areaMin: parseAmount(form.areaMin),
    areaMax: parseAmount(form.areaMax),
    rooms: form.rooms,
    market: form.market,
    seller: form.seller,
    floorMin: parseAmount(form.floorMin),
    floorMax: parseAmount(form.floorMax),
    yearMin: parseAmount(form.yearMin),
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

export const formatDay = (locale, value) => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(value));

export const formatArea = (locale, value) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} m²`;

/** The first moment at which one of the keys may work again. */
export const earliestRetry = (providers) => providers.map((p) => p.retryAt).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;

/** One line under the name of a topic: "Buy · Flat · Wrocław · to 720 000 zł · 50–75 m² · rooms: 3, 4+". */
export function criteriaSummary(topic, t, locale) {
  const f = topic.filters ?? {};
  if (topic.type === "custom") return f.query ?? "";
  const range = (min, max, format) => {
    if (min && max) return `${format(min)} – ${format(max)}`;
    if (min) return t("tracking.from", "from {value}", { value: format(min) });
    return max ? t("tracking.to", "to {value}", { value: format(max) }) : null;
  };
  const property = { flat: ["tracking.property.flat", "Flat"], house: ["tracking.property.house", "House"], plot: ["tracking.property.plot", "Plot"] }[f.propertyType];
  return [
    f.deal === "rent" ? t("tracking.deal.rent", "Rent") : t("tracking.deal.sale", "Buy"),
    property && t(...property),
    f.city,
    f.district,
    range(f.priceMin, f.priceMax, (v) => formatPrice(locale, v, "PLN")),
    range(f.areaMin, f.areaMax, (v) => formatArea(locale, v)),
    f.rooms?.length > 0 && t("tracking.roomsShort", "{count} rooms", { count: f.rooms.map((n) => (n === 4 ? "4+" : n)).join(", ") }),
  ].filter(Boolean).join(" · ");
}

/** Status of a result; an own topic is not about viewing flats. */
export function statusText(status, property) {
  const texts = {
    none: ["tracking.status.none", "No status"],
    to_view: property ? ["tracking.status.to_view", "To view"] : ["tracking.status.custom.to_view", "To check"],
    contacted: ["tracking.status.contacted", "Contacted"],
    viewed: property ? ["tracking.status.viewed", "Viewed"] : ["tracking.status.custom.viewed", "Checked"],
    rejected: ["tracking.status.rejected", "Rejected"],
  };
  return texts[status] ?? texts.none;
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

/** Only people who manage tracking or the keys are told why a key is not ready; the server sends the others "blocked". */
export const seesKeyReasons = (hasPermission) => hasPermission(TRACKING_MANAGE) || hasPermission(INTEGRATIONS_MANAGE);
export const KEY_NOT_READY = ["tracking.key.notReady", "Not ready"];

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
  failed: ["tracking.outcome.failed", "did not work"],
};

/** What a key answered; people who do not manage the keys get only "failed" from the server. */
export const outcomeText = (outcome) => OUTCOMES[outcome] ?? OUTCOMES.no_result;

/** `errorCode` of a failed check. */
export const RUN_ERRORS = {
  interrupted: ["tracking.error.interrupted", "The check was interrupted. Try again."],
  internal_error: ["tracking.error.internal", "An application error stopped the check."],
  no_provider: ["tracking.error.noProvider", "No key was available for the check."],
  tracking_disabled: ["tracking.error.disabled", "Tracking is switched off on the server."],
  all_providers_exhausted: ["tracking.error.allFailed", "None of the keys gave a usable answer."],
};

export const ERROR_CODES = {
  tracking_disabled: ["tracking.error.disabled", "Tracking is switched off on the server."],
  tracking_ai_not_configured: ["tracking.error.noKey", "No usable key. Add one in the AI integrations."],
  tracking_run_in_progress: ["tracking.error.inProgress", "This topic is already being checked."],
  tracking_budget_exceeded: ["tracking.error.budget", "The monthly money limit is used up."],
  tracking_rate_limited: ["tracking.error.daily", "The daily limit of checks was reached."],
  tracking_providers_exhausted: ["tracking.error.exhausted", "All keys have reached their limits for now."],
  tracking_topic_limit: ["tracking.error.topicLimit", "You can track at most 10 topics."],
  tracking_result_hidden: ["tracking.error.hidden", "Someone hid this result. Restore it first."],
  version_conflict: ["tracking.error.conflict", "Someone changed this topic in the meantime. Reload and try again."],
};
