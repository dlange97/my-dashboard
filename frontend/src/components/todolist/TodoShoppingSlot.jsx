import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { progressOf, useShopping } from "../../hooks/useShopping";
import ProductGroups from "../shoppinglist/ProductGroups";
import { EMPTY_PRODUCT, normalizeProductInput } from "../shoppinglist/ProductFields";
import { Button, Field, Input, Select } from "../ui";
import TodoLinkUnavailable from "./TodoLinkUnavailable";
import TodoShareHint, { missingPeople } from "./TodoShareHint";
import "../shoppinglist/shopping.css";

export default function TodoShoppingSlot({ todo, canManage, onLink }) {
  const { t } = useTranslation();
  const shopping = useShopping();
  const queryClient = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const list = todo.shoppingListId == null ? null : shopping.lists.find((entry) => String(entry.id) === String(todo.shoppingListId));
  const hidden = todo.hasShoppingList && todo.shoppingListId == null;

  // The list may have been shared or restored since the tasks were loaded.
  useEffect(() => {
    if (hidden) queryClient.invalidateQueries({ queryKey: ["todos"] });
  }, [hidden, queryClient]);

  const detach = () => {
    setChoosing(false);
    return onLink(() => api.detachTodoShoppingList(todo.id));
  };

  if (list) return <LinkedList todo={todo} list={list} shopping={shopping} canManage={canManage} onDetach={detach} />;
  if (todo.hasShoppingList) {
    if (todo.shoppingListId != null && shopping.query.isPending) {
      return <p className="todo-links__meta">{t("common.loading", "Loading…")}</p>;
    }
    return (
      <TodoLinkUnavailable
        todo={todo}
        canManage={canManage}
        text={t("todo.links.shoppingHidden", "A shopping list is attached, but you can't see it (not shared with you, or in the trash).")}
        detachLabel={t("todo.links.detachShopping", "Detach the shopping list")}
        onDetach={detach}
      />
    );
  }
  if (!canManage) return null;
  if (!choosing) {
    return (
      <div className="todo-links__choosers">
        <Button variant="ghost" size="sm" iconStart="🛒" onClick={() => setChoosing(true)}>
          {t("todo.links.addShopping", "Add a shopping list")}
        </Button>
      </div>
    );
  }
  return <ShoppingChooser todo={todo} shopping={shopping} onLink={onLink} />;
}

function ShoppingChooser({ todo, shopping, onLink }) {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const canCreate = Boolean(hasPermission?.("shopping.manage"));
  const available = shopping.lists.filter((list) => list.status !== "archived");
  const [selected, setSelected] = useState("");
  const [name, setName] = useState(todo.text ?? "");
  const [busy, setBusy] = useState(false);
  // a list that was created but could not be attached is not created again
  const created = useRef(null);

  const attach = (listId) => onLink(() => api.attachTodoShoppingList(todo.id, listId));

  const run = async (work) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const createAndAttach = (event) => {
    event.preventDefault();
    const value = name.trim();
    if (!value || busy) return;
    run(async () => {
      try {
        if (created.current?.name !== value) created.current = { name: value, list: await shopping.createList({ name: value }) };
      } catch {
        return; // the toast comes from the hook; the name stays in the field
      }
      await attach(created.current.list.id);
    });
  };

  return (
    <section className="todo-links__section" aria-label={t("todo.links.shopping", "Shopping list")}>
      {available.length > 0 && (
        <form
          className="todo-links__inline"
          onSubmit={(event) => {
            event.preventDefault();
            if (selected) run(() => attach(Number(selected)));
          }}
        >
          <Field label={t("todo.links.existingShopping", "Existing shopping list")}>
            <Select value={selected} onChange={(e) => setSelected(e.target.value)}>
              <option value="">{t("todo.links.choose", "Choose…")}</option>
              {available.map((list) => (
                <option key={list.id} value={list.id}>
                  {list.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" variant="secondary" disabled={!selected || busy}>
            {t("todo.links.attach", "Attach")}
          </Button>
        </form>
      )}
      {canCreate && (
        <form className="todo-links__inline" onSubmit={createAndAttach}>
          <Field label={t("todo.links.newShopping", "New shopping list")}>
            <Input value={name} maxLength={255} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button type="submit" disabled={!name.trim()} loading={busy}>
            {t("todo.links.create", "Create and attach")}
          </Button>
        </form>
      )}
      {!canCreate && available.length === 0 && <p className="todo-links__meta">{t("todo.links.noShopping", "There is no shopping list to attach.")}</p>}
    </section>
  );
}

function LinkedList({ todo, list, shopping, canManage, onDetach }) {
  const { t } = useTranslation();
  const { user, hasPermission } = useAuth();
  const canEdit = Boolean(hasPermission?.("shopping.manage"));
  const { bought, total } = progressOf(list);
  const missing = canEdit && list.ownerId === user?.id ? missingPeople(todo, list.sharedWithUserIds, user?.id) : [];

  return (
    <section className="todo-links__section" aria-label={t("todo.links.shopping", "Shopping list")}>
      <div className="todo-links__head">
        <h3 className="todo-links__title">
          <Link to={`/shopping/${list.id}`}>{list.name}</Link>
        </h3>
        <span className="todo-links__meta">{t("shopping.progress", "{bought} of {total} bought", { bought, total })}</span>
        {canManage && (
          <Button variant="ghost" size="sm" onClick={onDetach} aria-label={t("todo.links.detachShopping", "Detach the shopping list")}>
            {t("todo.links.detach", "Detach")}
          </Button>
        )}
      </div>
      {missing.length > 0 && (
        <TodoShareHint
          people={missing}
          scope={(names) =>
            t("todo.links.scopeShopping", "{names} will get the whole shopping list “{title}”. They keep access after you detach it or stop sharing the task.", { names, title: list.name })
          }
          shareOne={(userId) => shopping.share(list, userId)}
        />
      )}
      <ProductGroups list={list} canManage={false} shopping={shopping} />
      {canEdit && list.status !== "archived" && <QuickProduct onAdd={(product) => shopping.addProduct(list, product)} />}
    </section>
  );
}

/** Name only, Enter adds the next one; quantities and categories are edited on the list itself. */
function QuickProduct({ onAdd }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const value = name.trim();
    if (!value) return;
    setName("");
    try {
      await onAdd(normalizeProductInput({ ...EMPTY_PRODUCT, name: value }));
    } catch {
      setName((current) => current || value);
    }
  };
  const label = t("shopping.addProduct.title", "Add product");
  return (
    <form className="todo-links__inline" onSubmit={submit}>
      <Input aria-label={label} placeholder={label} value={name} maxLength={255} onChange={(e) => setName(e.target.value)} />
      <Button type="submit" variant="secondary">
        {t("common.add", "Add")}
      </Button>
    </form>
  );
}
