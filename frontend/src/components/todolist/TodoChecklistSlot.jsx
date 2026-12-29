import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { LIMITS, groupedRunItems, ops, progress, rankBetween, runItemsOf, runsInProgress, splitLines, templates } from "../../checklists/model";
import { useAttachRun } from "../../checklists/useAttachRun";
import { useSend } from "../../checklists/useSend";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import RunItemRow from "../checklists/RunItemRow";
import { Button, Field, Input, Select, Textarea, useToast } from "../ui";
import TodoLinkUnavailable from "./TodoLinkUnavailable";
import TodoShareHint, { missingPeople } from "./TodoShareHint";
import "../../styles/checklists.css";

export default function TodoChecklistSlot({ todo, canManage, onLink }) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const queryClient = useQueryClient();
  const hidden = todo.hasChecklistRun && !todo.checklistRunId;

  useEffect(() => {
    if (hidden) queryClient.invalidateQueries({ queryKey: ["todos"] });
  }, [hidden, queryClient]);

  const detach = () => {
    setChoosing(false);
    return onLink(() => api.detachTodoChecklistRun(todo.id));
  };

  if (todo.checklistRunId) return <LinkedRun todo={todo} canManage={canManage} onDetach={detach} onLink={onLink} />;
  if (todo.hasChecklistRun) {
    return (
      <TodoLinkUnavailable
        todo={todo}
        canManage={canManage}
        text={t("todo.links.checklistHidden", "A checklist is attached, but you can't see it (not shared with you, or in the trash).")}
        detachLabel={t("todo.links.detachChecklist", "Detach the checklist")}
        onDetach={detach}
      />
    );
  }
  if (!canManage) return null;
  if (!choosing) {
    return (
      <div className="todo-links__choosers">
        <Button variant="ghost" size="sm" iconStart="☑" onClick={() => setChoosing(true)}>
          {t("todo.links.addChecklist", "Add a checklist")}
        </Button>
      </div>
    );
  }
  return <ChecklistChooser todo={todo} onLink={onLink} />;
}

