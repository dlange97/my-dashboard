import { detectInitialLocale, resolveMessage } from "../i18n/locale";

export const FORBIDDEN_MESSAGE =
  "You do not have permission to perform this action.";

/** "Try again in a moment" (bundled PL/EN; `t` from useTranslation overrides it). */
export function rateLimitedMessage(err, t) {
  const seconds = Number(err?.retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) {
    // Short waits in seconds, long ones (e.g. hourly limits) in minutes.
    const minutes = seconds > 90;
    const key = minutes ? "error.rateLimitedInMin" : "error.rateLimitedIn";
    const params = minutes ? { minutes: Math.ceil(seconds / 60) } : { seconds: Math.ceil(seconds) };
    const fallback = minutes ? "Too many attempts. Try again in {minutes} min." : "Too many attempts. Try again in {seconds} s.";
    return t ? t(key, fallback, params) : resolveMessage({ key, locale: detectInitialLocale(), fallback, params });
  }
  const fallback = "Too many attempts. Try again in a moment.";
  return t
    ? t("error.rateLimited", fallback)
    : resolveMessage({ key: "error.rateLimited", locale: detectInitialLocale(), fallback });
}

function translate(t, key, fallback, params) {
  return t
    ? t(key, fallback, params)
    : resolveMessage({ key, locale: detectInitialLocale(), fallback, params });
}

/** True for a 413 or a 422 whose violation is on the `content` field (note too big / nested too deep). */
export function isContentTooLarge(err) {
  if (err?.status === 413) return true;
  return (
    err?.status === 422 &&
    Array.isArray(err.violations) &&
    err.violations.some((v) => String(v?.propertyPath ?? "").trim() === "content")
  );
}

/** Maps the W6 permission 403 texts (matched case-insensitively on the backend `detail`) to a stable kind. */
function forbiddenKind(err) {
  const detail = String(err?.message ?? "").toLowerCase();
  if (detail.includes("missing permission: platform.manage")) return "platform";
  if (detail.includes("cannot grant a role with more permissions")) return "roleEscalation";
  if (detail.includes("cannot modify a user with more permissions")) return "userEscalation";
  return null;
}

/**
 * Friendly text for the W6 error codes (403 platform / escalation, 409,
 * 413, 422 on `content`), or `null` when the error has no dedicated copy.
 * `t` (from useTranslation) is optional: without it the bundled fallbacks
 * in the detected locale are used.
 */
export function specificApiErrorMessage(err, t) {
  if (isContentTooLarge(err)) {
    return translate(t, "error.contentTooLarge", "The content is too large or nested too deeply to save.");
  }
  if (err?.status === 403) {
    switch (forbiddenKind(err)) {
      case "platform":
        return translate(t, "error.platformRequired", "This action requires the platform permission (platform.manage).");
      case "roleEscalation":
        return translate(t, "error.roleEscalation", "You can't grant a role with more permissions than your own.");
      case "userEscalation":
        return translate(t, "error.userEscalation", "You can't modify a user with more permissions than your own.");
      default:
        return null;
    }
  }
  if (err?.status === 409) {
    return translate(t, "error.conflict", "This name is reserved or already in use.");
  }
  return null;
}

/**
 * User-facing message for a failed API call. 403 gets a dedicated message
 * instead of the raw backend text (the W6 permission/escalation 403s get a
 * specific one), 409/413/422-on-content have friendly copy, 429 a "try again
 * in a moment" message; everything else uses the error message or the given
 * fallback. `t` is optional (see specificApiErrorMessage).
 */
export function apiErrorMessage(err, fallback, forbidden = FORBIDDEN_MESSAGE, t) {
  const specific = specificApiErrorMessage(err, t);
  if (specific) return specific;
  if (err?.status === 403) return forbidden;
  if (err?.status === 429) return rateLimitedMessage(err, t);
  return err?.message || fallback;
}
