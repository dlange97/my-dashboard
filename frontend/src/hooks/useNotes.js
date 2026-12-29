import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../api/api";
import { saveErrorMessage } from "../utils/violations";
import { asList } from "../api/lists";
import { useNotesQuery } from "../api/queries";
import { queryKeys } from "../api/queryClient";
import { useSessionWrite } from "../live/useSessionWrite";
import { deleteWithUndo, TRASH_RESOURCES } from "../api/trash";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { useToast } from "../components/ui";
import { DEFAULT_NOTE_COLOR } from "../components/notes/noteColors";

function byUpdated(a, b) {
  return Date.parse(b.updatedAt ?? b.createdAt ?? 0) - Date.parse(a.updatedAt ?? a.createdAt ?? 0) || 0;
}

/** Notes of the current instance + create / save / delete (with Undo) / share. */
export function useNotes() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const sessionWrite = useSessionWrite();
  const query = useNotesQuery();
  const instanceId = user?.instanceId;
  const key = useMemo(() => queryKeys.notes(instanceId), [instanceId]);
  const notes = useMemo(() => asList(query.data).slice().sort(byUpdated), [query.data]);

  const write = useCallback(
    // SR-L36: an answer that arrives after logout / instance switch writes nothing.
    (updater) => sessionWrite(key, (prev) => updater(asList(prev))),
    [sessionWrite, key],
  );

  const create = useCallback(async () => {
    try {
      const created = await api.createNote({ title: t("notes.untitled", "Untitled"), content: "", color: DEFAULT_NOTE_COLOR });
      write((list) => [created, ...list]);
      return created;
    } catch (error) {
      toast.error(saveErrorMessage(error, t("notes.createError", "Couldn't create the note.")));
      throw error;
    }
  }, [write, toast, t]);

  /** Autosave target: throws on failure (the editor shows "Not saved – Try again"). */
  const save = useCallback(
    async (note, payload) => {
      const updated = await api.updateNote(note.id, payload);
      write((list) => list.map((item) => (item.id === note.id ? { ...item, ...updated } : item)));
      return updated;
    },
    [write],
  );

  /**
   * Called after the ConfirmDialog. K6: the note goes to the trash at once
   * and "Undo" restores it.
   */
  const remove = useCallback(
    async (note) => {
      const putBack = () => write((list) => (list.some((item) => item.id === note.id) ? list : [note, ...list]));
      write((list) => list.filter((item) => item.id !== note.id));
      let controller;
      try {
        controller = await deleteWithUndo({ resource: TRASH_RESOURCES.notes, id: note.id, remove: () => api.deleteNote(note.id) });
      } catch {
        putBack();
        toast.error(t("notes.deleteError", "Couldn't delete the note."));
        return;
      }
      toast.show({
        message: t("notes.toast.trashed", "Moved “{name}” to the trash for 30 days.", { name: note.title }),
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => {
            putBack();
            controller.undo().catch(() => {
              write((list) => list.filter((item) => item.id !== note.id));
              toast.error(t("notes.restoreError", "Couldn't restore the note."));
            });
          },
        },
        onClose: (reason) =>
          controller.settle(reason).catch(() => {
            putBack();
            toast.error(t("notes.deleteError", "Couldn't delete the note."));
          }),
      });
    },
    [write, toast, t],
  );

  const share = useCallback(
    async (note, userId) => {
      const updated = await api.shareNote(note.id, userId);
      write((list) => list.map((item) => (item.id === note.id ? { ...item, ...updated } : item)));
    },
    [write],
  );

  return { query, notes, create, save, remove, share };
}

/** K6 trash view: `GET /dashboard/notes?trash=1` (envelope, full note contents) + restore. */
export function useNotesTrash({ enabled = true } = {}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const supported = true;
  const query = useQuery({
    queryKey: queryKeys.notesTrash(user?.instanceId),
    queryFn: () => api.getTrash(TRASH_RESOURCES.notes).then(asList),
    enabled: supported && enabled && Boolean(user?.instanceId),
  });
  const restore = useCallback(
    async (note) => {
      await api.restoreItem(TRASH_RESOURCES.notes, note.id);
      queryClient.invalidateQueries({ queryKey: ["notes-trash"] });
      queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
    [queryClient],
  );
  return { supported, query, items: asList(query.data), restore };
}
