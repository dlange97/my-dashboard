import React from "react";
import api from "../../api/api";
import { asList } from "../../api/lists";
import { useSessionWrite } from "../../live/useSessionWrite";
import { useTodosQuery } from "../../api/queries";
import { queryKeys } from "../../api/queryClient";
import { useTranslation } from "../../context/TranslationContext";
import { useAuth } from "../../context/AuthContext";
import { useToast, EmptyState } from "../ui";
import DashboardTile from "./DashboardTile";
import { TodoIcon } from "../icons/FeatureIcons";
import { daysUntil, formatDue } from "../../utils/dueDate";

const SHOWN = 4;

/** Open tasks, nearest due date first (no date last). */
function upcoming(todos) {
  return todos
    .filter((todo) => !todo?.done)
    .sort((a, b) => (daysUntil(a.dueDate) ?? Infinity) - (daysUntil(b.dueDate) ?? Infinity));
}

export default function TodoSummary({ frame }) {
  const { t, locale } = useTranslation();
  const { user, hasPermission } = useAuth();
  const toast = useToast();
  const canManage = hasPermission?.("todos.manage") ?? false;
  const sessionWrite = useSessionWrite();
  const queryKey = queryKeys.todos(user?.instanceId);
  const query = useTodosQuery();
  const open = upcoming(asList(query.data));

  // SR-L36: an answer that arrives after logout / instance switch writes nothing.
  const replaceTodo = (updated) =>
    sessionWrite(queryKey, (prev) =>
      asList(prev).map((todo) => (todo.id === updated.id ? updated : todo)),
    );

  const toggle = async (todo) => {
    // Optimistic: the task leaves the tile at once, "Undo" toggles it back.
    replaceTodo({ ...todo, done: !todo.done });
    try {
      replaceTodo(await api.toggleTodo(todo.id));
      toast.show({
        message: t("todo.doneToast", "Completed “{name}”.", { name: todo.text }),
        action: {
          label: t("common.undo", "Undo"),
          onClick: () =>
            api
              .toggleTodo(todo.id)
              .then(replaceTodo)
              .catch(() => toast.error(t("todo.toggleError", "Couldn't update the task."))),
        },
      });
    } catch {
      replaceTodo(todo);
      toast.error(t("todo.toggleError", "Couldn't update the task."));
    }
  };

  return (
    <DashboardTile
      frame={{ ...frame, errorTitle: t("dashboard.tile.todos.error", "Couldn't load tasks.") }}
      title={t("todo.title", "To-Do List")}
      icon={<TodoIcon size={18} />}
      count={query.data === undefined ? undefined : open.length}
      link={{ to: "/todos", label: t("dashboard.tile.todos.all", "All tasks") }}
      query={query}
      isEmpty={() => open.length === 0}
      empty={
        <EmptyState
          variant="compact"
          as="h3"
          title={t("dashboard.tile.todos.empty", "No tasks for the coming days.")}
        />
      }
    >
      {() => (
        <ul className="dash-list">
          {open.slice(0, SHOWN).map((todo) => {
            const due = formatDue(todo.dueDate, t, locale);
            const overdue = (daysUntil(todo.dueDate) ?? 0) < 0;
            return (
              <li key={todo.id} className="dash-list__item">
                {canManage ? (
                  <label className="dash-check">
                    <input type="checkbox" checked={false} onChange={() => toggle(todo)} />
                    <span className="dash-list__text">{todo.text}</span>
                  </label>
                ) : (
                  <span className="dash-list__text">{todo.text}</span>
                )}
                {due && (
                  <span className={`dash-list__meta${overdue ? " is-overdue" : ""}`}>
                    {overdue ? `${t("todo.due.overdue", "overdue")} · ` : ""}
                    {due}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </DashboardTile>
  );
}
