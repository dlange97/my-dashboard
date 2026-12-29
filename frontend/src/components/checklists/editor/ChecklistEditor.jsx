import React, { useRef, useState } from "react";
import { focusOnMount, keepFocusOnButtons } from "./focusOnMount";
import { useTranslation } from "../../../context/TranslationContext";
import { LIMITS, splitLines } from "../../../checklists/model";
import { Button, ConfirmDialog, IconButton, Input, Menu, useToast } from "../../ui";
import AddRow from "./AddRow";
import EditorLine, { lineStep } from "./EditorLine";
import EditorRow, { useLineDraft } from "./EditorRow";

const addLine = (groupKey) => `add-${groupKey}`;

/**
 * Editor of a checklist (quick composer and template page): sections, rows, the "..." menus and the keyboard.
 * `model` comes from useTemplateEditor (queued operations) or draftEditor (memory).
 */
export default function ChecklistEditor({ model, attention = [], attentionText, onDismissAttention }) {
  const { t, tn } = useTranslation();
  const toast = useToast();
  const rootRef = useRef(null);
  const [insert, setInsert] = useState(null); // { groupKey, afterId }
  const [addingSection, setAddingSection] = useState(false);
  const [sectionToDelete, setSectionToDelete] = useState(null);
  const { groups } = model;
  const hasSections = groups.length > 1;

  const focusLine = (id) => requestAnimationFrame(() => rootRef.current?.querySelector(`[data-line-id="${CSS.escape(id)}"]`)?.focus());
  const lines = () => [...rootRef.current.querySelectorAll("[data-editor-line]")];
  const step = (element, delta) => {
    const all = lines();
    all[all.indexOf(element) + delta]?.focus();
  };
  const groupTitle = (group) => group.title ?? t("checklists.section.untitled", "No section");

  /** Texts (typed or pasted) into a group; "# Name" lines open sections. Resolves to false when nothing was added. */
  const addLines = async (group, afterId, values) => {
    const tooLong = values.find((v) => (v.startsWith("# ") ? v.slice(2).trim().length > LIMITS.sectionTitle : v.length > LIMITS.itemText));
    if (tooLong) {
      toast.warning(t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max: tooLong.startsWith("# ") ? LIMITS.sectionTitle : LIMITS.itemText, count: tooLong.length }));
      return false;
    }
    let room = Math.max(0, LIMITS.items - model.total);
    const wanted = values.filter((v) => !v.startsWith("# ")).length;
    let added = 0;
    let target = { key: group.key, afterId };
    let batch = [];
    let lastId = null;
    let openedSection = false;
    const flush = async () => {
      if (!batch.length) return true;
      const result = await model.addItems(target.key, target.afterId, batch);
      batch = [];
      if (result === false) return false;
      lastId = result;
      if (target.afterId) target = { ...target, afterId: result };
      return true;
    };
    for (const value of values) {
      if (value.startsWith("# ") && value.slice(2).trim()) {
        if (!(await flush())) return false;
        const key = await model.addSection(value.slice(2).trim(), target.key);
        if (key === false) return false;
        target = { key, afterId: null };
        openedSection = true;
      } else if (room > 0) {
        batch.push(value);
        room -= 1;
        added += 1;
      }
    }
    if (!(await flush())) return false;
    if (added < wanted) toast.warning(t("checklists.item.pastedPartial", "Added {added} of {total} items: a list can have at most 500.", { added, total: wanted }));
    if (openedSection) {
      setInsert(null);
      focusLine(addLine(target.key));
    } else if (afterId) {
      setInsert({ groupKey: group.key, afterId: lastId ?? afterId });
      focusLine(addLine(group.key));
    }
    return true;
  };

  const paste = (group, afterId) => (event) => {
    const pasted = event.clipboardData?.getData("text") ?? "";
    if (!pasted.includes("\n")) return;
    event.preventDefault();
    addLines(group, afterId, splitLines(pasted.replace(/\t/g, " ")));
  };

  const enterAfter = (group, itemId) => {
    const last = group.items.at(-1)?.id === itemId;
    setInsert(last ? null : { groupKey: group.key, afterId: itemId });
    focusLine(addLine(group.key));
  };

  const remove = async (group, itemId) => {
    const index = group.items.findIndex((i) => i.id === itemId);
    const next = group.items[index - 1] ?? group.items[index + 1];
    if (!(await model.removeItem(itemId))) return;
    if (insert?.afterId === itemId) setInsert(null);
    focusLine(next ? next.id : addLine(group.key));
  };

  const move = async (itemId, delta) => {
    if (await model.moveItem(itemId, delta)) focusLine(itemId);
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- only keeps the focus of a line
    <div className="checklists-editor" ref={rootRef} onMouseDown={keepFocusOnButtons}>
      {groups.map((group, groupIndex) => {
        const inline = insert?.groupKey === group.key && group.items.some((i) => i.id === insert.afterId) ? insert.afterId : null;
        const addRow = (
          <AddRow
            key="add"
            lineId={addLine(group.key)}
            label={hasSections ? t("checklists.item.add", "Add item to \"{section}\"", { section: groupTitle(group) }) : t("checklists.quick.item", "Type an item and press Enter")}
            placeholder={t("checklists.quick.item", "Type an item and press Enter")}
            onSubmit={(value) => addLines(group, inline, [value])}
            onPaste={paste(group, inline)}
            onStep={step}
            onLeave={inline ? () => setInsert(null) : undefined}
            onEmptyBack={(element) => {
              if (inline) {
                setInsert(null);
                focusLine(inline);
              } else step(element, -1);
            }}
          />
        );
        const rows = [];
        for (const item of group.items) {
          rows.push(
            <EditorRow
              key={item.id}
              item={item}
              model={model}
              groupKey={group.key}
              groups={groups}
              onEnter={(id) => enterAfter(group, id)}
              onRemove={(id) => remove(group, id)}
              onMove={move}
              onStep={step}
              onPaste={(event, id) => paste(group, id)(event)}
              attention={attention.filter((a) => a.entityId === item.id)}
              describe={attentionText}
              onDismiss={onDismissAttention}
            />,
          );
          if (inline === item.id) rows.push(addRow);
        }
        if (!inline) rows.push(addRow);
        return (
          <section key={group.key} className="checklists-group" aria-label={hasSections ? groupTitle(group) : t("checklists.create.items", "Items")}>
            {group.section && (
              <SectionHead
                group={group}
                model={model}
                first={groupIndex === 1}
                last={groupIndex === groups.length - 1}
                onStep={step}
                onEnter={() => focusLine(addLine(group.key))}
                onDelete={() => (group.items.length ? setSectionToDelete(group) : model.removeSection(group.key))}
              />
            )}
            {!group.section && hasSections && <h2 className="checklists-group__title">{groupTitle(group)}</h2>}
            <ul className="checklists-card">{rows}</ul>
          </section>
        );
      })}

      {addingSection ? (
        <SectionForm
          onCancel={() => setAddingSection(false)}
          onAdd={async (title) => {
            const key = await model.addSection(title);
            if (key === false) return false;
            setAddingSection(false);
            focusLine(addLine(key));
            return true;
          }}
        />
      ) : (
        <Button variant="ghost" className="checklists-editor__add-section" onClick={() => setAddingSection(true)}>
          {t("checklists.section.add", "Add section")}
        </Button>
      )}

      <ConfirmDialog
        open={Boolean(sectionToDelete)}
        title={t("checklists.section.deleteConfirm", "Delete section \"{name}\" and its items ({n})?", { name: sectionToDelete?.title ?? "", n: sectionToDelete?.items.length ?? 0 })}
        message={tn("checklists.section.deleteBody", sectionToDelete?.items.length ?? 0, { one: "{n} item will be deleted. This cannot be undone.", other: "{n} items will be deleted. This cannot be undone." })}
        confirmLabel={t("checklists.section.delete", "Delete section")}
        onConfirm={() => {
          model.removeSection(sectionToDelete.key);
          setSectionToDelete(null);
        }}
        onCancel={() => setSectionToDelete(null)}
      />
    </div>
  );
}

