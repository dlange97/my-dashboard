import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Avatar, Badge, Menu, IconButton } from "../ui";
import { daysUntil, formatDue } from "../../utils/dueDate";
import TodoLinkBadges from "./TodoLinkBadges";
import TodoLinks from "./TodoLinks";

/**
 * One task: native checkbox (Space toggles), the title that opens what is
 * attached (shopping list, checklist) in place, due date, author avatar for
 * tasks shared with me, and the ⋯ menu (Edit, Share, Delete).
 */
export default function TodoRow({ todo, canManage, canShare, isMine, onToggle, onEdit, onShare, onDelete, expanded, onExpand, onLink }) {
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

  const panelId = `todo-links-${todo.id}`;

  return (
    <li className={`todo-row${todo.done ? " is-done" : ""}`}>
      <label className="todo-row__check" title={readOnlyHint}>
        <input
          type="checkbox"
          aria-label={todo.text}
          checked={Boolean(todo.done)}
          disabled={!canManage}
          onChange={() => onToggle(todo)}
        />
      </label>
      <button
        type="button"
        className="todo-row__open"
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        onClick={onExpand}
      >
        <span className="todo-row__text">{todo.text}</span>
        <TodoLinkBadges todo={todo} />
      </button>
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
      {expanded && <TodoLinks id={panelId} todo={todo} canManage={canManage} onLink={onLink} />}
    </li>
  );
}
