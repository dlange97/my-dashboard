import React, { useEffect, useRef } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Field, Input, Select, VisuallyHidden } from "../ui";
import { UNITS } from "../../hooks/useShopping";
import { normalizeSuggestName, useCategorySuggestion } from "../../hooks/useCategorySuggestion";
import { CATEGORIES, OTHER, categoryForForm, categoryForSave } from "../../utils/shoppingCategories";

/**
 * Name / quantity / unit / category inputs shared by "add" and inline edit.
 *
 * Category hint: while the user has not chosen a category himself
 * (`value.categoryManual`), the category follows the suggestion for the name;
 * a manual choice (even "Other") always wins and stops further overwriting.
 * `baselineName` (edit): the stored name, no hint is requested until it changes.
 */
export default function ProductFields({ value, onChange, nameRef, nameError, idPrefix, baselineName = null }) {
  const { t } = useTranslation();
  const valueRef = useRef(value);
  valueRef.current = value;
  const unchangedName = baselineName !== null && normalizeSuggestName(value.name) === normalizeSuggestName(baselineName);
  const { suggestion, rateLimited } = useCategorySuggestion(value.name, {
    enabled: !value.categoryManual && !unchangedName,
  });

  const suggestedCategory = suggestion ? (suggestion.category ?? "") : null;
  const suggestedConfidence = suggestion?.confidence ?? null;
  useEffect(() => {
    const current = valueRef.current;
    if (suggestedCategory === null || current.categoryManual) return;
    const category = categoryForForm(suggestedCategory);
    const hint = category ? suggestedConfidence : null;
    if ((current.category || "") === category && (current.categoryHint ?? null) === hint) return;
    onChange({ ...current, category, categoryHint: hint });
  }, [suggestedCategory, suggestedConfidence, onChange]);

  const set = (field) => (event) => onChange({ ...value, [field]: event.target.value });
  const hinted = !value.categoryManual && value.categoryHint && categoryForSave(value.category);
  const categoryLabel = (key) => t(`shopping.category.${key}`, key);
  let categoryHint;
  let announcement = "";
  if (hinted) {
    categoryHint =
      value.categoryHint === "high"
        ? t("shopping.category.suggested", "Suggestion: category chosen automatically. You can change it.")
        : t("shopping.category.suggestedLow", "Suggestion (not sure): please check the category.");
    announcement = t("shopping.category.suggestedAnnounce", "Suggested category: {category}.", {
      category: categoryLabel(categoryForSave(value.category)),
    });
  } else if (rateLimited) {
    categoryHint = announcement = t(
      "shopping.category.suggestionPaused",
      "Category suggestions are paused for a moment. Choose a category yourself.",
    );
  }

  return (
    <>
      <Field label={t("shopping.addProduct.name", "Product name")} error={nameError} className="product-fields__name" id={`${idPrefix}-name`}>
        <Input ref={nameRef} value={value.name} onChange={set("name")} autoComplete="off" />
      </Field>
      <Field label={t("shopping.addProduct.qty", "Quantity")} className="product-fields__qty" id={`${idPrefix}-qty`}>
        <Input
          type="number"
          min="1"
          inputMode="numeric"
          value={value.qty}
          onChange={(e) => onChange({ ...value, qty: e.target.value })}
        />
      </Field>
      <Field label={t("shopping.addProduct.unit", "Unit")} className="product-fields__unit" id={`${idPrefix}-unit`}>
        <Select value={value.weight || "szt"} onChange={set("weight")}>
          {UNITS.map((unit) => (
            <option key={unit} value={unit}>
              {t(`shopping.unit.${unit}`, unit)}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label={t("shopping.addProduct.category", "Category")}
        hint={categoryHint}
        className="product-fields__category"
        id={`${idPrefix}-category`}
      >
        <Select
          value={categoryForForm(value.category)}
          onChange={(event) =>
            onChange({ ...value, category: categoryForForm(event.target.value), categoryManual: true, categoryHint: null })
          }
        >
          <option value="">{t("shopping.categoryNone", "Other")}</option>
          {CATEGORIES.filter((category) => category !== OTHER).map((category) => (
            <option key={category} value={category}>
              {categoryLabel(category)}
            </option>
          ))}
        </Select>
      </Field>
      <VisuallyHidden role="status" aria-live="polite">
        {announcement}
      </VisuallyHidden>
    </>
  );
}

export const EMPTY_PRODUCT = { name: "", qty: 1, weight: "szt", category: "", categoryManual: false, categoryHint: null };

/** Form value of an existing product (its stored category counts as chosen). */
export function productToFormValue(product) {
  const category = categoryForForm(product.category);
  return {
    name: product.name ?? "",
    qty: product.qty ?? 1,
    weight: product.weight || "szt",
    category,
    categoryManual: Boolean(category),
    categoryHint: null,
  };
}

export function normalizeProductInput(value) {
  const qty = Number.parseInt(value.qty, 10);
  return {
    name: value.name.trim(),
    qty: Number.isFinite(qty) && qty > 0 ? Math.min(qty, 9999) : 1,
    weight: value.weight || "szt",
    category: categoryForSave(value.category),
  };
}
