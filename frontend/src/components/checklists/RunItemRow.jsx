import React from "react";
import { useChecklists } from "../../checklists/ChecklistsContext";
import { ops } from "../../checklists/model";
import { useCalmPending } from "../../checklists/useCalm";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, IconButton, Menu } from "../ui";
import { attentionText, stateLabel } from "./attentionText";

/** A run item: the whole row ticks (label of a native checkbox); skip / delete live in the menu. */
export default function RunItemRow({ run, item, editable, open, highlighted, who, attention, send, onDelete }) {
  const { t } = useTranslation();
  const { state, dismissAttention } = useChecklists();
  const pending = useCalmPending((state.pending.get(item.id) ?? 0) > 0);
  const checked = item.state === "checked";
  const skipped = item.state === "skipped";
  const descId = `run-item-${item.id}-meta`;
  const menuLabel = t("checklists.run.itemActions", "Actions: {name}", { name: item.text });
  const setState = (next) => editable && send(ops.setItemState(run, item, next));
  const hasDescription = Boolean(item.note || pending || skipped || who);

  return (
    <li
      id={`run-item-${item.id}`}
      className={`checklists-row checklists-run-item checklists-run-item--${item.state}${highlighted ? " checklists-run-item--changed" : ""}`}
      data-run-open={open || undefined}
    >
      <div className="checklists-row__main">
        <label className="checklists-tick">
          <input
            type="checkbox"
            checked={checked}
            aria-disabled={!editable || undefined}
            readOnly={!editable}
            aria-describedby={hasDescription ? descId : undefined}
            onChange={() => setState(checked ? "unchecked" : "checked")}
          />
          <span className="checklists-tick__body">
            <span className="checklists-run-item__text">{item.text}</span>
            {item.required === false && <span className="checklists-badge">{t("checklists.item.optional", "(optional)")}</span>}
            {item.adHoc && <span className="checklists-badge">{t("checklists.run.adHoc", "added now")}</span>}
          </span>
        </label>
        {/* a fixed slot: the marker never changes the height of the row */}
        <span className="checklists-mark" aria-hidden="true" title={pending ? t("sync.item.pending", "not synced") : undefined}>
          {pending && "●"}
        </span>
        {who && (
          <span className="checklists-who" title={who.name}>
            <span aria-hidden="true">{who.initial}</span>
          </span>
        )}
        {editable && (
          <Menu
            label={menuLabel}
            items={[
              skipped
                ? { id: "restore", label: t("checklists.run.restoreItem", "Restore"), onSelect: () => setState("unchecked") }
                : { id: "skip", label: t("checklists.run.skip", "Skip"), onSelect: () => setState("skipped") },
              ...(onDelete ? [{ id: "delete", label: t("common.delete", "Delete"), danger: true, onSelect: () => onDelete(item) }] : []),
            ]}
            trigger={({ ref, props }) => <IconButton ref={ref} icon="more" variant="ghost" size="md" label={menuLabel} {...props} />}
          />
        )}
      </div>
      <span id={descId} className="checklists-row__extra checklists-run-item__meta">
        {item.note && <span className="checklists-note">{item.note}</span>}
        {skipped && <span className="checklists-badge">{stateLabel(t, "skipped")}</span>}
        {who && <span className="visually-hidden">{who.name}</span>}
        {pending && <span className="visually-hidden">{t("sync.item.pending", "not synced")}</span>}
      </span>
      {!editable && <span className="visually-hidden">{stateLabel(t, item.state)}</span>}
      {attention.map((entry) => (
        <Alert
          key={entry.id}
          variant="warning"
          live="assertive"
          className="checklists-row__extra"
          onDismiss={() => dismissAttention(entry.id)}
          action={
            editable && entry.status === "conflict" && entry.field === "state" && entry.mine !== item.state ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  if ((await send(ops.setItemState(run, item, entry.mine))) !== false) dismissAttention(entry.id);
                }}
              >
                {t("checklists.conflict.useMine", "Use mine")}
              </Button>
            ) : undefined
          }
        >
          {attentionText(entry, { t, state })}
        </Alert>
      ))}
    </li>
  );
}
