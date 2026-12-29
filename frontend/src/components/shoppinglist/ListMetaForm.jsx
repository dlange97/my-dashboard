import React, { useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { useLiveDraft } from "../../live/useLiveDraft";
import { Button, Field, Input, RemoteChangeNotice } from "../ui";

const toDraft = (list) => ({ name: list?.name ?? "", dueDate: String(list?.dueDate ?? "").slice(0, 10) });

/**
 * Name + due date form used by "New list" and the inline header edit.
 * `initial` (edit) is the live list: a change made elsewhere replaces an
 * untouched form in place and only shows a notice once the user edited it.
 */
export default function ListMetaForm({ initial, submitLabel, onSubmit, onCancel, id }) {
  const { t } = useTranslation();
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const live = useLiveDraft(initial, toDraft, { paused: saving });
  const { name, dueDate } = live.draft;
  const set = (field) => (event) => live.setDraft((draft) => ({ ...draft, [field]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (!name.trim()) {
      setError(t("shopping.name.required", "Enter the list name."));
      return;
    }
    setSaving(true);
    try {
      await onSubmit({ name: name.trim(), dueDate: dueDate || null });
    } catch {
      setSaving(false);
    }
  };

  return (
    <form id={id} className="list-meta-form" onSubmit={submit} noValidate>
      <RemoteChangeNotice stale={live.stale} onReload={live.reload} resourceType="shopping-list" resourceId={initial?.id} />
      <Field label={t("shopping.name.label", "List name")} error={error}>
        <Input value={name} onChange={set("name")} data-autofocus autoComplete="off" />
      </Field>
      <Field label={t("shopping.due.label", "Due date")} optional>
        <Input type="date" value={dueDate} onChange={set("dueDate")} />
      </Field>
      {onCancel && (
        <div className="list-meta-form__actions">
          <Button variant="ghost" onClick={onCancel} disabled={saving}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" loading={saving}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}
