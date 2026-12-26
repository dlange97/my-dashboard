import React, { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { UNDO_MS, useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { participantName } from "../../checklists/people";
import { LIMITS, groupedRunItems, ops, progress, rankBetween, runItemsOf } from "../../checklists/model";
import { attentionText, stateLabel } from "../../components/checklists/attentionText";
import { Alert, Button, Dialog, EmptyState, IconButton, Input, Menu, PageHeader, Segmented, useToast } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import "../../styles/checklists.css";

/** UX 1.5 / 1.6: a run in progress (tick, skip, ad hoc, finish, abandon) or its summary (reopen). */
export default function ChecklistRunPage() {
  useChecklistsPolling();
  const { runId } = useParams();
  const checklists = useChecklists();
  const { t } = useTranslation();
  const toast = useToast();
  const titleRef = useRef(null);
  const [filter, setFilter] = useState("all");
  const [missingOpen, setMissingOpen] = useState(false);
  const { state, ready, canManage, enqueue, takeBack } = checklists;
  const run = state.run.get(runId);
  const items = run ? runItemsOf(state, run.id) : [];
  const p = progress(items);
  const [announced, setAnnounced] = useState("");
  const allDone = p.missing.length === 0 && p.total > 0;

  useEffect(() => {
    if (run?.status === "in_progress" && allDone) setAnnounced(t("checklists.run.allDone.announce", "All required items done. You can finish the run."));
    else setAnnounced("");
    // once per transition
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allDone, run?.status]);

  if (!ready) return <p role="status">{t("checklists.loading.download", "Downloading checklists to this device…")}</p>;
  if (!run || run.deletedAt) {
    return (
      <EmptyState
        as="h1"
        title={t("checklists.notFound.run", "Run not found. It may have been deleted or you no longer have access.")}
        action={<Link to="/checklists">{t("checklists.template.back", "Checklists")}</Link>}
      />
    );
  }

  const inProgress = run.status === "in_progress";
  const template = run.templateId ? state.template.get(run.templateId) : null;
  const waiting = state.pendingRoot.get(run.templateId ?? run.id) ?? 0;
  const attention = checklists.attention.filter((a) => a.entityId === run.id || items.some((i) => i.id === a.entityId));

  const send = async (input, options) => {
    try {
      return await enqueue(input, options);
    } catch (error) {
      toast.error(checklists.isQueueLimit(error) ? t("sync.queueLimit", "You've reached 5,000 unsaved changes on this device. Connect to save them. Browsing still works.") : t("checklists.errors.generic", "This change wasn't saved."));
      return null;
    }
  };

  /**
   * H4-02: once sent, the undo is run.reopen, which needs checklists.manage. Without it the toast says who can
   * reopen the run instead of offering an Undo that the server would reject.
   */
  const undoOrNote = (status, op, message) =>
    canManage
      ? { message, action: { label: t("common.undo", "Undo"), onClick: async () => (await takeBack(op)) || send(ops.reopenRun({ ...run, status })) } }
      : { message: `${message} ${t("checklists.run.reopenNeedsManage", "Only people who manage checklists can reopen it.")}` };

  const finish = async () => {
    setMissingOpen(false);
    const op = await send(ops.completeRun(run), { delayMs: UNDO_MS });
    if (!op) return;
    requestAnimationFrame(() => titleRef.current?.focus());
    toast.show({
      variant: "success",
      ...undoOrNote("completed", op, t("checklists.run.finished", "Run finished.")),
    });
  };

  const abandon = async () => {
    const op = await send(ops.abandonRun(run), { delayMs: UNDO_MS });
    if (!op) return;
    toast.show({
      variant: "success",
      ...undoOrNote("abandoned", op, t("checklists.run.abandoned", "Run abandoned.")),
    });
  };

  const shown = filter === "open" ? items.filter((i) => i.state === "unchecked") : items;
  const groups = groupedRunItems(shown);
  const statusText = t(`checklists.status.${run.status}`, run.status);

  return (
    <div className="checklists-page checklists-page--narrow">
      <PageHeader
        ref={titleRef}
        title={run.title}
        back={template ? { to: `/checklists/${template.id}`, label: template.title } : { to: "/checklists", label: t("checklists.template.back", "Checklists") }}
        actions={
          <>
            {inProgress && (
              <Button onClick={() => (p.missing.length ? setMissingOpen(true) : finish())}>{t("checklists.run.finish", "Finish")}</Button>
            )}
            {!inProgress && canManage && (
              <Button onClick={() => send(ops.reopenRun(run))}>{t("checklists.run.reopen", "Reopen")}</Button>
            )}
            {inProgress && (
              <Menu
                label={t("checklists.run.actions", "Actions for run \"{name}\"", { name: run.title })}
                items={[{ id: "abandon", label: t("checklists.run.abandon", "Abandon run"), onSelect: abandon }]}
                trigger={({ ref, props }) => (
                  <IconButton ref={ref} icon="more" variant="ghost" label={t("checklists.run.actions", "Actions for run \"{name}\"", { name: run.title })} {...props} />
                )}
              />
            )}
          </>
        }
      >
        <p className="checklists-meta">
          {statusText}
          {waiting > 0 && <span className="checklists-meta--pending"> · {t("sync.status.savedLocallyShort", "Saved on this device")}</span>}
        </p>
      </PageHeader>

      {template && run.templateVersionAtStart && template.version && template.version > run.templateVersionAtStart && inProgress && (
        <Alert variant="info">{t("checklists.run.templateChanged", "The template changed since this run started. This run keeps the items from the start.")}</Alert>
      )}
      {template?.deletedAt && <Alert variant="info">{t("checklists.run.templateInTrash", "The template is in the trash. This run keeps working.")}</Alert>}
      {attention.map((entry) => (
        <Alert key={entry.id} variant="warning" onDismiss={() => checklists.dismissAttention(entry.id)}>
          {attentionText(entry, { t, state })}
        </Alert>
      ))}

      <div className="checklists-progress">
        <progress max={Math.max(1, p.total)} value={p.done} aria-hidden="true" />
        <p>
          {t("checklists.run.progress", "Done {done} of {total} · required {reqDone} of {reqTotal}", {
            done: p.done,
            total: p.total,
            reqDone: p.reqDone,
            reqTotal: p.reqTotal,
          })}
        </p>
      </div>
      <p role="status" className="checklists-status">
        {announced}
      </p>
      {inProgress && allDone && (
        <Alert variant="success" action={<Button onClick={finish}>{t("checklists.run.finish.full", "Finish run")}</Button>}>
          {t("checklists.run.allDone", "All set.")}
        </Alert>
      )}

      <Segmented
        label={t("checklists.run.filter.label", "Show items")}
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: t("checklists.run.filter.all", "All"), count: items.length },
          { value: "open", label: t("checklists.run.filter.open", "To do"), count: items.filter((i) => i.state === "unchecked").length },
        ]}
      />
      {shown.length === 0 && filter === "open" && <p>{t("checklists.run.empty.open", "Everything is done.")}</p>}
      {groups.map((group) => (
        <section key={group.id ?? "none"} className="checklists-group" aria-label={group.title ?? t("checklists.section.untitled", "No section")}>
          {group.title && <h2 className="checklists-group__title">{group.title}</h2>}
          <ul className="checklists-items">
            {group.items.map((item) => (
              <RunItemRow key={item.id} run={run} item={item} editable={inProgress} send={send} />
            ))}
          </ul>
        </section>
      ))}
      {inProgress && canManage && <AdHocForm run={run} items={items} send={send} />}

      <MissingDialog open={missingOpen} missing={p.missing} onBack={() => setMissingOpen(false)} onFinish={finish} />
    </div>
  );
}

