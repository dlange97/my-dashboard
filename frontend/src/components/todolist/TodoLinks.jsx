import React from "react";
import { useOptionalChecklists } from "../../checklists/ChecklistsContext";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import TodoChecklistSlot from "./TodoChecklistSlot";
import TodoShoppingSlot from "./TodoShoppingSlot";

/** What is attached to a task, opened in place under its row. */
export default function TodoLinks({ id, todo, canManage, onLink }) {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const checklists = useOptionalChecklists();
  const shopping = Boolean(hasPermission?.("shopping.view"));
  const checklist = Boolean(checklists?.enabled);
  const nothing = !(shopping && (todo.hasShoppingList || canManage)) && !(checklist && (todo.hasChecklistRun || canManage));

  return (
    <div id={id} className="todo-links" role="group" aria-label={t("todo.links.label", "Attached to “{name}”", { name: todo.text })}>
      {shopping && <TodoShoppingSlot todo={todo} canManage={canManage} onLink={onLink} />}
      {checklist && <TodoChecklistSlot todo={todo} canManage={canManage} onLink={onLink} />}
      {nothing && <p className="todo-links__meta">{t("todo.links.none", "Nothing is attached to this task.")}</p>}
    </div>
  );
}
