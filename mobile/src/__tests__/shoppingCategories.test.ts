/**
 * Shopping categories: allowlist (SR-14), grouping/order and parity of the key
 * list with the backend OpenAPI enum (docs/openapi/dashboard.json).
 */
import fs from "fs";
import path from "path";
import {
  SHOPPING_CATEGORY_KEYS,
  categoryKeyOf,
  categoryLabel,
  categoryToWrite,
  effectiveCategoryOrder,
  groupProductsByCategory,
  isCategoryKey,
  moveCategory,
} from "../utils/shoppingCategories";
import type { ShoppingListProduct } from "../types";

const product = (id: number, category: string | null): ShoppingListProduct => ({
  id: String(id),
  name: `p${id}`,
  qty: 1,
  weight: null,
  category,
  bought: false,
});

describe("category allowlist (SR-14)", () => {
  it.each(["<img src=x onerror=alert(1)>", "__proto__", "constructor", "toString", "Dairy", " dairy", "", "Nabiał"])(
    "maps %j to other",
    (raw) => {
      expect(isCategoryKey(raw)).toBe(false);
      expect(categoryKeyOf(raw)).toBe("other");
      expect(categoryLabel(raw, (_k, fb) => fb ?? "")).toBe("Other");
    },
  );

  it.each([null, undefined, 5, {}, [], true])("maps non-string %j to other", (raw) => {
    expect(categoryKeyOf(raw)).toBe("other");
  });

  it("keeps every key of the list and never puts raw input into the translation key", () => {
    const keys: string[] = [];
    for (const key of SHOPPING_CATEGORY_KEYS) expect(categoryKeyOf(key)).toBe(key);
    categoryLabel("<script>", (k, fb) => (keys.push(k), fb ?? ""));
    expect(keys).toEqual(["shopping.category.other"]);
  });

  it("uses a Polish fallback for a Polish locale and EN otherwise", () => {
    const t = (_k: string, fb?: string) => fb ?? "";
    expect(categoryLabel("dairy", t, "pl")).toBe("Nabiał");
    expect(categoryLabel("dairy", t, "en")).toBe("Dairy");
    expect(categoryLabel(null, t, "pl")).toBe("Inne");
  });

  it("writes null for no category (never '' or 'other')", () => {
    expect(categoryToWrite(null)).toBeNull();
    expect(categoryToWrite("other")).toBeNull();
    expect(categoryToWrite("dairy")).toBe("dairy");
  });
});

describe("order and grouping", () => {
  it("falls back to the default order, other last", () => {
    expect(effectiveCategoryOrder(null)).toEqual([...SHOPPING_CATEGORY_KEYS]);
    expect(effectiveCategoryOrder(undefined).at(-1)).toBe("other");
  });

  it("puts the listed keys first and appends the missing ones in the default order", () => {
    const order = effectiveCategoryOrder(["meat", "dairy"]);
    expect(order.slice(0, 2)).toEqual(["meat", "dairy"]);
    expect(order.slice(2)).toEqual(SHOPPING_CATEGORY_KEYS.filter((k) => k !== "meat" && k !== "dairy"));
    expect(new Set(order).size).toBe(12);
  });

  it("ignores unknown, duplicate and non-string entries", () => {
    const order = effectiveCategoryOrder(["__proto__", "meat", "meat", 3, null, "<b>", "dairy"]);
    expect(order.slice(0, 2)).toEqual(["meat", "dairy"]);
    expect(order).toHaveLength(12);
    expect(effectiveCategoryOrder("dairy")).toEqual([...SHOPPING_CATEGORY_KEYS]);
  });

  it("groups products by category, null and unknown together as other, last by default", () => {
    const sections = groupProductsByCategory(
      [product(1, null), product(2, "dairy"), product(3, "<img src=x onerror=alert(1)>"), product(4, "meat"), product(5, "other")],
      null,
    );
    expect(sections.map((s) => s.key)).toEqual(["dairy", "meat", "other"]);
    expect(sections[2].data.map((p) => p.id)).toEqual(["1", "3", "5"]);
  });

  it("follows categoryOrder and skips empty groups", () => {
    const sections = groupProductsByCategory([product(1, "dairy"), product(2, "meat")], ["meat", "dairy"]);
    expect(sections.map((s) => s.key)).toEqual(["meat", "dairy"]);
    expect(groupProductsByCategory([], null)).toEqual([]);
  });

  it("lets other be placed before the rest when the order says so", () => {
    const sections = groupProductsByCategory([product(1, null), product(2, "dairy")], ["other"]);
    expect(sections.map((s) => s.key)).toEqual(["other", "dairy"]);
  });
});

