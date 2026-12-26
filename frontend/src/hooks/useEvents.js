import { useCallback, useMemo } from "react";
import api from "../api/api";
import { saveErrorMessage } from "../utils/violations";
import { asList } from "../api/lists";
import { useEventsQuery } from "../api/queries";
import { queryKeys } from "../api/queryClient";
import { useSessionWrite } from "../live/useSessionWrite";
import { deleteWithUndo, TRASH_RESOURCES } from "../api/trash";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { useToast } from "../components/ui";

/**
 * Events of the current instance (one cache entry for the list, calendar,
 * map and dashboard tiles) + save / delete (confirmed by the caller, then
 * Undo restores from the K6 trash) / share.
 */
export function useEvents() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const sessionWrite = useSessionWrite();
  const query = useEventsQuery();
  const instanceId = user?.instanceId;
  const key = useMemo(() => queryKeys.events(instanceId), [instanceId]);
  const events = useMemo(
    () => asList(query.data).slice().sort((a, b) => new Date(a.startAt) - new Date(b.startAt)),
    [query.data],
  );

  const write = useCallback(
    // SR-L36: an answer that arrives after logout / instance switch writes nothing.
    (updater) => sessionWrite(key, (prev) => updater(asList(prev))),
    [sessionWrite, key],
  );

  /** Throws on failure so the form stays open. */
  const save = useCallback(
    async (existing, payload) => {
      try {
        const saved = existing?.id ? await api.updateEvent(existing.id, payload) : await api.createEvent(payload);
        write((list) => (existing?.id ? list.map((e) => (e.id === saved.id ? saved : e)) : [...list, saved]));
        toast.success(t("events.saved", "Event saved."));
        return saved;
      } catch (error) {
        toast.error(saveErrorMessage(error, t("events.saveError", "Couldn't save the event.")));
        throw error;
      }
    },
    [write, toast, t],
  );

  const remove = useCallback(
    async (event) => {
      const putBack = () => write((list) => (list.some((e) => e.id === event.id) ? list : [...list, event]));
      write((list) => list.filter((e) => e.id !== event.id));
      let controller;
      try {
        controller = await deleteWithUndo({ resource: TRASH_RESOURCES.events, id: event.id, remove: () => api.deleteEvent(event.id) });
      } catch {
        putBack();
        toast.error(t("events.deleteError", "Couldn't delete the event."));
        return;
      }
      toast.show({
        message: t("events.toast.deleted", "Deleted “{name}”.", { name: event.title }),
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => {
            putBack();
            controller.undo().catch(() => {
              write((list) => list.filter((e) => e.id !== event.id));
              toast.error(t("events.restoreError", "Couldn't restore the event."));
            });
          },
        },
        onClose: (reason) =>
          controller.settle(reason).catch(() => {
            putBack();
            toast.error(t("events.deleteError", "Couldn't delete the event."));
          }),
      });
    },
    [write, toast, t],
  );

  const share = useCallback(
    async (event, userId) => {
      const updated = await api.shareEvent(event.id, userId);
      write((list) => list.map((e) => (e.id === updated.id ? updated : e)));
      return updated;
    },
    [write],
  );

  const setEvents = useCallback(
    (next) => write((list) => (typeof next === "function" ? next(list) : asList(next))),
    [write],
  );

  return { query, events, save, remove, share, setEvents };
}
