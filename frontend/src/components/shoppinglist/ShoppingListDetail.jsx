import React, { useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Badge, Button, EmptyState, IconButton, Menu } from "../ui";
import { formatDue } from "../../utils/dueDate";
import { progressOf } from "../../hooks/useShopping";
import AddProductBar from "./AddProductBar";
import ListMetaForm from "./ListMetaForm";
import ProductGroups from "./ProductGroups";

/**
 * One list: header (name, due date, progress, Share, ⋯), add-product bar
 * (shopping.manage), products grouped by category, "Mark all as bought".
 * Ticking products off works with shopping.view only (K8).
 */
export default function ShoppingListDetail({
  list,
  canManage,
  canShare,
  headingRef,
  shopping,
  onShare,
  onDelete,
}) {
  const { t, locale } = useTranslation();
  const [editingMeta, setEditingMeta] = useState(false);
  const { bought, total } = progressOf(list);
  const due = formatDue(list.dueDate, t, locale === "en" ? "en-GB" : "pl-PL");
  const archived = list.status === "archived";

  const menuItems = [
    canManage && { id: "edit", label: t("shopping.editMeta", "Edit name and due date"), onSelect: () => setEditingMeta(true) },
    { id: "print", label: t("shopping.print", "Print"), onSelect: () => window.print() },
    canManage && {
      id: "archive",
      label: archived ? t("shopping.restore", "Restore") : t("shopping.archive", "Archive"),
      onSelect: () => shopping.setStatus(list, archived ? "active" : "archived"),
    },
    canManage && { type: "separator" },
    canManage && { id: "delete", label: t("shopping.delete.open", "Delete list…"), danger: true, onSelect: () => onDelete(list) },
  ].filter(Boolean);

  return (
    <article className="shopping-detail" aria-labelledby="shopping-detail-title" id="shopping-list-print">
      <header className="shopping-detail__header">
        {editingMeta ? (
          <ListMetaForm
            initial={list}
            submitLabel={t("common.save", "Save")}
            onCancel={() => setEditingMeta(false)}
            onSubmit={async (meta) => {
              await shopping.updateMeta(list, meta);
              setEditingMeta(false);
            }}
          />
        ) : (
          <div className="shopping-detail__title-row">
            <h2 id="shopping-detail-title" className="shopping-detail__title" tabIndex={-1} ref={headingRef}>
              {list.name}
            </h2>
            <div className="shopping-detail__actions">
              {canShare && (
                <Button variant="secondary" size="sm" iconStart="👥" onClick={() => onShare(list)}>
                  {t("shopping.share", "Share")}
                </Button>
              )}
              <Menu
                items={menuItems}
                label={t("shopping.listActions", "Actions for list “{name}”", { name: list.name })}
                trigger={({ ref, props }) => (
                  <IconButton
                    ref={ref}
                    icon="more"
                    variant="ghost"
                    label={t("shopping.listActions", "Actions for list “{name}”", { name: list.name })}
                    {...props}
                  />
                )}
              />
            </div>
          </div>
        )}
        <p className="shopping-detail__meta">
          {due && <span>{t("shopping.due.prefix", "Due: {date}", { date: due })}</span>}
          {archived && <Badge>{t("shopping.archived", "Archived")}</Badge>}
          {total > 0 && (
            <span className="shopping-detail__progress">
              <progress max={total} value={bought} aria-hidden="true" />
              {t("shopping.progress", "{bought} of {total} bought", { bought, total })}
            </span>
          )}
        </p>
      </header>

      {canManage && !archived && <AddProductBar onAdd={(product) => shopping.addProduct(list, product)} />}

      {total === 0 ? (
        <EmptyState
          variant="compact"
          as="h3"
          title={
            canManage
              ? t("shopping.empty.products", "The list is empty. Add the first product above.")
              : t("shopping.empty.productsRo", "The list is empty.")
          }
        />
      ) : (
        <>
          <ProductGroups list={list} canManage={canManage} shopping={shopping} />
          {bought < total && (
            <Button variant="secondary" onClick={() => shopping.markAllBought(list)} className="shopping-detail__all">
              {t("shopping.markAllBought", "Mark all as bought")}
            </Button>
          )}
        </>
      )}
    </article>
  );
}
