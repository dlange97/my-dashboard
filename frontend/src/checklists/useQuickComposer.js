import { useCallback, useRef, useState } from "react";
import { useToast } from "../components/ui";
import { useTranslation } from "../context/TranslationContext";
import { useChecklists } from "./ChecklistsContext";
import { createDraft, draftEditor, hasContent, toTemplateInput } from "./draft";
import { LIMITS, buildState, ops } from "./model";
import { useSend } from "./useSend";
import { useStartRun } from "./useStartRun";

/** State of the quick composer. The draft survives leaving the screen, but only in memory (provider). */
export function useQuickComposer(me) {
  const { readDraft, writeDraft } = useChecklists();
  const { t } = useTranslation();
  const toast = useToast();
  const send = useSend();
  const startRun = useStartRun();
  const [draft, setDraftState] = useState(() => readDraft());
  const [error, setError] = useState(null);
  // handlers read the ref: a blur that adds a line and the click on "Save" happen in the same tick
  const draftRef = useRef(draft);
  const triggerRef = useRef(null);

  const setDraft = useCallback(
    (next) => {
      draftRef.current = next;
      writeDraft(next);
      setDraftState(next);
    },
    [writeDraft],
  );

  const close = () => {
    setDraft(null);
    setError(null);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const offerRestore = (kept) =>
    toast.info(t("checklists.quick.discarded", "Draft discarded"), {
      action: { label: t("common.undo", "Undo"), onClick: () => setDraft(kept) },
    });

  const begin = useCallback(
    (preset) => {
      const current = draftRef.current;
      if (preset && hasContent(current)) offerRestore(current);
      if (preset || !current) setDraft(createDraft(preset));
      setError(null);
    },
    // offerRestore only uses stable functions
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setDraft],
  );

  const cancel = () => {
    const current = draftRef.current;
    close();
    if (hasContent(current)) offerRestore(current);
  };

  const validate = (input) => {
    if (!input.title) return { field: "title", message: t("checklists.create.error.name", "Enter a name.") };
    if (input.title.length > LIMITS.title) return { field: "title", message: t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max: LIMITS.title, count: input.title.length }) };
    if (!input.items.length) return { field: "items", message: t("checklists.create.error.items", "Add at least one item.") };
    return null;
  };

  const save = async (andRun) => {
    if (!draftRef.current) return;
    const input = toTemplateInput(draftRef.current);
    const invalid = validate(input);
    setError(invalid);
    if (invalid) return;
    const created = ops.createTemplate(input);
    if ((await send(created.input)) === false) return;
    close();
    if (!andRun) {
      toast.success(t("checklists.quick.saved", "Saved \"{name}\".", { name: input.title }));
      return;
    }
    // the snapshot of the run comes from the operation itself: the view may not have caught up yet
    const local = buildState([], [created.input], me);
    await startRun(local, local.template.get(created.id));
  };

  return {
    open: Boolean(draft),
    draft,
    error,
    triggerRef,
    begin,
    cancel,
    save,
    setTitle: (title) => setDraft({ ...draftRef.current, title }),
    model: draft
      ? draftEditor(
          () => draftRef.current,
          (next) => draftRef.current && setDraft(next),
          (item, restore) => toast.success(t("checklists.item.deleted", "Deleted \"{name}\".", { name: item.text }), { action: { label: t("common.undo", "Undo"), onClick: () => draftRef.current && restore() } }),
        )
      : null,
  };
}
