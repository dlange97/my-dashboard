import React, { useEffect, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { useLiveDraft } from "../../live/useLiveDraft";
import { Button, IconButton, RemoteChangeNotice, VisuallyHidden } from "../ui";
import ProductFields, { normalizeProductInput, productToFormValue } from "./ProductFields";

/** Two form values are the same product when what would be saved is the same. */
const sameProduct = (a, b) => JSON.stringify(normalizeProductInput(a)) === JSON.stringify(normalizeProductInput(b));

export const productDraftKey = (product) => String(product.id ?? product.name);

/**
 * Inline edit of one product. `product` is the live item: a change made
 * elsewhere replaces an untouched form in place and only shows a notice
 * once the user edited it. The draft is mirrored into `drafts` (owned by
 * ProductGroups), so it survives the row moving to another category group.
 */
function ProductEditForm({ product, drafts, onSave, onDone }) {
  const { t } = useTranslation();
  const key = productDraftKey(product);
  const [saving, setSaving] = useState(false);
  const live = useLiveDraft(product, productToFormValue, {
    paused: saving,
    isEqual: sameProduct,
    initial: drafts?.get(key) ?? null,
  });

  useEffect(() => {
    drafts?.set(key, { draft: live.draft, base: live.base });
  }, [drafts, key, live.draft, live.base]);

  const finish = () => {
    drafts?.delete(key);
    onDone();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!live.draft.name.trim()) return;
    setSaving(true);
    try {
      await onSave(normalizeProductInput(live.draft));
      finish();
    } catch {
      setSaving(false);
    }
  };

  return (
    <li className="product-row product-row--editing">
      <form className="product-edit" onSubmit={submit}>
        <RemoteChangeNotice stale={live.stale} onReload={live.reload} className="product-edit__notice" />
        <ProductFields value={live.draft} onChange={live.setDraft} idPrefix={`product-${product.id}`} baselineName={product.name ?? ""} />
        <div className="product-edit__actions">
          <Button variant="ghost" size="sm" onClick={finish} disabled={saving}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button size="sm" type="submit" loading={saving}>
            {t("common.save", "Save")}
          </Button>
        </div>
      </form>
    </li>
  );
}

/**
 * Product: native checkbox (Space ticks it off, the screen reader says
 * "checked"), crossed-out name + "bought" text for screen readers, inline
 * edit and delete for shopping.manage.
 */
export default function ProductRow({ product, canManage, drafts, onToggle, onSave, onDelete }) {
  const { t } = useTranslation();
  // A draft kept by ProductGroups means this row was being edited before a remount.
  const [editing, setEditing] = useState(() => Boolean(drafts?.has(productDraftKey(product))));
  const unit = t(`shopping.unit.${product.weight || "szt"}`, product.weight || "szt");

  if (editing) {
    return <ProductEditForm product={product} drafts={drafts} onSave={onSave} onDone={() => setEditing(false)} />;
  }

  return (
    <li className={`product-row${product.bought ? " is-bought" : ""}`}>
      <label className="product-row__check">
        <input type="checkbox" checked={Boolean(product.bought)} onChange={() => onToggle(product)} />
        <span className="product-row__name">
          {product.name}
          {product.bought && <VisuallyHidden> ({t("shopping.bought", "bought")})</VisuallyHidden>}
        </span>
      </label>
      <span className="product-row__qty">
        {product.qty} {unit}
      </span>
      {canManage && (
        <span className="product-row__actions">
          <IconButton
            icon="edit"
            variant="ghost"
            label={t("shopping.product.edit", "Edit {name}", { name: product.name })}
            onClick={() => setEditing(true)}
          />
          <IconButton
            icon="delete"
            variant="danger"
            label={t("shopping.product.delete", "Delete {name}", { name: product.name })}
            onClick={() => onDelete(product)}
          />
        </span>
      )}
    </li>
  );
}
