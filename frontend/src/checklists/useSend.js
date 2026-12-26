import { useCallback } from "react";
import { useToast } from "../components/ui";
import { useTranslation } from "../context/TranslationContext";
import { useChecklists } from "./ChecklistsContext";

/**
 * enqueue + the error toast. Resolves to the queued op, to null when the change cancelled queued work, or to
 * false when nothing was recorded (the caller keeps the user's text).
 */
export function useSend() {
  const { enqueue, isQueueLimit } = useChecklists();
  const { t } = useTranslation();
  const toast = useToast();
  return useCallback(
    async (input, options) => {
      try {
        return await enqueue(input, options);
      } catch (error) {
        toast.error(isQueueLimit(error) ? t("sync.queueLimit", "You've reached 5,000 unsaved changes on this device. Connect to save them. Browsing still works.") : t("checklists.errors.generic", "This change wasn't saved."));
        return false;
      }
    },
    [enqueue, isQueueLimit, t, toast],
  );
}
