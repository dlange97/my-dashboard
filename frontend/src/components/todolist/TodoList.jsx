import React, { useMemo, useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { useAuth } from "../../context/AuthContext";
import api from "../../api/api";
import { useTodos } from "../../hooks/useTodos";
import { useShareModal } from "../../hooks/useShareModal";
import { dueGroup } from "../../utils/dueDate";
import {
  Button,
  EmptyState,
  Field,
  Input,
  ListSkeleton,
  PageHeader,
  QueryBoundary,
  Segmented,
  useToast,
} from "../ui";
import ShareUserModal from "../ui/ShareUserModal";
import TodoRow from "./TodoRow";
import TodoAddForm from "./TodoAddForm";
import TodoEditDialog from "./TodoEditDialog";
import { findLive } from "../../live/useLiveDraft";
import "./todo.css";

const GROUPS = [
  ["overdue", "todo.group.overdue", "Overdue"],
  ["today", "todo.group.today", "Today"],
  ["tomorrow", "todo.group.tomorrow", "Tomorrow"],
  ["later", "todo.group.later", "Later"],
  ["none", "todo.group.noDate", "No due date"],
];

function byDueDate(a, b) {
  const da = a.dueDate ? Date.parse(a.dueDate) : Infinity;
  const db = b.dueDate ? Date.parse(b.dueDate) : Infinity;
  if (da !== db) return (Number.isNaN(da) ? Infinity : da) - (Number.isNaN(db) ? Infinity : db);
  return String(a.text ?? "").localeCompare(String(b.text ?? ""));
}

function groupOpen(todos) {
  const groups = new Map(GROUPS.map(([id]) => [id, []]));
  todos.forEach((todo) => {
    const group = dueGroup(todo.dueDate);
    groups.get(group === "week" ? "later" : group).push(todo);
  });
  return groups;
}

export default function TodoList() {
  const { t } = useTranslation();
  const { user, hasPermission } = useAuth();
  const toast = useToast();
  const canManage = hasPermission?.("todos.manage") ?? true;
  const { query, todos, add, update, toggle, remove, saveLink } = useTodos();
  const [expandedId, setExpandedId] = useState(null);
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null);
  const addInputRef = useRef(null);
  const share = useShareModal();

  const needle = search.trim().toLowerCase();
  const matching = useMemo(
    () => todos.filter((todo) => !needle || String(todo.text ?? "").toLowerCase().includes(needle)),
    [todos, needle],
  );
  const open = matching.filter((todo) => !todo.done).sort(byDueDate);
  const done = matching.filter((todo) => todo.done).sort(byDueDate);
  const openCount = todos.filter((todo) => !todo.done).length;
  const doneCount = todos.length - openCount;
  const visible = filter === "open" ? open : done;
  const editingLive = findLive(todos, editing);

  const handleShare = async (selectedUser) => {
    if (!share.shareTarget?.id || !selectedUser?.id) return;
    try {
      await api.shareTodo(share.shareTarget.id, selectedUser.id);
      query.refetch();
      share.closeShareModal();
      toast.success(t("share.done", "Shared."));
    } catch {
      toast.error(t("share.error", "Couldn't share."));
    }
  };

  const renderRow = (todo) => (
    <TodoRow
      key={todo.id}
      todo={todo}
      canManage={canManage}
      canShare={todo.ownerId === user?.id}
      isMine={(todo.createdBy ?? todo.ownerId) === user?.id}
      onToggle={toggle}
      onEdit={setEditing}
      onShare={share.openShareModal}
      onDelete={remove}
      expanded={expandedId === todo.id}
      onExpand={() => setExpandedId((current) => (current === todo.id ? null : todo.id))}
      onLink={saveLink}
    />
  );

  const emptyState =
    needle && visible.length === 0 ? (
      <EmptyState variant="filtered" onClearFilters={() => setSearch("")} />
    ) : filter === "done" ? (
      <EmptyState title={t("todo.empty.done", "Nothing completed yet.")} />
    ) : (
      <EmptyState
        title={t("todo.empty.title", "All done!")}
        body={t("todo.empty.body", "Add your first task so you don't forget anything.")}
      />
    );

  return (
    <div className="todo-page">
      <PageHeader
        title={t("todo.title", "Tasks")}
        actions={
          canManage && (
            <Button iconStart="+" className="todo-page__add" onClick={() => addInputRef.current?.focus()}>
              {t("todo.add", "Add task")}
            </Button>
          )
        }
      />

      {canManage && <TodoAddForm ref={addInputRef} onAdd={add} />}

      <div className="todo-toolbar">
        <Segmented
          label={t("todo.filter.label", "Show")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: "open", label: t("todo.filter.open", "To do"), count: openCount },
            { value: "done", label: t("todo.filter.done", "Done"), count: doneCount },
          ]}
        />
        <Field label={t("common.search", "Search")} className="todo-toolbar__search">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
      </div>

      <QueryBoundary
        query={query}
        loading={<ListSkeleton rows={5} />}
        empty={emptyState}
        isEmpty={() => visible.length === 0}
      >
        {() =>
          filter === "done" ? (
            <ul className="todo-rows" aria-label={t("todo.filter.done", "Done")}>
              {done.map(renderRow)}
            </ul>
          ) : (
            <div className="todo-groups">
              {[...groupOpen(open)].map(([groupId, items]) => {
                if (items.length === 0) return null;
                const [, key, fallback] = GROUPS.find(([id]) => id === groupId);
                const headingId = `todo-group-${groupId}`;
                return (
                  <section key={groupId} className="todo-group" aria-labelledby={headingId}>
                    <h2 id={headingId} className="todo-group__title">
                      {t(key, fallback)}
                    </h2>
                    <ul className="todo-rows">{items.map(renderRow)}</ul>
                  </section>
                );
              })}
            </div>
          )
        }
      </QueryBoundary>

      {canManage && (
        <button
          type="button"
          className="todo-fab"
          aria-label={t("todo.add", "Add task")}
          onClick={() => addInputRef.current?.focus()}
        >
          <span aria-hidden="true">+</span>
        </button>
      )}

      {editing && (
        <TodoEditDialog
          todo={editingLive.item}
          removed={editingLive.removed}
          onSave={(payload) => update(editingLive.item, payload)}
          onClose={() => setEditing(null)}
        />
      )}

      <ShareUserModal
        isOpen={Boolean(share.shareTarget)}
        title={t("todo.shareTitle", "Share task")}
        loading={share.shareUsersLoading}
        users={share.shareUsers}
        search={share.shareSearch}
        onSearchChange={share.setShareSearch}
        currentUserId={user?.id}
        alreadySharedUserIds={share.shareTarget?.sharedWithUserIds ?? []}
        onClose={share.closeShareModal}
        onConfirm={handleShare}
      />
    </div>
  );
}
