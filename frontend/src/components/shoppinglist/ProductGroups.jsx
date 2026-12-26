import React, { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { IconButton, VisuallyHidden } from "../ui";
import { productsOf } from "../../hooks/useShopping";
import { groupByCategory, moveKey } from "../../utils/shoppingCategories";
import ProductRow from "./ProductRow";

/**
 * Products grouped by category in the order of `list.categoryOrder`.
 * The category is rendered only through the allowlist (SR-14): ids, keys and
 * translation keys come from the 12 known keys, never from server text.
 *
 * With `canManage` (shopping.manage) and more than one group each header has
 * move up / move down buttons (keyboard, screen readers) and a drag handle
 * (mouse, native HTML5 drag and drop). Saving goes through
 * `shopping.reorderCategories` (PATCH `categoryOrder`, optimistic).
 */
export default function ProductGroups({ list, canManage, shopping }) {
  const { t } = useTranslation();
  const groups = groupByCategory(productsOf(list), list.categoryOrder);
  const keys = groups.map((group) => group.category);
  const canMove = canManage && groups.length > 1;
  const [announcement, setAnnouncement] = useState("");
  const [dragKey, setDragKey] = useState(null);
  const [overKey, setOverKey] = useState(null);
  const buttons = useRef(new Map());
  const pendingFocus = useRef(null);
  // Inline edit drafts by product: a row that moves to another group (category changed
  // elsewhere) is remounted by React and picks its draft up from here.
  const [editDrafts] = useState(() => new Map());

  const labelOf = (key) => t(`shopping.category.${key}`, key);

  const move = (key, to, focusDirection = null) => {
    const next = moveKey(keys, key, to);
    if (!next) return;
    pendingFocus.current = focusDirection ? { key, direction: focusDirection } : null;
    setAnnouncement(
      t("shopping.category.moved", "Category {name} moved to position {position} of {total}", {
        name: labelOf(key),
        position: next.indexOf(key) + 1,
        total: next.length,
      }),
    );
    shopping.reorderCategories(list, next);
  };

  // Keep keyboard focus on the moved header's controls after the DOM was reordered.
  const order = keys.join();
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const same = buttons.current.get(`${pending.key}:${pending.direction}`);
    const other = buttons.current.get(`${pending.key}:${pending.direction === "up" ? "down" : "up"}`);
    const target = same && !same.disabled ? same : other;
    target?.focus();
  }, [order]);

  const register = (key, direction) => (node) => {
    if (node) buttons.current.set(`${key}:${direction}`, node);
    else buttons.current.delete(`${key}:${direction}`);
  };

  return (
    <>
      {canMove && (
        <VisuallyHidden role="status" aria-live="polite">
          {announcement}
        </VisuallyHidden>
      )}
      {groups.map((group, index) => {
        const key = group.category;
        const label = labelOf(key);
        const headingId = `product-group-${key}`;
        return (
          <section
            key={key}
            className={`product-group${canMove && overKey === key && dragKey !== key ? " is-drop-target" : ""}`}
            aria-labelledby={headingId}
            onDragOver={
              canMove && dragKey
                ? (event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    if (overKey !== key) setOverKey(key);
                  }
                : undefined
            }
            onDrop={
              canMove && dragKey
                ? (event) => {
                    event.preventDefault();
                    move(dragKey, index);
                    setDragKey(null);
                    setOverKey(null);
                  }
                : undefined
            }
          >
            <div className="product-group__head">
              {canMove && (
                <span
                  className="product-group__handle"
                  draggable
                  aria-hidden="true"
                  title={t("shopping.category.drag", "Drag to change the category order")}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", label);
                    const section = event.currentTarget.closest(".product-group");
                    if (section) event.dataTransfer.setDragImage(section, 0, 0);
                    setDragKey(key);
                  }}
                  onDragEnd={() => {
                    setDragKey(null);
                    setOverKey(null);
                  }}
                >
                  ⠿
                </span>
              )}
              <h3 id={headingId} className="product-group__title">
                {label}
              </h3>
              {canMove && (
                <span className="product-group__move">
                  <IconButton
                    ref={register(key, "up")}
                    icon="up"
                    variant="ghost"
                    label={t("shopping.category.moveUp", "Move category {name} up", { name: label })}
                    disabled={index === 0}
                    onClick={() => move(key, index - 1, "up")}
                  />
                  <IconButton
                    ref={register(key, "down")}
                    icon="down"
                    variant="ghost"
                    label={t("shopping.category.moveDown", "Move category {name} down", { name: label })}
                    disabled={index === groups.length - 1}
                    onClick={() => move(key, index + 1, "down")}
                  />
                </span>
              )}
            </div>
            <ul className="product-rows">
              {group.products.map((product) => (
                <ProductRow
                  key={product.id ?? product.name}
                  product={product}
                  canManage={canManage}
                  drafts={editDrafts}
                  onToggle={(p) => shopping.toggleProduct(list, p)}
                  onSave={(changes) => shopping.updateProduct(list, product, changes)}
                  onDelete={(p) => shopping.removeProduct(list, p)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
