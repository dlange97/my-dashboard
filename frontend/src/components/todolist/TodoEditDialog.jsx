import React, { useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { useLiveDraft } from "../../live/useLiveDraft";
import { Button, Dialog, Field, Input, RemoteChangeNotice } from "../ui";

const toDraft = (todo) => ({ text: todo?.text ?? "", dueDate: String(todo?.dueDate ?? "").slice(0, 10) });

/**
 * `todo` is the live item from the cache (TodoList resolves it by id), so a
 * change made elsewhere shows up in place while the form is untouched, and as
 * a notice once the user has edited it. `removed`: deleted elsewhere.
 */
export default function TodoEditDialog({ todo, removed = false, onSave, onClose }) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const live = useLiveDraft(todo, toDraft, { paused: saving });
  const { text, dueDate } = live.draft;
  const set = (field) => (event) => live.setDraft((draft) => ({ ...draft, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (removed) return;
    if (!text.trim()) {
      setError(t("todo.input.required", "Enter the task."));
      return;
    }
    setSaving(true);
    try {
      await onSave({ text: text.trim(), dueDate: dueDate || null });
      onClose();
    } catch {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      busy={saving}
      title={t("todo.edit.title", "Edit task")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" form="todo-edit-form" loading={saving} disabled={removed}>
            {t("common.save", "Save")}
          </Button>
        </>
      }
    >
      <form id="todo-edit-form" className="todo-edit" onSubmit={submit} noValidate>
        <RemoteChangeNotice stale={live.stale} removed={removed} onReload={live.reload} resourceType="todo" resourceId={todo?.id} />
        <Field label={t("todo.input.label", "What needs doing?")} error={error}>
          <Input value={text} onChange={set("text")} data-autofocus />
        </Field>
        <Field label={t("todo.due.label", "Due date")} optional>
          <Input type="date" value={dueDate} onChange={set("dueDate")} />
        </Field>
      </form>
    </Dialog>
  );
}
