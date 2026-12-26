import React, { useEffect, useRef, useState } from "react";
import { LIMITS } from "../../checklists/model";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button } from "../ui";
import ChecklistEditor from "./editor/ChecklistEditor";
import { focusOnMount } from "./editor/focusOnMount";

const typingTarget = (el) => Boolean(el?.closest?.("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu']"));

/** "New list..." that opens in place. State lives in useQuickComposer. */
export default function QuickComposer({ composer }) {
  const { t } = useTranslation();
  const { open, draft, error, model, begin, setTitle, cancel, save, triggerRef } = composer;
  const [busy, setBusy] = useState(false);
  const rootRef = useRef(null);

  // "N" opens; Escape cancels unless a row or a menu used it first (they stop or prevent it)
  useEffect(() => {
    const onKey = (event) => {
      if (event.defaultPrevented) return;
      if (open) {
        if (event.key === "Escape" && rootRef.current?.contains(event.target)) cancel();
        return;
      }
      if (event.key.toLowerCase() !== "n" || event.ctrlKey || event.metaKey || event.altKey || typingTarget(event.target)) return;
      event.preventDefault();
      begin();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  if (!open) {
    return (
      <button ref={triggerRef} type="button" className="checklists-quick" onClick={() => begin()} aria-keyshortcuts="n">
        <span aria-hidden="true">+</span>
        <span className="checklists-quick__label">{t("checklists.quick.placeholder", "New list...")}</span>
        <kbd className="checklists-quick__key" aria-hidden="true">
          N
        </kbd>
      </button>
    );
  }

  const submit = async (andRun) => {
    if (busy) return;
    setBusy(true);
    try {
      await save(andRun);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      ref={rootRef}
      className="checklists-composer"
      aria-label={t("checklists.create.title", "New checklist")}
    >
      <input
        className="checklists-composer__title"
        aria-label={t("checklists.quick.name", "List name")}
        placeholder={t("checklists.quick.name", "List name")}
        aria-invalid={error?.field === "title" || undefined}
        ref={focusOnMount}
        maxLength={LIMITS.title}
        value={draft.title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          rootRef.current?.querySelector("[data-add-row]")?.focus();
        }}
      />
      {error && (
        <Alert variant="danger" live="assertive">
          {error.message}
        </Alert>
      )}
      <ChecklistEditor model={model} />
      <p className="checklists-meta">{t("checklists.quick.hint", "Enter: next item. \"# Kitchen\" starts a section. You can paste a whole list.")}</p>
      <div className="checklists-composer__actions">
        <Button variant="ghost" onClick={cancel}>
          {t("common.cancel", "Cancel")}
        </Button>
        <Button variant="secondary" onClick={() => submit(false)}>
          {t("checklists.quick.save", "Save")}
        </Button>
        <Button onClick={() => submit(true)}>{t("checklists.quick.saveAndRun", "Save and start")}</Button>
      </div>
    </section>
  );
}
