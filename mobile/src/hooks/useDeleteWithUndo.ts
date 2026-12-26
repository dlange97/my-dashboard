import { useCallback } from 'react';
import api from '../api/api';
import { apiErrorMessage } from '../api/errors';
import { useSnackbar } from '../components/ui/Snackbar';
import { useTranslation } from '../context/TranslationContext';
import type { TrashResource } from '../types';

/** Replaces `{name}`-style placeholders (the mobile `t()` has no interpolation). */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => vars[key] ?? match);
}

export interface DeleteWithUndoOptions<T> {
  resource: TrashResource;
  id: string | number;
  /** Performs the DELETE (K6: moves the item to the trash, 204). */
  remove: () => Promise<unknown>;
  /** Called after a successful DELETE, e.g. to drop the item from the list. */
  onRemoved: () => void;
  /** Called with the item returned by POST …/restore (200). */
  onRestored: (item: T) => void;
  /** Snackbar text, already translated. */
  message: string;
  /** Shown when the restore fails (e.g. 404: the trash was purged). */
  restoreErrorMessage: string;
}

/**
 * K6 delete flow shared by notes, todos, shopping lists and events: DELETE,
 * then a snackbar with "Undo" that calls POST …/{id}/restore. Errors from the
 * DELETE propagate to the caller.
 */
export function useDeleteWithUndo() {
  const snackbar = useSnackbar();
  const { t } = useTranslation();

  return useCallback(
    async <T>(options: DeleteWithUndoOptions<T>): Promise<void> => {
      await options.remove();
      options.onRemoved();
      snackbar.show({
        message: options.message,
        action: {
          label: t('common.undo', 'Undo'),
          onPress: () => {
            api
              .restoreItem<T>(options.resource, options.id)
              .then((restored) => options.onRestored(restored))
              .catch((err: unknown) => {
                snackbar.show({
                  variant: 'error',
                  // 404: no longer in the trash (purged or restored elsewhere).
                  message:
                    (err as { status?: number })?.status === 404
                      ? options.restoreErrorMessage
                      : apiErrorMessage(err, options.restoreErrorMessage),
                });
              });
          },
        },
      });
    },
    [snackbar, t],
  );
}
