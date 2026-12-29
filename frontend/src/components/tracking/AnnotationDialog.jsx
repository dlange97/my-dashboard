import React, { useState } from "react";
import api from "../../api/api";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, Dialog, Field, Select, Textarea, useToast } from "../ui";
import { ERROR_CODES, NOTE_MAX, statusText } from "../../utils/tracking";
import { STATUSES } from "../../utils/trackingResults";

/**
 * Status and shared note. After a conflict the typed text stays, the note of the other person is shown and the next
 * save uses the version it was read with. `onReload()` resolves to the current state of the result.
 */
export default function AnnotationDialog({ item, property, instanceId, onReload, onClose }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [base, setBase] = useState(item);
  const [status, setStatus] = useState(item.status ?? "");
  const [note, setNote] = useState(item.note ?? "");
  const [failure, setFailure] = useState(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const changes = {};
    if ((status || null) !== base.status) changes.status = status || null;
    if ((note.trim() || null) !== base.note) changes.note = note.trim() || null;
    if (Object.keys(changes).length === 0) return onClose();
    setBusy(true);
    setFailure(null);
    try {
      await api.annotateTrackingResult(item.id, { version: base.annotationVersion, ...changes }, instanceId);
      await onReload();
      toast.success(t("tracking.annotate.saved", "Saved. The result is among the saved ones."));
      return onClose();
    } catch (error) {
      setConflict(error?.code === "version_conflict");
      if (error?.code === "version_conflict") {
        const current = await onReload();
        if (current) {
          // What the person did not touch takes the other person's value, or the next save would undo it.
          if (status === (base.status ?? "")) setStatus(current.status ?? "");
          if (note === (base.note ?? "")) setNote(current.note ?? "");
          setBase(current);
        }
        setFailure(t("tracking.note.conflict", "Someone changed the note in the meantime. Your text is still in the field."));
      } else {
        setFailure(ERROR_CODES[error?.code] ? t(...ERROR_CODES[error.code]) : t("tracking.error.generic", "That did not work. Try again."));
      }
      setBusy(false);
      return undefined;
    }
  };

  return (
    <Dialog
      open
      busy={busy}
      onClose={onClose}
      title={t("tracking.annotate", "Status and note")}
      description={item.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>{t("common.cancel", "Cancel")}</Button>
          <Button type="submit" form="tracking-annotation" loading={busy}>{t("common.save", "Save")}</Button>
        </>
      }
    >
      <form id="tracking-annotation" className="tracking-form" onSubmit={submit} noValidate>
        {failure && (
          <Alert variant="error" live="assertive">
            <p>{failure}</p>
            {conflict && (
              <p className="tracking-note">
                {t("tracking.note.current", "Now saved: {status}, note: {note}", { status: t(...statusText(base.status ?? "none", property)), note: base.note ?? "–" })}
              </p>
            )}
          </Alert>
        )}
        <Field label={t("tracking.status", "Status")}>
          <Select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">{t(...statusText("none", property))}</option>
            {STATUSES.map((value) => <option key={value} value={value}>{t(...statusText(value, property))}</option>)}
          </Select>
        </Field>
        <Field
          label={t("tracking.note", "Note (visible to the household)")}
          hint={`${t("tracking.note.privacy", "The household sees it. Do not write down other people's data without need.")} ${t("tracking.note.hint", "Up to 1000 characters. Saving moves the result to Saved.")}`}
        >
          <Textarea rows={4} maxLength={NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
