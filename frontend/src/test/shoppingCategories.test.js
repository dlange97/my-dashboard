import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  CATEGORIES,
  categoryForForm,
  categoryForSave,
  groupByCategory,
  groupKey,
  knownCategory,
  moveKey,
  resolveCategoryOrder,
} from "../utils/shoppingCategories";
import en from "../i18n/fallback.en.json";
import pl from "../i18n/fallback.pl.json";

const HOSTILE = ["<img src=x onerror=alert(1)>", "__proto__", "constructor", "toString", "Dairy", " dairy", "", 5, {}, [], null, undefined];

describe("category allowlist (SR-14)", () => {
  it("knows exactly the 12 keys and maps everything else to other", () => {
    expect(CATEGORIES).toHaveLength(12);
    CATEGORIES.forEach((key) => expect(knownCategory(key)).toBe(key));
    HOSTILE.forEach((value) => {
      expect(knownCategory(value)).toBeNull();
      expect(groupKey(value)).toBe("other");
    });
  });

  it("saves null for Other and for anything unknown, never an empty string", () => {
    expect(categoryForSave("dairy")).toBe("dairy");
    expect(categoryForSave("other")).toBeNull();
    expect(categoryForSave("")).toBeNull();
    expect(categoryForSave("__proto__")).toBeNull();
    expect(categoryForForm(null)).toBe("");
    expect(categoryForForm("meat")).toBe("meat");
  });

  it("has a translation for every key in both bundled languages", () => {
    CATEGORIES.forEach((key) => {
      expect(en[`shopping.category.${key}`], key).toBeTruthy();
      expect(pl[`shopping.category.${key}`], key).toBeTruthy();
    });
  });
});

describe("category order", () => {
  it("appends missing keys in the default order and ignores junk", () => {
    expect(resolveCategoryOrder(null)).toEqual([...CATEGORIES]);
    expect(resolveCategoryOrder([])).toEqual([...CATEGORIES]);
    expect(resolveCategoryOrder("dairy")).toEqual([...CATEGORIES]);
    const order = resolveCategoryOrder(["bakery", "__proto__", "bakery", "meat", 7, "<b>"]);
    expect(order.slice(0, 2)).toEqual(["bakery", "meat"]);
    expect(order).toHaveLength(12);
    expect(new Set(order).size).toBe(12);
    expect(order.at(-1)).toBe("other");
  });

  it("groups products by the list order and puts null/unknown into other, last", () => {
    const products = [
      { id: 1, name: "b", category: "dairy" },
      { id: 2, name: "a", category: "bakery" },
      { id: 3, name: "x", category: null },
      { id: 4, name: "y", category: "__proto__" },
      { id: 5, name: "c", category: "dairy" },
    ];
    expect(groupByCategory(products, null).map((g) => g.category)).toEqual(["dairy", "bakery", "other"]);
    const ordered = groupByCategory(products, ["bakery"]);
    expect(ordered.map((g) => g.category)).toEqual(["bakery", "dairy", "other"]);
    expect(ordered[1].products.map((p) => p.name)).toEqual(["b", "c"]);
    expect(ordered[2].products.map((p) => p.id)).toEqual([3, 4]);
    expect(groupByCategory(products, ["other", "bakery"]).map((g) => g.category)).toEqual(["other", "bakery", "dairy"]);
  });

  it("moveKey moves, clamps and reports no-ops", () => {
    expect(moveKey(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveKey(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
    expect(moveKey(["a", "b", "c"], "a", 99)).toEqual(["b", "c", "a"]);
    expect(moveKey(["a", "b", "c"], "a", 0)).toBeNull();
    expect(moveKey(["a", "b"], "z", 0)).toBeNull();
  });
});

// Parity: web list = ShoppingCategory enum in docs/openapi/dashboard.json.
const candidates = [process.env.OPENAPI_DIR, path.resolve(process.cwd(), "../docs/openapi"), "/specs"].filter(Boolean);
const specDir = candidates.find((dir) => fs.existsSync(path.join(dir, "dashboard.json")));

describe.skipIf(!specDir)("category list parity with docs/openapi/dashboard.json", () => {
  it("matches the enums of ProductView, SuggestCategoryView and categoryOrder", () => {
    const schemas = JSON.parse(fs.readFileSync(path.join(specDir, "dashboard.json"), "utf8")).components.schemas;
    const expected = [...CATEGORIES].sort();
    const enumOf = (schema) => [...(schema.enum ?? schema.items?.enum ?? schema.oneOf?.[0]?.enum ?? [])].filter((v) => v !== null).sort();
    expect(enumOf(schemas.ProductView.properties.category)).toEqual(expected);
    expect(enumOf(schemas.SuggestCategoryView.properties.category)).toEqual(expected);
    ["ShoppingListCreateInput", "ShoppingListUpdateInput", "ShoppingListView"].forEach((name) => {
      const prop = schemas[name].properties.categoryOrder;
      const items = prop.items ?? prop.oneOf?.find((s) => s.items)?.items ?? prop.anyOf?.find((s) => s.items)?.items;
      expect([...items.enum].sort(), name).toEqual(expected);
    });
  });
});
