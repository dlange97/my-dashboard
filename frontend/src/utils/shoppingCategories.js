/**
 * Shopping categories (SR-14). The server sends a category key or null; only
 * the 12 keys below are ever rendered or used in ids, React keys, translation
 * keys and CSS classes. Anything else (old free text, hostile values such as
 * "__proto__" or "<img onerror=…>") falls into "other".
 * The list must equal the `ShoppingCategory` enum in docs/openapi/dashboard.json
 * (checked by src/test/shoppingCategories.test.js).
 */
export const CATEGORIES = Object.freeze([
  "dairy",
  "meat",
  "fruits",
  "vegetables",
  "bakery",
  "beverages",
  "snacks",
  "frozen",
  "spices",
  "household",
  "hygiene",
  "other",
]);

const ALLOWED = new Set(CATEGORIES);
export const OTHER = "other";

/** The key itself when it is on the allowlist, otherwise null. */
export function knownCategory(value) {
  return typeof value === "string" && ALLOWED.has(value) ? value : null;
}

/** Group key of a product: allowlisted key, "other" for null/unknown/unlisted values. */
export function groupKey(value) {
  return knownCategory(value) ?? OTHER;
}

/**
 * Category as stored by the form/API: allowlisted key or null.
 * "Other" is canonically null (the server accepts "other" too, but null is what we send).
 */
export function categoryForSave(value) {
  const key = knownCategory(value);
  return key && key !== OTHER ? key : null;
}

/** Form control value ("" = Other). */
export function categoryForForm(value) {
  return categoryForSave(value) ?? "";
}

/**
 * Full display order: the keys of `categoryOrder` (allowlisted, unique, in the
 * given order) followed by the missing ones in the default order. A null,
 * non-array or damaged value gives the default order.
 */
export function resolveCategoryOrder(categoryOrder) {
  const seen = new Set();
  const head = [];
  if (Array.isArray(categoryOrder)) {
    categoryOrder.forEach((value) => {
      const key = knownCategory(value);
      if (key && !seen.has(key)) {
        seen.add(key);
        head.push(key);
      }
    });
  }
  return [...head, ...CATEGORIES.filter((key) => !seen.has(key))];
}

/**
 * Products grouped by category in the list's order; empty categories are
 * skipped. Inside a group products are sorted by name.
 * @returns {{category: string, products: object[]}[]}
 */
export function groupByCategory(products, categoryOrder = null) {
  const byKey = new Map();
  [...products]
    .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), "pl"))
    .forEach((product) => {
      const key = groupKey(product.category);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(product);
    });
  return resolveCategoryOrder(categoryOrder)
    .filter((key) => byKey.has(key))
    .map((key) => ({ category: key, products: byKey.get(key) }));
}

/** Moves `key` to index `to` in a copy of `keys`. Returns null when nothing changes. */
export function moveKey(keys, key, to) {
  const from = keys.indexOf(key);
  const target = Math.max(0, Math.min(keys.length - 1, to));
  if (from < 0 || from === target) return null;
  const next = keys.filter((k) => k !== key);
  next.splice(target, 0, key);
  return next;
}
