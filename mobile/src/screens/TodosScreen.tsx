import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Alert,
  RefreshControl,
} from "react-native";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import { apiErrorMessage } from "../api/errors";
import { fillTemplate, useDeleteWithUndo } from "../hooks/useDeleteWithUndo";
import { Button, Pagination, ShareUserModal } from "../components/ui";
import { colors, borderRadius, fontSize, spacing, shadows } from "../theme";
import { useScreenInsets } from "../hooks/useScreenInsets";
import type { TodoItem } from "../types";
import { useLiveResource } from "../live/useLiveResource";
import { LIVE } from "../live/invalidate";

const PAGE_SIZE = 10;
const NO_TODOS: TodoItem[] = [];
const TODO_KEYS = [LIVE.todos];

function dueDateTime(item: TodoItem): number {
  if (!item?.dueDate) return Number.POSITIVE_INFINITY;
  const ts = Date.parse(item.dueDate);
  return Number.isNaN(ts) ? Number.POSITIVE_INFINITY : ts;
}

export default function TodosScreen() {
  const insets = useScreenInsets();
  const { t } = useTranslation();
  const { user } = useAuth();
  const deleteWithUndo = useDeleteWithUndo();
  // L0: first load shows "Loading", every later refresh is silent and keeps the list (useLiveResource)
  const resource = useLiveResource<TodoItem[]>({ keys: TODO_KEYS, fetch: async () => (await api.getTodos()) ?? [] });
  const todos = resource.data ?? NO_TODOS;
  const { mutate } = resource;
  const setTodos = useCallback((update: (prev: TodoItem[]) => TodoItem[]) => mutate((prev) => update(prev ?? [])), [mutate]);
  const loading = resource.initialLoading;
  const error = resource.data === undefined && resource.error ? apiErrorMessage(resource.error, "Failed to load") : "";
  const [page, setPage] = useState(1);

  // New todo form
  const [showForm, setShowForm] = useState(false);
  const [newText, setNewText] = useState("");
  const [newDueDate, setNewDueDate] = useState("");

  // Share
  const [shareTarget, setShareTarget] = useState<TodoItem | null>(null);

  const { refreshing, refresh: handleRefresh } = resource;

  const addTodo = async () => {
    if (!newText.trim()) return;
    try {
      const created = await api.createTodo({
        text: newText.trim(),
        dueDate: newDueDate || null,
      });
      setTodos((prev) => [...prev, created]);
      setNewText("");
      setNewDueDate("");
      setShowForm(false);
    } catch (err: unknown) {
      Alert.alert(t("common.error", "Error"), apiErrorMessage(err, "Failed to create todo"));
    }
  };

  const toggleTodo = async (item: TodoItem) => {
    try {
      const updated = await api.toggleTodo(item.id);
      setTodos((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err: unknown) {
      Alert.alert(t("common.error", "Error"), apiErrorMessage(err, "Failed to toggle"));
    }
  };

  // K6: no confirmation – the task goes to the trash and "Undo" restores it
  // (same pattern as the web).
  const deleteTodo = async (item: TodoItem) => {
    try {
      await deleteWithUndo<TodoItem>({
        resource: "todos",
        id: item.id,
        remove: () => api.deleteTodo(item.id),
        onRemoved: () =>
          setTodos((prev) => prev.filter((todo) => todo.id !== item.id)),
        onRestored: (restored) =>
          setTodos((prev) =>
            prev.some((todo) => todo.id === restored.id)
              ? prev
              : [...prev, restored],
          ),
        message: fillTemplate(t("todo.toast.deleted", "Deleted “{name}”."), {
          name: item.text,
        }),
        restoreErrorMessage: t("todo.restoreError", "Couldn't restore the task."),
      });
    } catch (err: unknown) {
      Alert.alert(
        t("common.error", "Error"),
        apiErrorMessage(err, t("todo.deleteError", "Couldn't delete the task.")),
      );
    }
  };

  const handleShare = async (selectedUser: { id: string }) => {
    if (!shareTarget) return;
    try {
      const updated = await api.shareTodo(shareTarget.id, selectedUser.id);
      setTodos((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setShareTarget(null);
    } catch (err: unknown) {
      Alert.alert(t("common.error", "Error"), apiErrorMessage(err, "Failed to share"));
    }
  };

  const sorted = useMemo(
    () => [...todos].sort((a, b) => dueDateTime(a) - dueDateTime(b)),
    [todos],
  );
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const paged = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => {
    setPage((p) => Math.min(p, totalPages));
  }, [totalPages]);

  const renderItem = ({ item }: { item: TodoItem }) => (
    <View style={styles.todoRow}>
      <TouchableOpacity
        style={styles.checkbox}
        onPress={() => toggleTodo(item)}
      >
        <Text style={styles.checkboxText}>{item.done ? "☑" : "☐"}</Text>
      </TouchableOpacity>
      <View style={styles.todoInfo}>
        <Text style={[styles.todoText, item.done && styles.todoDone]}>
          {item.text}
        </Text>
        {item.dueDate && (
          <Text style={styles.todoDue}>{item.dueDate.slice(0, 10)}</Text>
        )}
      </View>
      <View style={styles.todoActions}>
        {item.ownerId === user?.id && (
          <TouchableOpacity onPress={() => setShareTarget(item)}>
            <Text style={styles.actionIcon}>👥</Text>
          </TouchableOpacity>
        )}
        {item.ownerId === user?.id && (
          <TouchableOpacity
            onPress={() => deleteTodo(item)}
            accessibilityRole="button"
            accessibilityLabel={t("common.delete", "Delete")}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Text style={styles.actionIcon}>🗑</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: spacing.lg + insets.top }]}>
        <Text style={styles.title}>{t("todo.title", "To-Do")}</Text>
      </View>

      <TouchableOpacity
        style={styles.addBtnRow}
        onPress={() => setShowForm((s) => !s)}
      >
        <Text style={styles.addBtnText}>＋ {t("todo.add", "Add Task")}</Text>
      </TouchableOpacity>

      {showForm && (
        <View style={styles.form}>
          <TextInput
            style={styles.input}
            placeholder={t("todo.placeholder", "What needs to be done?")}
            placeholderTextColor={colors.textMuted}
            value={newText}
            onChangeText={setNewText}
            autoFocus
          />
          <TextInput
            style={styles.input}
            placeholder={t("todo.dueDatePlaceholder", "Due date (YYYY-MM-DD)")}
            placeholderTextColor={colors.textMuted}
            value={newDueDate}
            onChangeText={setNewDueDate}
          />
          <View style={styles.formActions}>
            <Button
              title={t("common.cancel", "Cancel")}
              variant="secondary"
              size="sm"
              onPress={() => setShowForm(false)}
            />
            <Button title={t("todo.add", "Add")} size="sm" onPress={addTodo} />
          </View>
        </View>
      )}

      {loading ? (
        <Text style={styles.statusText}>{t("common.loading", "Loading…")}</Text>
      ) : error ? (
        <Text style={[styles.statusText, { color: colors.danger }]}>
          {error}
        </Text>
      ) : (
        <FlatList
          data={paged}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
          }
          ListEmptyComponent={
            <Text style={styles.statusText}>{t("todo.empty", "No tasks")}</Text>
          }
          ListFooterComponent={
            <Pagination
              page={page}
              totalPages={totalPages}
              onPageChange={setPage}
            />
          }
        />
      )}

      <ShareUserModal
        visible={!!shareTarget}
        title={t("todo.shareTitle", "Share task")}
        currentUserId={user?.id}
        alreadySharedUserIds={shareTarget?.sharedWithUserIds ?? []}
        onClose={() => setShareTarget(null)}
        onConfirm={handleShare}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontSize: fontSize.xl,
    fontWeight: "700",
    color: colors.text,
  },
  addBtnRow: {
    alignSelf: "center",
    marginVertical: spacing.md,
    backgroundColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xxl,
    ...shadows.sm,
  },
  addBtnText: {
    color: "#fff",
    fontSize: fontSize.md,
    fontWeight: "700",
  },
  form: {
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.md,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  formActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.sm,
  },
  statusText: {
    textAlign: "center",
    color: colors.textMuted,
    paddingVertical: spacing.xxl,
    fontSize: fontSize.md,
  },
  todoRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  checkbox: {
    marginRight: spacing.md,
  },
  checkboxText: {
    fontSize: 22,
  },
  todoInfo: {
    flex: 1,
  },
  todoText: {
    fontSize: fontSize.md,
    color: colors.text,
  },
  todoDone: {
    textDecorationLine: "line-through",
    color: colors.textMuted,
  },
  todoDue: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    marginTop: 2,
  },
  todoActions: {
    flexDirection: "row",
    gap: spacing.md,
  },
  actionIcon: {
    fontSize: 18,
  },
});