describe("moveCategory", () => {
  const visible = ["dairy", "meat", "other"] as const;

  it("swaps with the visible neighbour and returns the full order", () => {
    const next = moveCategory(null, visible, "meat", -1)!;
    expect(next).toHaveLength(12);
    expect(next.slice(0, 2)).toEqual(["meat", "dairy"]);
  });

  it("jumps over empty groups", () => {
    const next = moveCategory(null, ["dairy", "other"], "dairy", 1)!;
    expect(next.indexOf("other")).toBeLessThan(next.indexOf("dairy"));
  });

  it("returns null at the ends and for unknown keys", () => {
    expect(moveCategory(null, visible, "dairy", -1)).toBeNull();
    expect(moveCategory(null, visible, "other", 1)).toBeNull();
    expect(moveCategory(null, visible, "frozen", 1)).toBeNull();
  });
});

describe("parity with docs/openapi/dashboard.json", () => {
  const candidates = [
    process.env.OPENAPI_DIR,
    path.resolve(process.cwd(), "../docs/openapi"),
    "/specs",
  ].filter((dir): dir is string => !!dir);
  const specDir = candidates.find((dir) => fs.existsSync(path.join(dir, "dashboard.json")));
  const suite = specDir ? describe : describe.skip;

  suite("enum", () => {
    // describe.skip still runs this callback to collect tests, so the file is
    // read only when it exists (a clean container has no docs mount, G23-09).
    const spec = specDir
      ? JSON.parse(fs.readFileSync(path.join(specDir, "dashboard.json"), "utf8"))
      : { components: { schemas: {} } };
    const schemas = spec.components.schemas;
    const sorted = (list: string[]) => [...list].sort();
    const mine = sorted([...SHOPPING_CATEGORY_KEYS]);

    const enumOf = (schema: { enum?: unknown[]; oneOf?: { enum?: unknown[] }[]; anyOf?: { enum?: unknown[] }[] }): string[] => {
      const found =
        schema.enum ??
        [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])].flatMap((s) => s.enum ?? []);
      return (found as unknown[]).filter((v): v is string => typeof v === "string");
    };

    it("ProductView.category has exactly the 12 keys of the client", () => {
      expect(sorted(enumOf(schemas.ProductView.properties.category))).toEqual(mine);
    });

    it("SuggestCategoryView.category has exactly the 12 keys of the client", () => {
      expect(sorted(enumOf(schemas.SuggestCategoryView.properties.category))).toEqual(mine);
    });

    it.each(["ShoppingListView", "ShoppingListUpdateInput", "ShoppingListCreateInput"])(
      "%s.categoryOrder items have exactly the 12 keys of the client (max 12, unique)",
      (name) => {
        const prop = schemas[name].properties.categoryOrder;
        const array = prop.type === "array" ? prop : [...(prop.oneOf ?? []), ...(prop.anyOf ?? [])].find((s: { type?: string }) => s.type === "array");
        expect(array.maxItems).toBe(12);
        expect(array.uniqueItems).toBe(true);
        expect(sorted(enumOf(array.items))).toEqual(mine);
      },
    );

    it("documents POST suggest-category", () => {
      expect(spec.paths["/dashboard/shopping-lists/suggest-category"].post).toBeTruthy();
    });
  });
});
