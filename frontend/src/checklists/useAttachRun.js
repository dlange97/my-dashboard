import { useCallback } from "react";
import api from "../api/api";
import { useToast } from "../components/ui";
import { useTranslation } from "../context/TranslationContext";
import { useChecklists } from "./ChecklistsContext";
import { buildState, ops } from "./model";
import { useSend } from "./useSend";

/**
 * Starts a run for a task and attaches it. Checklists are recorded locally first, tasks are online only: the run is
 * attached once the server has it.
 */
export function useAttachRun(todo, onLink) {
  const { syncNow, isQueued } = useChecklists();
  const send = useSend();
  const { t, locale } = useTranslation();
  const toast = useToast();

  const attach = useCallback((runId) => onLink(() => api.attachTodoChecklistRun(todo.id, runId)), [onLink, todo.id]);

  const startAndAttach = useCallback(
    async (state, template) => {
      const { id, input } = ops.startRun(state, template, `${template.title} · ${new Date().toLocaleDateString(locale)}`);
      const op = await send(input);
      if (op === false || op === null) return false;
      try {
        await syncNow();
        if (isQueued(op)) await syncNow(); // a sync that was already running did not carry it
      } catch {
        // stays queued: reported below
      }
      if (isQueued(op)) {
        toast.warning(t("todo.links.waiting", "Saved on this device. Attach it once you're back online."));
        return false;
      }
      return attach(id);
    },
    [send, syncNow, isQueued, attach, t, locale, toast],
  );

  /** A new list with these lines, started at once. */
  const createAndAttach = useCallback(
    async (title, lines, me) => {
      const created = ops.createTemplate({ title, lines });
      if ((await send(created.input)) === false) return false;
      // the snapshot of the run comes from the operation itself: the view may not have caught up yet
      const local = buildState([], [created.input], me);
      return startAndAttach(local, local.template.get(created.id));
    },
    [send, startAndAttach],
  );

  return { attach, startAndAttach, createAndAttach };
}
