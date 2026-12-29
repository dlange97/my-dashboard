import React, { useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Button } from "../ui";
import ProductFields, { EMPTY_PRODUCT, normalizeProductInput } from "./ProductFields";

/**
 * "Add product" form; sticky at the bottom on phones. Focus stays in the name.
 * The form is emptied on submit, not after the answer, so the next product can be typed (and sent)
 * while the previous one is still being saved.
 */
export default function AddProductBar({ onAdd }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(EMPTY_PRODUCT);
  const [error, setError] = useState(null);
  // Names that were not saved while the form already held the next product.
  const [notAdded, setNotAdded] = useState([]);
  const nameRef = useRef(null);

  const valueRef = useRef(value);
  valueRef.current = value;

  const submit = async (event) => {
    event.preventDefault();
    if (!value.name.trim()) {
      setError(t("shopping.addProduct.required", "Enter the product name."));
      nameRef.current?.focus();
      return;
    }
    setError(null);
    setNotAdded([]);
    const draft = value;
    valueRef.current = EMPTY_PRODUCT; // a second submit of the same event loop sees an empty form
    setValue(EMPTY_PRODUCT);
    nameRef.current?.focus();
    try {
      await onAdd(normalizeProductInput(draft));
    } catch {
      // The error toast comes from the hook. Give the text back, unless the next one is being typed.
      if (valueRef.current.name.trim()) setNotAdded((names) => [...names, draft.name.trim()]);
      else {
        valueRef.current = draft;
        setValue(draft);
      }
    }
  };

  return (
    <form className="add-product" onSubmit={submit} noValidate aria-label={t("shopping.addProduct.title", "Add product")}>
      <ProductFields value={value} onChange={setValue} nameRef={nameRef} nameError={error} idPrefix="add-product" />
      <Button type="submit" className="add-product__submit">
        {t("shopping.addProduct.submit", "Add")}
      </Button>
      {notAdded.length > 0 && (
        <p className="field__error add-product__failed" role="alert">
          {t("shopping.addProduct.notAdded", "Not added: {names}", { names: notAdded.join(", ") })}
        </p>
      )}
    </form>
  );
}
