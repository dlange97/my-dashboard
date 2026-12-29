import { isContentTooLarge, rateLimitedMessage, specificApiErrorMessage } from "./apiErrorMessage";

/**
 * 422 problem+json carries `violations: [{ propertyPath, message }]` (K2).
 * One place maps them to per-field errors for <Field error={...}>.
 */

/** "values.pl" / "items[0].name" → first segment is not a form field: keep the full path as fallback. */
function fieldKey(propertyPath, aliases) {
  const path = String(propertyPath ?? "").trim();
  if (!path) return "";
  if (aliases && Object.prototype.hasOwnProperty.call(aliases, path)) return aliases[path];
  return path;
}

/**
 * Splits an error into `{ fields, general }`:
 * - `fields`: { [field]: message } (first message per field),
 * - `general`: the `detail` / message to show above the form (or "" when the
 *   violations fully explain the failure).
 * `known` (optional) restricts `fields` to form fields; other violations are
 * appended to the general message so nothing is silently lost.
 */
export function violationsToErrors(error, { aliases, known } = {}) {
  const violations = Array.isArray(error?.violations) ? error.violations : [];
  const fields = {};
  const orphans = [];
  for (const violation of violations) {
    const key = fieldKey(violation.propertyPath, aliases);
    if (key && (!known || known.includes(key))) {
      if (!fields[key]) fields[key] = violation.message;
    } else if (violation.message) {
      orphans.push(key ? `${key}: ${violation.message}` : violation.message);
    }
  }
  const hasFields = Object.keys(fields).length > 0;
  let general = "";
  if (orphans.length) general = orphans.join("; ");
  else if (!hasFields) general = error?.message ?? "";
  return { fields, general };
}

/**
 * Applies the violations of a 422 to the form: calls `setFieldErrors(fields)`
 * and returns the general message ("" when none). Returns `null` when the
 * error has no violations (caller shows its own generic message).
 *
 *   catch (err) {
 *     const general = applyViolations(err, setErrors);
 *     setSubmitError(general ?? apiErrorMessage(err, "Couldn't save."));
 *   }
 */
export function applyViolations(error, setFieldErrors, options) {
  if (!Array.isArray(error?.violations) || error.violations.length === 0) return null;
  const { fields, general } = violationsToErrors(error, options);
  setFieldErrors((current) => ({ ...(current ?? {}), ...fields }));
  return general;
}

/** Name of the first form field (in `order`) that has an error, for focus management. */
export function firstErrorField(fields, order = []) {
  return order.find((name) => fields[name]) ?? Object.keys(fields)[0] ?? null;
}

/**
 * Toast text for a failed save in a view without field-level errors (notes,
 * tasks, events, lists): the fallback plus the first violation of a 422, or a
 * "try again in a moment" message for 429.
 */
export function saveErrorMessage(error, fallback) {
  if (error?.status === 429) return rateLimitedMessage(error);
  if (isContentTooLarge(error)) return specificApiErrorMessage(error);
  const first = Array.isArray(error?.violations) ? error.violations[0]?.message : "";
  return error?.status === 422 && first ? `${fallback} ${first}` : fallback;
}