function SectionHead({ group, model, first, last, onEnter, onStep, onDelete }) {
  const { t } = useTranslation();
  const title = useLineDraft(group.title, (next, base) => (next.length > LIMITS.sectionTitle ? false : model.renameSection(group.key, next, base)));
  const label = t("checklists.section.actions", "Actions for section \"{name}\"", { name: group.title });
  return (
    <div className="checklists-section-head">
      <h2 className="visually-hidden">{group.title}</h2>
      <EditorLine
        className="checklists-line--section"
        aria-label={t("checklists.section.name", "Section name")}
        maxLength={LIMITS.sectionTitle}
        value={title.value}
        onChange={(e) => title.change(e.target.value.replace(/[\r\n\t]+/g, " "))}
        onBlur={() => title.commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            title.commit();
            onEnter();
          } else if (event.key === "Escape" && title.dirty) {
            event.preventDefault();
            event.stopPropagation();
            title.revert();
          } else {
            const delta = lineStep(event);
            if (delta) {
              event.preventDefault();
              onStep(event.currentTarget, delta);
            }
          }
        }}
      />
      <Menu
        label={label}
        items={[
          { id: "up", label: t("checklists.item.moveUp", "Move up"), disabled: first, onSelect: () => model.moveSection(group.key, -1) },
          { id: "down", label: t("checklists.item.moveDown", "Move down"), disabled: last, onSelect: () => model.moveSection(group.key, 1) },
          { id: "delete", label: t("checklists.section.delete", "Delete section"), danger: true, onSelect: onDelete },
        ]}
        trigger={({ ref, props }) => <IconButton ref={ref} icon="more" variant="ghost" size="md" label={label} {...props} />}
      />
    </div>
  );
}

function SectionForm({ onAdd, onCancel }) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  return (
    <form
      className="checklists-add"
      onSubmit={async (event) => {
        event.preventDefault();
        const value = title.trim();
        if (value && value.length <= LIMITS.sectionTitle) await onAdd(value);
      }}
    >
      <Input
        ref={focusOnMount}
        aria-label={t("checklists.section.name", "Section name")}
        placeholder={t("checklists.section.name", "Section name")}
        maxLength={LIMITS.sectionTitle}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }}
      />
      <Button type="submit" variant="secondary">
        {t("checklists.section.add", "Add section")}
      </Button>
      <Button variant="ghost" onClick={onCancel}>
        {t("common.cancel", "Cancel")}
      </Button>
    </form>
  );
}
