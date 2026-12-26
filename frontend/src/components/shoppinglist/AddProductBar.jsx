import React, { useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Button } from "../ui";
import ProductFields, { EMPTY_PRODUCT, normalizeProductInput } from "./ProductFields";

/** "Add product" form; sticky at the bottom on phones. Focus stays in the name. */
export default function AddProductBar({ onAdd }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(EMPTY_PRODUCT);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const nameRef = useRef(null);

  const submit = async (event) => {
    event.preventDefault();
    if (!value.name.trim()) {
      setError(t("shopping.addProduct.required", "Enter the product name."));
      nameRef.current?.focus();
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onAdd(normalizeProductInput(value));
      setValue(EMPTY_PRODUCT);
    } catch {
      // error toast comes from the hook; keep what was typed
    } finally {
      setSaving(false);
      nameRef.current?.focus();
    }
  };

  return (
    <form className="add-product" onSubmit={submit} noValidate aria-label={t("shopping.addProduct.title", "Add product")}>
      <ProductFields value={value} onChange={setValue} nameRef={nameRef} nameError={error} idPrefix="add-product" />
      <Button type="submit" loading={saving} className="add-product__submit">
        {t("shopping.addProduct.submit", "Add")}
      </Button>
    </form>
  );
}
