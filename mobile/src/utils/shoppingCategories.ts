/**
 * Shopping categories (SR-14): the category of a product is shown ONLY through
 * this allowlist of 12 keys; anything else (free text from old data, "__proto__",
 * markup) becomes "other". The raw server value never reaches a `key`, a testID,
 * a translation key or a fallback text.
 */
import type { ShoppingCategoryKey } from '../api/contract';
import type { ShoppingListProduct } from '../types';

/** Default order of the groups; "other" (= no category) is last. Parity with the OpenAPI enum is tested. */
export const SHOPPING_CATEGORY_KEYS = [
  'dairy',
  'meat',
  'fruits',
  'vegetables',
  'bakery',
  'beverages',
  'snacks',
  'frozen',
  'spices',
  'household',
  'hygiene',
  'other',
] as const satisfies readonly ShoppingCategoryKey[];

/** Compile-time check: fails to build when the OpenAPI enum gets a key that is not listed above. */
export type MissingCategoryKeys = Exclude<ShoppingCategoryKey, (typeof SHOPPING_CATEGORY_KEYS)[number]>;
export const ALL_CATEGORY_KEYS_LISTED: [MissingCategoryKeys] extends [never] ? true : never = true;

const ALLOWED: ReadonlySet<string> = new Set<string>(SHOPPING_CATEGORY_KEYS);

export function isCategoryKey(value: unknown): value is ShoppingCategoryKey {
  return typeof value === 'string' && ALLOWED.has(value);
}

/** Allowlist mapping: a known key stays, null/unknown/anything else is "other". */
export function categoryKeyOf(raw: unknown): ShoppingCategoryKey {
  return isCategoryKey(raw) ? raw : 'other';
}

/** Canonical form for saving: "no category" is null, never an empty string or "other". */
export function categoryToWrite(key: ShoppingCategoryKey | null): ShoppingCategoryKey | null {
  return key == null || key === 'other' ? null : key;
}

const LABELS_EN: Record<ShoppingCategoryKey, string> = {
  dairy: 'Dairy',
  meat: 'Meat',
  fruits: 'Fruit',
  vegetables: 'Vegetables',
  bakery: 'Bakery',
  beverages: 'Beverages',
  snacks: 'Snacks',
  frozen: 'Frozen',
  spices: 'Spices',
  household: 'Household',
  hygiene: 'Hygiene',
  other: 'Other',
};

const LABELS_PL: Record<ShoppingCategoryKey, string> = {
  dairy: 'Nabiał',
  meat: 'Mięso',
  fruits: 'Owoce',
  vegetables: 'Warzywa',
  bakery: 'Pieczywo',
  beverages: 'Napoje',
  snacks: 'Przekąski',
  frozen: 'Mrożonki',
  spices: 'Przyprawy',
  household: 'Chemia domowa',
  hygiene: 'Higiena',
  other: 'Inne',
};

type Translate = (key: string, fallback?: string) => string;

/** Fallback text in EN or PL for text that the translation service may not know yet. */
export function localized(locale: string | undefined, en: string, pl: string): string {
  return locale?.toLowerCase().startsWith('pl') ? pl : en;
}

/** Label of a category: `shopping.category.<key>` with an EN/PL fallback. `raw` may be any server value. */
export function categoryLabel(raw: unknown, t: Translate, locale?: string): string {
  const key = categoryKeyOf(raw);
  const fallback = (locale?.toLowerCase().startsWith('pl') ? LABELS_PL : LABELS_EN)[key];
  return t(`shopping.category.${key}`, fallback);
}

/**
 * Effective order of all 12 groups: valid unique keys of `order` first (anything
 * else is dropped), then the missing keys in the default order.
 */
export function effectiveCategoryOrder(order: unknown): ShoppingCategoryKey[] {
  const result: ShoppingCategoryKey[] = [];
  const seen = new Set<string>();
  if (Array.isArray(order)) {
    for (const item of order) {
      if (isCategoryKey(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }
  for (const key of SHOPPING_CATEGORY_KEYS) {
    if (!seen.has(key)) result.push(key);
  }
  return result;
}

export interface CategorySection {
  key: ShoppingCategoryKey;
  data: ShoppingListProduct[];
}

/** Non-empty groups in the effective order; products keep their order inside a group. */
export function groupProductsByCategory(
  products: readonly ShoppingListProduct[],
  order: unknown,
): CategorySection[] {
  const buckets = new Map<ShoppingCategoryKey, ShoppingListProduct[]>();
  for (const product of products) {
    const key = categoryKeyOf(product.category);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(product);
    else buckets.set(key, [product]);
  }
  return effectiveCategoryOrder(order)
    .filter((key) => buckets.has(key))
    .map((key) => ({ key, data: buckets.get(key)! }));
}

/**
 * New full order after moving a visible group one place up (-1) or down (+1)
 * among the visible groups; null when it cannot move. The moved group swaps
 * places with its visible neighbour, so empty groups keep their positions.
 */
export function moveCategory(
  order: unknown,
  visibleKeys: readonly ShoppingCategoryKey[],
  key: ShoppingCategoryKey,
  direction: -1 | 1,
): ShoppingCategoryKey[] | null {
  const at = visibleKeys.indexOf(key);
  const neighbour = at < 0 ? undefined : visibleKeys[at + direction];
  if (neighbour === undefined) return null;
  const full = effectiveCategoryOrder(order);
  const i = full.indexOf(key);
  const j = full.indexOf(neighbour);
  [full[i], full[j]] = [full[j], full[i]];
  return full;
}

