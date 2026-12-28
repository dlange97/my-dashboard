/**
 * AI integrations (F6): client-side checks that mirror the backend rules
 * (dashboard-service AiIntegrationInput, SR-10) and classification of failed
 * requests. Nothing here logs, stores or returns the key itself.
 */
import { ApiError, INSTANCE_CHANGED } from "../api/api";
import { violationsToErrors } from "./violations";

export const API_KEY_MIN = 20;
export const API_KEY_MAX = 512;
export const MODEL_MAX = 100;

/** Same pattern as the backend: starts with a letter/digit, then [A-Za-z0-9._:-], at most 100 chars. */
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
/** Printable ASCII without space (0x21-0x7E): no whitespace, control or non-ASCII characters. */
const KEY_PATTERN = /^[\x21-\x7E]+$/;

export const AI_PROVIDERS = Object.freeze([
  { id: "gemini", name: "Gemini", vendor: "Google" },
  { id: "openai", name: "ChatGPT", vendor: "OpenAI" },
  { id: "anthropic", name: "Claude", vendor: "Anthropic" },
  // Search keys (tracking only): there is no model to choose.
  { id: "tavily", name: "Tavily", vendor: "Tavily", search: true },
  { id: "exa", name: "Exa", vendor: "Exa", search: true },
  { id: "brave", name: "Brave Search", vendor: "Brave", search: true },
]);

export const AI_UNAVAILABLE_CODE = "ai_integrations_unavailable";

/** Returns null for a valid key, otherwise "length" | "chars". The value is never echoed. */
export function validateApiKey(key) {
  if (typeof key !== "string") return "chars";
  if (key.length < API_KEY_MIN || key.length > API_KEY_MAX) return "length";
  return KEY_PATTERN.test(key) ? null : "chars";
}

/** Empty model = provider default (valid). Returns null | "length" | "chars". */
export function validateModel(model) {
  if (model === "") return null;
  if (model.length > MODEL_MAX) return "length";
  return MODEL_PATTERN.test(model) && !model.includes("..") ? null : "chars";
}

/**
 * Turns a failed request into `{ kind, status, fields, general, retryAfter }`.
 * `kind`: network | session | forbidden | tooLarge | unsupported | validation |
 * rateLimited | unavailable | server. The caller picks the copy from `kind`;
 * the request body is never part of the result (only server violations, which
 * carry no values, SR-7).
 */
export function classifyAiError(error) {
  // Not an ApiError (a bug after the request, e.g. in a cache update): no claim about what was saved.
  if (!(error instanceof ApiError)) return { kind: "unknown", status: 0, fields: {}, general: "", retryAfter: null };
  const status = typeof error?.status === "number" ? error.status : 0;
  const base = { status, fields: {}, general: "", retryAfter: null };
  if (error.code === INSTANCE_CHANGED) return { ...base, kind: "instanceChanged" };
  if (status === 0) return { ...base, kind: "network" };
  if (status === 401) return { ...base, kind: "session" };
  if (status === 403) return { ...base, kind: "forbidden" };
  if (status === 413) return { ...base, kind: "tooLarge" };
  if (status === 415) return { ...base, kind: "unsupported" };
  if (status === 429) {
    const seconds = Number(error?.retryAfter);
    return { ...base, kind: "rateLimited", retryAfter: seconds > 0 ? seconds : null };
  }
  if (status === 503 && error?.code === AI_UNAVAILABLE_CODE) return { ...base, kind: "unavailable" };
  if (status === 422) {
    const { fields, general } = violationsToErrors(error, { known: ["apiKey", "model", "enabled"] });
    return { ...base, kind: "validation", fields, general };
  }
  return { ...base, kind: "server" };
}

/** Formats a server date; an invalid or missing value gives "—" instead of throwing. */
export function formatDateSafe(formatter, value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : formatter.format(date);
}
