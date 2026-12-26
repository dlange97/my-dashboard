import React, { useRef, useState } from "react";
import { LIMITS } from "../../checklists/model";
import { useTranslation } from "../../context/TranslationContext";
import { Button, Dialog, Field, Input } from "../ui";

/** UX 1.5: finishing with missing required items asks; "Back to the list" is the safe default. */
export function MissingDialog({ open, missing, onBack, onFinish, onGoTo }) {
  const { t, tn } = useTranslation();
  const backRef = useRef(null);
  const shown = missing.slice(0, 5);
  const goTo = (item) => {
    onBack();
    onGoTo(item);
  };
  return (
    <Dialog
      open={open}
      onClose={onBack}
      size="sm"
      initialFocusRef={backRef}
      title={tn("checklists.run.finish.missing.title", missing.length, { one: "{n} required item is not done", other: "{n} required items are not done" })}
      footer={
        <>
          <Button ref={backRef} variant="secondary" onClick={onBack}>
            {t("checklists.run.finish.back", "Back to the list")}
          </Button>
          <Button onClick={onFinish}>{t("checklists.run.finish.anyway", "Finish anyway")}</Button>
        </>
      }
    >
      <ul>
        {shown.map((item) => (
          <li key={item.id}>
            {item.text}{" "}
            <Button variant="ghost" size="sm" onClick={() => goTo(item)} aria-label={`${t("checklists.run.finish.missing.goTo", "Go to item")}: ${item.text}`}>
              {t("checklists.run.finish.missing.goTo", "Go to item")}
            </Button>
          </li>
        ))}
      </ul>
      {missing.length > shown.length && <p>{t("checklists.run.finish.missing.more", "and {n} more", { n: missing.length - shown.length })}</p>}
    </Dialog>
  );
}

/** Mounted only while open: the field starts from the current name. */
export function RenameDialog({ title, onCancel, onSave }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(title);
  return (
    <Dialog
      open
      onClose={onCancel}
      size="sm"
      title={t("checklists.run.rename", "Rename")}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" form="rename-run-form">
            {t("common.save", "Save")}
          </Button>
        </>
      }
    >
      <form
        id="rename-run-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onSave(value.trim());
        }}
      >
        <Field label={t("checklists.create.name", "Name")} required>
          <Input value={value} maxLength={LIMITS.title} onChange={(e) => setValue(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
