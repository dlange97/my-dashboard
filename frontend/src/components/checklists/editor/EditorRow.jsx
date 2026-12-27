import React, { useState } from "react";
import { useTranslation } from "../../../context/TranslationContext";
import { LIMITS } from "../../../checklists/model";
import { Alert, Button, IconButton, Menu, Textarea } from "../../ui";
import { useCalmPending } from "../../../checklists/useCalm";
import EditorLine, { lineStep } from "./EditorLine";
import { focusOnMount } from "./focusOnMount";

/** `base`: what the edit started from. The server value keeps showing while the user has not typed. */
export function useLineDraft(current, save) {
  const [draft, setDraft] = useState(null);
  const value = draft ? draft.value : current;
  return {
    value,
    dirty: Boolean(draft),
    change: (next) => setDraft((d) => ({ value: next, base: d ? d.base : current })),
    revert: () => setDraft(null),
    /** Keeps the typed text when saving fails. */
    async commit() {
      if (!draft) return;
      const next = draft.value.trim();
      if (!next || next === draft.base) {
        setDraft(null);
        return;
      }
      if (await save(next, draft.base)) setDraft(null);
    },
  };
}

/** An existing item: text in place, everything else in the "..." menu. */
export default function EditorRow({ item, model, groupKey, groups, onEnter, onRemove, onStep, onMove, onPaste, attention, describe, onDismiss }) {
  const { t } = useTranslation();
  const [noteOpen, setNoteOpen] = useState(false);
  const text = useLineDraft(item.text, (next, base) => (next.length > LIMITS.itemText ? false : model.updateItem(item.id, "text", next, base)));
  const note = useLineDraft(item.note ?? "", () => true);
  const tooLong = text.value.trim().length > LIMITS.itemText;
  const pending = useCalmPending(model.pending(item.id));
  const index = groups.find((g) => g.key === groupKey)?.items.findIndex((i) => i.id === item.id) ?? 0;
  const size = groups.find((g) => g.key === groupKey)?.items.length ?? 0;

  const saveNote = async () => {
    if (!note.dirty) return setNoteOpen(false);
    const next = note.value.trim().slice(0, LIMITS.itemNote);
    if (next !== (item.note ?? "") && !(await model.updateItem(item.id, "note", next || null, item.note ?? null))) return undefined;
    note.revert();
    return setNoteOpen(false);
  };

  const onKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return;
    if (event.altKey && event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      text.commit();
      onMove(item.id, event.key === "ArrowUp" ? -1 : 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) return;
      text.commit();
      onEnter(item.id);
    } else if (event.key === "Escape" && text.dirty) {
      event.preventDefault();
      event.stopPropagation();
      text.revert();
    } else if (event.key === "Backspace" && text.value === "") {
      event.preventDefault();
      text.revert();
      onRemove(item.id);
    } else {
      const delta = lineStep(event);
      if (delta) {
        event.preventDefault();
        onStep(event.currentTarget, delta);
      }
    }
  };

  const name = item.text;
  const menu = [
    { id: "up", label: t("checklists.item.moveUp", "Move up"), disabled: index <= 0, onSelect: () => onMove(item.id, -1) },
    { id: "down", label: t("checklists.item.moveDown", "Move down"), disabled: index >= size - 1, onSelect: () => onMove(item.id, 1) },
    ...groups
      .filter((g) => g.key !== groupKey)
      .map((g) => ({
        id: `to-${g.key}`,
        label: t("checklists.item.moveTo", "Move to: {section}", { section: g.title ?? t("checklists.section.untitled", "No section") }),
        onSelect: () => model.moveItemToSection(item.id, g.key),
      })),
    { type: "separator" },
    { id: "note", label: t("checklists.item.note", "Note"), keepFocus: true, onSelect: () => setNoteOpen(true) },
    {
      id: "optional",
      label: item.required === false ? t("checklists.item.makeRequired", "Mark as required") : t("checklists.item.makeOptional", "Mark as optional"),
      onSelect: () => model.updateItem(item.id, "required", item.required === false),
    },
    { id: "delete", label: t("common.delete", "Delete"), danger: true, keepFocus: true, onSelect: () => onRemove(item.id) },
  ];
  const menuLabel = t("checklists.item.actions", "Actions for item \"{name}\"", { name });

  return (
    <li className="checklists-row checklists-row--edit">
      <div className="checklists-row__main">
        <span className="checklists-row__bullet" aria-hidden="true" />
        <EditorLine
          data-line-id={item.id}
          aria-label={t("checklists.item.text", "Item text")}
          aria-invalid={tooLong || undefined}
          value={text.value}
          onChange={(e) => text.change(e.target.value.replace(/[\r\n\t]+/g, " "))}
          onBlur={() => text.commit()}
          onKeyDown={onKeyDown}
          onPaste={(e) => onPaste(e, item.id)}
        />
        {item.required === false && <span className="checklists-badge">{t("checklists.item.optional", "(optional)")}</span>}
        <span className="checklists-mark" title={pending ? t("sync.item.pending", "not synced") : undefined}>
          {pending && (
            <>
              <span aria-hidden="true">●</span>
              <span className="visually-hidden">{t("sync.item.pending", "not synced")}</span>
            </>
          )}
        </span>
        <Menu
          label={menuLabel}
          items={menu}
          trigger={({ ref, props }) => <IconButton ref={ref} icon="more" variant="ghost" size="md" label={menuLabel} {...props} />}
        />
      </div>
      {tooLong && (
        <p className="field__error checklists-row__extra" role="alert">
          {t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max: LIMITS.itemText, count: text.value.trim().length })}
        </p>
      )}
      {noteOpen ? (
        <Textarea
          className="checklists-row__extra"
          aria-label={t("checklists.item.noteFor", "Note for \"{name}\"", { name })}
          rows={2}
          ref={focusOnMount}
          maxLength={LIMITS.itemNote}
          value={note.value}
          onChange={(e) => note.change(e.target.value)}
          onBlur={saveNote}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            note.revert();
            setNoteOpen(false);
          }}
        />
      ) : (
        item.note && <p className="checklists-note checklists-row__extra">{item.note}</p>
      )}
      {attention.map((entry) => (
        <Alert
          key={entry.id}
          variant="warning"
          live="assertive"
          className="checklists-row__extra"
          action={
            entry.status === "conflict" && entry.mine && (entry.field === "text" || entry.field === "note") ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  if (await model.updateItem(item.id, entry.field, entry.mine)) onDismiss(entry.id);
                }}
              >
                {t("checklists.conflict.useMine", "Use mine")}
              </Button>
            ) : undefined
          }
          onDismiss={() => onDismiss(entry.id)}
        >
          {describe(entry)}
        </Alert>
      ))}
    </li>
  );
}