function ChecklistChooser({ todo, onLink }) {
  useChecklistsPolling();
  const { state, canManage } = useChecklists();
  const { user } = useAuth();
  const { t } = useTranslation();
  const { attach, startAndAttach, createAndAttach } = useAttachRun(todo, onLink);
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState(String(todo.text ?? "").slice(0, LIMITS.title));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const running = runsInProgress(state);
  // starting needs checklists.manage, as on the checklist screens
  const lists = canManage ? templates(state) : [];
  const lines = splitLines(text);
  const tooLong = lines.length > LIMITS.items || lines.some((line) => line.length > LIMITS.itemText);

  const run = async (work) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const useSelected = (event) => {
    event.preventDefault();
    const [kind, id] = selected.split(":");
    if (kind === "run") run(() => attach(id));
    else if (state.template.has(id)) run(() => startAndAttach(state, state.template.get(id)));
  };

  return (
    <section className="todo-links__section" aria-label={t("todo.links.checklist", "Checklist")}>
      {(running.length > 0 || lists.length > 0) && (
        <form className="todo-links__inline" onSubmit={useSelected}>
          <Field label={t("todo.links.existingChecklist", "Existing checklist")}>
            <Select value={selected} onChange={(e) => setSelected(e.target.value)}>
              <option value="">{t("todo.links.choose", "Choose…")}</option>
              {running.length > 0 && (
                <optgroup label={t("todo.links.inProgress", "In progress")}>
                  {running.map((entry) => (
                    <option key={entry.id} value={`run:${entry.id}`}>
                      {entry.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {lists.length > 0 && (
                <optgroup label={t("todo.links.startFrom", "Start from a list")}>
                  {lists.map((entry) => (
                    <option key={entry.id} value={`template:${entry.id}`}>
                      {entry.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </Field>
          <Button type="submit" variant="secondary" disabled={!selected || busy}>
            {t("todo.links.attach", "Attach")}
          </Button>
        </form>
      )}
      {canManage && (
        <form
          className="todo-links__section"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim() && lines.length && !tooLong) run(() => createAndAttach(title.trim(), lines, user?.id));
          }}
        >
          <Field label={t("todo.links.newChecklist", "New checklist")}>
            <Input value={title} maxLength={LIMITS.title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field
            label={t("todo.links.items", "Items, one per line")}
            error={tooLong ? t("todo.links.tooLong", "At most {items} items of {length} characters.", { items: LIMITS.items, length: LIMITS.itemText }) : null}
          >
            <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div>
            <Button type="submit" disabled={!title.trim() || !lines.length || tooLong} loading={busy}>
              {t("todo.links.create", "Create and attach")}
            </Button>
          </div>
        </form>
      )}
      {!canManage && running.length === 0 && <p className="todo-links__meta">{t("todo.links.noChecklist", "There is no checklist to attach.")}</p>}
    </section>
  );
}

function LinkedRun({ todo, canManage, onDetach, onLink }) {
  useChecklistsPolling();
  const checklists = useChecklists();
  const { state } = checklists;
  const { user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const send = useSend();
  const { startAndAttach } = useAttachRun(todo, onLink);
  const [adHoc, setAdHoc] = useState("");
  const [busy, setBusy] = useState(false);
  const run = state.run.get(todo.checklistRunId);

  const detachButton = canManage && (
    <Button variant="ghost" size="sm" onClick={onDetach} aria-label={t("todo.links.detachChecklist", "Detach the checklist")}>
      {t("todo.links.detach", "Detach")}
    </Button>
  );

  if (!run || run.deletedAt) {
    return (
      <div className="todo-links__head">
        <p className="todo-links__meta">{checklists.firstLoad ? t("checklists.loading.download", "Downloading checklists to this device…") : t("todo.links.checklistLoading", "The checklist is not on this device yet.")}</p>
        {detachButton}
      </div>
    );
  }

  const items = runItemsOf(state, run.id);
  const p = progress(items);
  const inProgress = run.status === "in_progress";
  const template = run.templateId ? state.template.get(run.templateId) : null;
  const itemIds = new Set(items.map((item) => item.id));
  const attention = checklists.attention.filter((entry) => itemIds.has(entry.entityId));
  const missing = checklists.canManage && template && template.ownerUserId === user?.id ? missingPeople(todo, template.sharedWithUserIds, user?.id) : [];

  const addItem = async (event) => {
    event.preventDefault();
    const value = adHoc.trim();
    if (!value) return;
    if (items.filter((item) => item.adHoc).length >= LIMITS.adHoc) {
      toast.warning(t("checklists.errors.limit_exceeded.adHoc", "Not added: there are already 100 items added on the go."));
      return;
    }
    if ((await send(ops.addAdHocItem(run, { text: value, position: rankBetween(items.at(-1)?.position ?? null, null) }).input)) === false) return;
    setAdHoc("");
  };

  const again = async () => {
    setBusy(true);
    try {
      await startAndAttach(state, template);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="todo-links__section" aria-label={t("todo.links.checklist", "Checklist")}>
      <div className="todo-links__head">
        <h3 className="todo-links__title">
          <Link to={`/checklists/runs/${run.id}`}>{run.title}</Link>
        </h3>
        <span className="todo-links__meta">
          {t("checklists.run.progressShort", "Done {done} of {total}", { done: p.done, total: p.total })}
          {!inProgress && ` · ${t(`checklists.status.${run.status}`, run.status)}`}
        </span>
        {detachButton}
      </div>
      {missing.length > 0 && (
        <TodoShareHint
          people={missing}
          scope={(names) =>
            t(
              "todo.links.scopeChecklist",
              "{names} will get the whole list “{title}” and all its runs, past and future, not only this one. They keep access after you detach it or stop sharing the task.",
              { names, title: template.title },
            )
          }
          directory={() => api.getShareableUsers({ page: 1, perPage: 50 }, checklists.scope.instanceId)}
          shareOne={(userId) => api.shareChecklistTemplate(template.id, userId, checklists.scope.instanceId)}
          onShared={() => checklists.syncNow()}
        />
      )}
      {groupedRunItems(items).map((group) => (
        <div key={group.id ?? "none"}>
          {group.title && <h4 className="checklists-group__title">{group.title}</h4>}
          <ul className="checklists-card">
            {group.items.map((item) => (
              <RunItemRow
                key={item.id}
                run={run}
                item={item}
                open={inProgress}
                editable={inProgress}
                highlighted={false}
                who={null}
                attention={attention.filter((entry) => entry.entityId === item.id)}
                send={send}
              />
            ))}
          </ul>
        </div>
      ))}
      {inProgress && checklists.canManage && (
        <form className="todo-links__inline" onSubmit={addItem}>
          <Input
            aria-label={t("checklists.run.adHoc.add", "Add item...")}
            placeholder={t("checklists.run.adHoc.add", "Add item...")}
            value={adHoc}
            maxLength={LIMITS.itemText}
            onChange={(e) => setAdHoc(e.target.value)}
          />
          <Button type="submit" variant="secondary">
            {t("common.add", "Add")}
          </Button>
        </form>
      )}
      {!inProgress && canManage && checklists.canManage && template && !template.deletedAt && (
        <div>
          <Button variant="secondary" size="sm" onClick={again} loading={busy}>
            {t("todo.links.startAgain", "Start again")}
          </Button>
        </div>
      )}
    </section>
  );
}
