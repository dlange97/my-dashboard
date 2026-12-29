import { useCallback, useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../api/api";
import { saveErrorMessage } from "../utils/violations";
import { asList } from "../api/lists";
import { useTodosQuery } from "../api/queries";
import { queryKeys } from "../api/queryClient";
import { useSessionWrite } from "../live/useSessionWrite";
import { deleteWithUndo, TRASH_RESOURCES } from "../api/trash";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { useToast } from "../components/ui";

/**
 * Tasks of the current instance (cache key shared with the dashboard tile)
 * and the actions of UX 4.1: toggle and delete happen at once and offer
 * "Undo" in a toast; failures roll back and show an error toast.
 */
export function useTodos() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const sessionWrite = useSessionWrite();
  const instanceId = user?.instanceId;
  const key = useMemo(() => queryKeys.todos(instanceId), [instanceId]);
  const query = useTodosQuery();

  const write = useCallback(
    // SR-L36: an answer that arrives after logout / instance switch writes nothing.
    (updater) => sessionWrite(key, (prev) => updater(asList(prev))),
    [sessionWrite, key],
  );
  const replace = useCallback(
    (item) => write((list) => list.map((todo) => (todo.id === item.id ? item : todo))),
    [write],
  );
  // After server-shaped changes (create, edit) the list is refetched so
  // derived fields (author, share info) come from the backend.
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["todos"] });

  const addMutation = useMutation({
    mutationFn: ({ text, dueDate }) => api.createTodo({ text, dueDate: dueDate || null }),
    onSuccess: (created) => {
      write((list) => [...list, created]);
      invalidate();
    },
    onError: (error) => toast.error(saveErrorMessage(error, t("todo.addError", "Couldn't add the task."))),
  });

  const updateMutation = useMutation({
    mutationFn: ({ todo, payload }) => api.updateTodo(todo.id, payload),
    onSuccess: (updated) => {
      replace(updated);
      invalidate();
      toast.success(t("todo.toast.saved", "Task saved."));
    },
    onError: (error) => toast.error(saveErrorMessage(error, t("todo.saveError", "Couldn't save the task."))),
  });

  const add = addMutation.mutateAsync;
  const update = useCallback(
    (todo, payload) => updateMutation.mutateAsync({ todo, payload }),
    [updateMutation],
  );

  const toggle = useCallback(
    async (todo) => {
      replace({ ...todo, done: !todo.done });
      try {
        replace(await api.toggleTodo(todo.id));
      } catch {
        replace(todo);
        toast.error(t("todo.toggleError", "Couldn't update the task."));
        return;
      }
      toast.show({
        message: todo.done
          ? t("todo.toast.undone", "Moved back to open tasks.")
          : t("todo.toast.done", "Marked as done."),
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => {
            replace(todo);
            api
              .toggleTodo(todo.id)
              .then(replace)
              .catch(() => toast.error(t("todo.toggleError", "Couldn't update the task.")));
          },
        },
      });
    },
    [replace, toast, t],
  );

  /** Attach / detach: `request` answers with the todo. Resolves to false (with a toast) when it was refused. */
  const saveLink = useCallback(
    async (request) => {
      try {
        replace(await request());
        return true;
      } catch (error) {
        toast.error(saveErrorMessage(error, t("todo.links.error", "Couldn't change what is attached.")));
        return false;
      }
    },
    [replace, toast, t],
  );

  const remove = useCallback(
    async (todo) => {
      const snapshot = asList(queryClient.getQueryData(key));
      const index = snapshot.findIndex((item) => item.id === todo.id);
      const putBack = () =>
        write((list) => {
          if (list.some((item) => item.id === todo.id)) return list;
          const next = [...list];
          next.splice(Math.max(0, index), 0, todo);
          return next;
        });

      write((list) => list.filter((item) => item.id !== todo.id));
      let controller;
      try {
        controller = await deleteWithUndo({
          resource: TRASH_RESOURCES.todos,
          id: todo.id,
          remove: () => api.deleteTodo(todo.id),
        });
      } catch {
        putBack();
        toast.error(t("todo.deleteError", "Couldn't delete the task."));
        return;
      }

      toast.show({
        message: t("todo.toast.deleted", "Deleted “{name}”.", { name: todo.text }),
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => {
            putBack();
            controller.undo().catch(() => {
              write((list) => list.filter((item) => item.id !== todo.id));
              toast.error(t("todo.restoreError", "Couldn't restore the task."));
            });
          },
        },
        onClose: (reason) =>
          controller.settle(reason).catch(() => {
            putBack();
            toast.error(t("todo.deleteError", "Couldn't delete the task."));
          }),
      });
    },
    [queryClient, key, write, toast, t],
  );

  return { query, todos: asList(query.data), add, update, toggle, remove, saveLink };
}
