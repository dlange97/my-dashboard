/**
 * Error model of the mobile client (problem+json, contract K2).
 * Single place for ApiError, `code` handling, `violations[]` → form errors and
 * user-facing messages; mirrors frontend/src/api/api.js + utils/violations.js.
 */
import type { ApiViolation } from "./contract";

export type { ApiViolation } from "./contract";

/** Stable `code` values of problem+json responses (K2/F1b); match on them, never on `detail`. */
export const API_CODES = {
  INSTANCE_REQUIRED: "instance_required",
  INSTANCE_ACCESS_DENIED: "instance_access_denied",
  INSTANCE_MEMBERSHIP_MISSING: "instance_membership_missing",
  RATE_LIMITED: "rate_limited",
  GEOCODING_DISABLED: "geocoding_disabled",
  GEOCODING_UNAVAILABLE: "geocoding_unavailable",
} as const;

export class ApiError extends Error {
  status: number;
  code: string | null;
  violations: ApiViolation[];
  body: Record<string, unknown> | null;
  /** Seconds to wait (429 and 503, from the body or the Retry-After header). */
  retryAfter: number | null;

  constructor(init: {
    status: number;
    message: string;
    code?: string | null;
    violations?: ApiViolation[];
    body?: Record<string, unknown> | null;
    retryAfter?: number | null;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code ?? null;
    this.violations = init.violations ?? [];
    this.body = init.body ?? null;
    this.retryAfter = init.retryAfter ?? null;
  }
}

export const NETWORK_ERROR_MESSAGE =
  "Cannot reach the server. Check your connection and try again.";

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizeViolations(body: Record<string, unknown> | null): ApiViolation[] {
  if (!body) return [];
  if (Array.isArray(body.violations)) {
    return body.violations.map((v: { propertyPath?: unknown; message?: unknown; title?: unknown } | null) => ({
      propertyPath: String(v?.propertyPath ?? ""),
      message: String(v?.message ?? v?.title ?? ""),
    }));
  }
  const errors = body.errors;
  if (Array.isArray(errors)) {
    return errors.map((entry) => {
      const text = String(entry ?? "");
      const idx = text.indexOf(": ");
      return idx > 0
        ? { propertyPath: text.slice(0, idx), message: text.slice(idx + 2) }
        : { propertyPath: "", message: text };
    });
  }
  if (errors && typeof errors === "object") {
    return Object.entries(errors as Record<string, unknown>).map(
      ([propertyPath, message]) => ({
        propertyPath,
        message: Array.isArray(message) ? message.join(", ") : String(message),
      }),
    );
  }
  return [];
}

function parseRetryAfter(body: Record<string, unknown> | null, header: unknown): number | null {
  const fromBody = Number(body?.retryAfter);
  if (Number.isFinite(fromBody) && fromBody > 0) return fromBody;
  const fromHeader = Number(header);
  return Number.isFinite(fromHeader) && fromHeader > 0 ? fromHeader : null;
}

/**
 * Maps an error response to ApiError: RFC 7807 (`detail`/`title`/`violations`/`code`)
 * with fallback to legacy `error`/`message`/`errors` (contract K2).
 */
export function parseApiError(
  status: number,
  data: unknown,
  statusText = "",
  retryAfterHeader: unknown = null,
): ApiError {
  const body =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  const violations = normalizeViolations(body);
  const legacyErrors = Array.isArray(body?.errors)
    ? (body!.errors as unknown[]).filter((e) => typeof e === "string").join("; ")
    : "";
  const message =
    asString(body?.detail) ||
    asString(body?.error) ||
    asString(body?.message) ||
    legacyErrors ||
    asString(body?.title) ||
    violations[0]?.message ||
    `HTTP ${status}${statusText ? `: ${statusText}` : ""}`;
  const type = asString(body?.type);
  const code = asString(body?.code) || (type && type !== "about:blank" ? type : null);
  const retryAfter = status === 429 || status === 503 ? parseRetryAfter(body, retryAfterHeader) : null;

  return new ApiError({ status, code, message, violations, body, retryAfter });
}

export const FORBIDDEN_MESSAGE =
  "You do not have permission to perform this action.";

/** K4 (before F3b): `detail` texts, kept only as a fallback for servers without `code`. */
export const INSTANCE_ACCESS_DETAIL = "You do not have access to this instance.";
export const INSTANCE_MISSING_DETAIL = "Missing required X-Instance-Id header";

function bodyField(body: unknown, field: string): string {
  if (!body || typeof body !== "object") return "";
  return asString((body as Record<string, unknown>)[field]).trim();
}

/**
 * K4/F1b: the selected instance is unusable. Recognised by `code`:
 * 403 `instance_access_denied`, 400 `instance_required`,
 * 401 `instance_membership_missing` (token without instance). All mean
 * "refresh membership and pick an instance again". Older servers without
 * `code` are still recognised by the `detail` text (403/400 only).
 */
export function isInstanceSelectionError(status: number, body: unknown): boolean {
  const code = bodyField(body, "code");
  if (code) {
    return (
      (status === 403 && code === API_CODES.INSTANCE_ACCESS_DENIED) ||
      (status === 400 && code === API_CODES.INSTANCE_REQUIRED) ||
      (status === 401 && code === API_CODES.INSTANCE_MEMBERSHIP_MISSING)
    );
  }
  const detail = bodyField(body, "detail") || bodyField(body, "error");
  if (status === 403) return detail === INSTANCE_ACCESS_DETAIL;
  if (status === 400) return detail === INSTANCE_MISSING_DETAIL;
  return false;
}

/** "Try again in a moment" message for 429 (uses `retryAfter` when known). */
export function rateLimitedMessage(err: unknown): string {
  const seconds = Number((err as { retryAfter?: unknown })?.retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) {
    // Short waits in seconds, long ones (e.g. hourly limits) in minutes.
    return seconds > 90
      ? `Too many attempts. Try again in ${Math.ceil(seconds / 60)} min.`
      : `Too many attempts. Try again in ${Math.ceil(seconds)} s.`;
  }
  return "Too many attempts. Try again in a moment.";
}

export const PLATFORM_REQUIRED_MESSAGE =
  "This action requires the platform permission (platform.manage).";
export const ROLE_ESCALATION_MESSAGE =
  "You can't grant a role with more permissions than your own.";
export const USER_ESCALATION_MESSAGE =
  "You can't modify a user with more permissions than your own.";
export const CONFLICT_MESSAGE = "This name is reserved or already in use.";
export const CONTENT_TOO_LARGE_MESSAGE =
  "The content is too large or nested too deeply to save.";

/** 413, or a 422 whose violation is on `content` (note too big / nested too deep, W6). */
export function isContentTooLarge(err: unknown): boolean {
  const e = err as Partial<ApiError> | null | undefined;
  if (e?.status === 413) return true;
  return (
    e?.status === 422 &&
    Array.isArray(e.violations) &&
    e.violations.some((v) => String(v?.propertyPath ?? "").trim() === "content")
  );
}

/**
 * Friendly text for the W6 codes (403 platform/escalation, 409, 413, 422 on
 * `content`), matched on the stable backend `detail` wording; null otherwise.
 */
export function specificApiErrorMessage(err: unknown): string | null {
  if (isContentTooLarge(err)) return CONTENT_TOO_LARGE_MESSAGE;
  const status = (err as { status?: number })?.status;
  if (status === 403) {
    const detail = String((err as { message?: unknown })?.message ?? "").toLowerCase();
    if (detail.includes("missing permission: platform.manage")) return PLATFORM_REQUIRED_MESSAGE;
    if (detail.includes("cannot grant a role with more permissions")) return ROLE_ESCALATION_MESSAGE;
    if (detail.includes("cannot modify a user with more permissions")) return USER_ESCALATION_MESSAGE;
    return null;
  }
  if (status === 409) return CONFLICT_MESSAGE;
  return null;
}

/**
 * User-facing message: W6 codes get dedicated texts, other 403s a generic
 * permission message, 429 a "try again" message, everything else the error
 * message or the fallback.
 */
export function apiErrorMessage(err: unknown, fallback: string): string {
  const specific = specificApiErrorMessage(err);
  if (specific) return specific;
  const status = (err as { status?: number })?.status;
  if (status === 403) return FORBIDDEN_MESSAGE;
  if (status === 429) return rateLimitedMessage(err);
  return (err instanceof Error && err.message) || fallback;
}

// ── 422 violations → form fields ────────────────────────────────────────

export type FieldErrors<K extends string = string> = Partial<Record<K, string>>;

/**
 * Splits an error into per-field messages and a general message.
 * - `fields`: first message per form field (`known` restricts the field set,
 *   `aliases` maps backend paths to form fields);
 * - `general`: message for the banner above the form; contains violations
 *   that match no field so nothing is silently lost. Empty when the
 *   violations are fully explained by `fields`.
 */
export function violationsToErrors<K extends string>(
  error: unknown,
  options: { known?: readonly K[]; aliases?: Record<string, K> } = {},
): { fields: FieldErrors<K>; general: string } {
  const { known, aliases } = options;
  const violations: ApiViolation[] = Array.isArray((error as ApiError)?.violations)
    ? (error as ApiError).violations
    : [];
  const fields: Record<string, string> = {};
  const orphans: string[] = [];
  for (const violation of violations) {
    const path = String(violation.propertyPath ?? "").trim();
    const key = aliases && Object.prototype.hasOwnProperty.call(aliases, path) ? aliases[path] : path;
    if (key && (!known || (known as readonly string[]).includes(key))) {
      if (!fields[key]) fields[key] = violation.message;
    } else if (violation.message) {
      orphans.push(key ? `${key}: ${violation.message}` : violation.message);
    }
  }
  let general = "";
  if (orphans.length) general = orphans.join("; ");
  else if (Object.keys(fields).length === 0) general = (error as Error)?.message ?? "";
  return { fields: fields as FieldErrors<K>, general };
}

/** True when the error is a 422 that carries field violations. */
export function hasViolations(error: unknown): boolean {
  return (
    (error as ApiError)?.status === 422 &&
    Array.isArray((error as ApiError).violations) &&
    (error as ApiError).violations.length > 0
  );
}

/**
 * Snackbar/alert text for a failed save in a view without field errors:
 * the fallback plus the first violation of a 422, or the 429 message.
 */
export function saveErrorMessage(error: unknown, fallback: string): string {
  if ((error as ApiError)?.status === 429) return rateLimitedMessage(error);
  if (isContentTooLarge(error)) return CONTENT_TOO_LARGE_MESSAGE;
  const first = (error as ApiError)?.violations?.[0]?.message;
  return (error as ApiError)?.status === 422 && first ? `${fallback} ${first}` : fallback;
}
