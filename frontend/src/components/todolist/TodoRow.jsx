import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Avatar, Badge, Menu, IconButton } from "../ui";
import { daysUntil, formatDue } from "../../utils/dueDate";

/**
 * One task: native checkbox (Space toggles), due date, author avatar for
 * tasks shared with me, and the ⋯ menu (Edit, Share, Delete).
 */
export default function TodoRow({ todo, canManage, canShare, isMine, onToggle, onEdit, onShare, onDelete }) {
  const { t, locale } = useTranslation();
  const days = daysUntil(todo.dueDate);
  const overdue = !todo.done && days !== null && days < 0;
  const due = formatDue(todo.dueDate, t, locale === "en" ? "en-GB" : "pl-PL");
  const readOnlyHint = canManage ? undefined : t("readOnly.short", "View only");

  const items = [
    { id: "edit", label: t("common.edit", "Edit"), onSelect: () => onEdit(todo) },
    canShare && { id: "share", label: t("todo.shareTask", "Share task"), onSelect: () => onShare(todo) },
    { type: "separator" },
    { id: "delete", label: t("common.delete", "Delete"), danger: true, onSelect: () => onDelete(todo) },
  ].filter(Boolean);

  return (
    <li className={`todo-row${todo.done ? " is-done" : ""}`}>
      <label className="todo-row__check" title={readOnlyHint}>
        <input
          type="checkbox"
          checked={Boolean(todo.done)}
          disabled={!canManage}
          onChange={() => onToggle(todo)}
        />
        <span className="todo-row__text">{todo.text}</span>
      </label>
      <span className="todo-row__meta">
        {overdue && (
          <Badge variant="danger">
            <span aria-hidden="true">⚠ </span>
            {t("todo.overdue", "overdue")}
          </Badge>
        )}
        {due && <span className="todo-row__due">{due}</span>}
        {!isMine && (todo.createdByName || todo.ownerName) && (
          <Avatar name={todo.createdByName ?? todo.ownerName} userKey={todo.createdBy ?? todo.ownerId} size={24} />
        )}
      </span>
      {canManage && (
        <Menu
          items={items}
          label={t("todo.actions", "Actions for “{name}”", { name: todo.text })}
          trigger={({ ref, props }) => (
            <IconButton
              ref={ref}
              icon="more"
              variant="ghost"
              label={t("todo.actions", "Actions for “{name}”", { name: todo.text })}
              {...props}
            />
          )}
        />
      )}
    </li>
  );
}