/** U-5: native checkbox = done; a separate toggle button "Skip" (aria-pressed). No tri-state checkbox. */
export function RunItemRow({ run, item, editable, send }) {
  const { t } = useTranslation();
  const { state } = useChecklists();
  const { user } = useAuth();
  const pending = (state.pending.get(item.id) ?? 0) > 0;
  const checked = item.state === "checked";
  const skipped = item.state === "skipped";
  const who = item.stateChangedByUserId === user?.id ? t("checklists.run.you", "You") : nameInRun(run, state, item.stateChangedByUserId, t);
  const meta = item.state !== "unchecked" && item.stateChangedByUserId ? (skipped ? t("checklists.run.skippedByShort", "Skipped · {name}", { name: who }) : who) : null;
  const descId = `run-item-${item.id}-meta`;

  const setState = (next) => editable && send(ops.setItemState(run, item, next));
  return (
    <li id={`run-item-${item.id}`} className={`checklists-run-item checklists-run-item--${item.state}`}>
      <label className="checklists-run-item__check">
        <input
          type="checkbox"
          checked={checked}
          aria-disabled={!editable || undefined}
          readOnly={!editable}
          aria-describedby={meta || pending || item.note ? descId : undefined}
          onChange={() => setState(checked ? "unchecked" : "checked")}
        />
        <span className="checklists-run-item__text">
          {item.text}
          {item.required === false && <span className="checklists-meta"> {t("checklists.item.optional", "(optional)")}</span>}
          {item.adHoc && <span className="checklists-badge">{t("checklists.run.adHoc", "ad hoc")}</span>}
        </span>
      </label>
      <span id={descId} className="checklists-run-item__meta">
        {item.note && <span className="checklists-item__note">{item.note}</span>}
        {meta && <span className="checklists-meta">{meta}</span>}
        {pending && <span className="checklists-pending">● {t("sync.item.pending", "not synced")}</span>}
      </span>
      {editable && (
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={skipped}
          aria-label={t("checklists.run.skipLabel", "Skip: {name}", { name: item.text })}
          onClick={() => setState(skipped ? "unchecked" : "skipped")}
        >
          {t("checklists.run.skip", "Skip")}
        </Button>
      )}
      {!editable && <span className="visually-hidden">{stateLabel(t, item.state)}</span>}
    </li>
  );
}

function nameInRun(run, state, userId, t) {
  if (!userId) return t("checklists.unknownUser", "Unknown user");
  const template = run.templateId ? state.template.get(run.templateId) : null;
  const all = [...(run.participants ?? []), ...(template?.participants ?? [])];
  return participantName(all.find((p) => p.userId === userId), { t });
}

function AdHocForm({ run, items, send }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const adHocCount = items.filter((i) => i.adHoc).length;
  const submit = async (event) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || value.length > LIMITS.itemText || adHocCount >= LIMITS.adHoc) return;
    await send(ops.addAdHocItem(run, { text: value, position: rankBetween(items.at(-1)?.position ?? null, null) }).input);
    setText("");
  };
  return (
    <form className="checklists-add" onSubmit={submit}>
      <Input aria-label={t("checklists.run.adHoc.add", "Add an ad hoc item")} placeholder={t("checklists.run.adHoc.add", "Add an ad hoc item")} value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" variant="secondary">
        {t("common.add", "Add")}
      </Button>
    </form>
  );
}

/** UX 1.5: finishing with missing required items asks; "Back to the list" is the safe default. */
function MissingDialog({ open, missing, onBack, onFinish }) {
  const { t, tn } = useTranslation();
  const backRef = useRef(null);
  const shown = missing.slice(0, 5);
  const goTo = (item) => {
    onBack();
    requestAnimationFrame(() => document.querySelector(`#run-item-${CSS.escape(item.id)} input`)?.focus());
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
