import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { UNDO_MS, useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { LIMITS, groupedRunItems, ops, progress, rankBetween, runItemsOf } from "../../checklists/model";
import { participantName } from "../../checklists/people";
import { useCalmPending } from "../../checklists/useCalm";
import { useDoneGroups } from "../../checklists/useDoneGroups";
import { useSend } from "../../checklists/useSend";
import { attentionText } from "../../components/checklists/attentionText";
import NoAccess from "../../components/checklists/NoAccess";
import ProgressBar from "../../components/checklists/ProgressBar";
import { MissingDialog, RenameDialog } from "../../components/checklists/RunDialogs";
import RunItemRow from "../../components/checklists/RunItemRow";
import { Alert, Button, EmptyState, IconButton, Input, ListSkeleton, Menu, PageHeader, useToast } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import "../../styles/checklists.css";

/** A run in progress (tick, skip, add, finish, abandon) or its summary (reopen). */
export default function ChecklistRunPage() {
  useChecklistsPolling();
  const { runId } = useParams();
  const { state, ready, firstLoad, moduleLost } = useChecklists();
  const { t } = useTranslation();

  if (!ready || firstLoad) return <ListSkeleton label={t("checklists.loading.download", "Downloading checklists to this device…")} />;
  const run = state.run.get(runId);
  if (!run || run.deletedAt) {
    if (moduleLost) return <NoAccess />;
    return (
      <EmptyState
        as="h1"
        title={t("checklists.notFound.run", "Not found. It may have been deleted or you no longer have access.")}
        action={<Link to="/checklists">{t("checklists.template.back", "Checklists")}</Link>}
      />
    );
  }
  return <RunView key={run.id} run={run} />;
}

/**
 * The second click of a double click on "Start" lands on the new screen and would tick a row. Native listener in
 * the capture phase: the event then never reaches React, and the checkbox keeps its state.
 */
function useIgnoreRepeatedClick(ms = 600) {
  return useCallback(
    (element) => {
      if (!element) return;
      const until = Date.now() + ms;
      element.addEventListener(
        "click",
        (event) => {
          if (event.detail < 2 || Date.now() > until) return;
          event.preventDefault();
          event.stopPropagation();
        },
        true,
      );
    },
    [ms],
  );
}

function RunView({ run }) {
  const ignoreRepeatedClick = useIgnoreRepeatedClick();
  const checklists = useChecklists();
  const { state, canManage, takeBack } = checklists;
  const { user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const send = useSend();
  const navigate = useNavigate();
  const [missingOpen, setMissingOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [doneOpen, setDoneOpen] = useState(true);
  const [celebrationClosed, setCelebrationClosed] = useState(false);
  const [announced, setAnnounced] = useState("");

  const items = useMemo(() => runItemsOf(state, run.id), [state, run.id]);
  const p = progress(items);
  const inProgress = run.status === "in_progress";
  const template = run.templateId ? state.template.get(run.templateId) : null;
  const waiting = state.pendingRoot.get(run.templateId ?? run.id) ?? 0;
  const allDone = p.missing.length === 0 && p.total > 0;
  const showSaved = useCalmPending(waiting > 0);
  const { inDone, highlighted } = useDoneGroups(items, user?.id);

  const done = inProgress ? items.filter(inDone) : [];
  const groups = groupedRunItems(inProgress ? items.filter((i) => !inDone(i)) : items);
  const itemIds = new Set(items.map((i) => i.id));
  const attention = checklists.attention.filter((a) => a.entityId === run.id || itemIds.has(a.entityId));
  const atRow = (item) => doneOpen || !inProgress || !inDone(item);
  const rowIds = new Set(items.filter(atRow).map((i) => i.id));

  useEffect(() => {
    if (inProgress && allDone) setAnnounced(t("checklists.run.allDone.announce", "All required items done. You can finish."));
    else {
      setAnnounced("");
      setCelebrationClosed(false);
    }
    // once per transition
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allDone, run.status]);

  /**
   * H4-02: once sent, the undo is run.reopen, which needs checklists.manage. Without it the toast says who can
   * reopen instead of offering an Undo that the server would reject.
   */
  const close = async (input, status, message) => {
    const op = await send(input, { delayMs: UNDO_MS });
    if (!op) return;
    navigate("/checklists");
    toast.success(
      canManage ? message : `${message} ${t("checklists.run.reopenNeedsManage", "Only people who manage checklists can reopen it.")}`,
      canManage ? { action: { label: t("common.undo", "Undo"), onClick: async () => (await takeBack(op)) || send(ops.reopenRun({ ...run, status })) } } : undefined,
    );
  };
  const finish = () => {
    setMissingOpen(false);
    close(ops.completeRun(run), "completed", t("checklists.run.finished", "List finished."));
  };
  const abandon = () => close(ops.abandonRun(run), "abandoned", t("checklists.run.abandoned", "Abandoned."));

  const removeAdHoc = async (item) => {
    const op = await send(ops.deleteAdHocItem(run, item), { delayMs: UNDO_MS });
    if (op === false) return;
    toast.success(t("checklists.item.deleted", "Deleted \"{name}\".", { name: item.text }), {
      action: {
        label: t("common.undo", "Undo"),
        onClick: async () => (op && (await takeBack(op))) || send(ops.addAdHocItem(run, { text: item.text, position: item.position }).input),
      },
    });
  };

  const goTo = (item) => requestAnimationFrame(() => document.querySelector(`#run-item-${CSS.escape(item.id)} input`)?.focus());

  const nameOf = (userId) => {
    if (userId === user?.id) return t("checklists.run.you", "You");
    const all = [...(run.participants ?? []), ...(template?.participants ?? [])];
    return participantName(all.find((entry) => entry.userId === userId), { t });
  };
  const whoOf = (item) => {
    const id = item.stateChangedByUserId;
    if (item.state === "unchecked" || !id) return null;
    const name = nameOf(id);
    const own = id === user?.id ? user?.firstName || name : name;
    return { name, initial: own.trim().charAt(0).toLocaleUpperCase() || "?" };
  };
  const counts = () => {
    const byUser = new Map();
    for (const item of items) if (item.state === "checked" && item.stateChangedByUserId) byUser.set(item.stateChangedByUserId, (byUser.get(item.stateChangedByUserId) ?? 0) + 1);
    return [...byUser].map(([id, n]) => `${nameOf(id)} ${n}`).join(", ");
  };

  const row = (item, open) => (
    <RunItemRow
      key={item.id}
      run={run}
      item={item}
      open={open}
      editable={inProgress}
      highlighted={highlighted.has(item.id)}
      who={whoOf(item)}
      attention={attention.filter((a) => a.entityId === item.id)}
      send={send}
      onDelete={inProgress && canManage && item.adHoc ? removeAdHoc : undefined}
    />
  );

  const menu = [
    ...(canManage ? [{ id: "rename", label: t("checklists.run.rename", "Rename"), onSelect: () => setRenaming(true) }] : []),
    ...(inProgress ? [{ id: "abandon", label: t("checklists.run.abandon", "Abandon"), onSelect: abandon }] : []),
  ];
  const menuLabel = t("checklists.run.actions", "Actions for \"{name}\"", { name: run.title });
  const finishButton = <Button onClick={() => (p.missing.length ? setMissingOpen(true) : finish())}>{t("checklists.run.finish", "Finish")}</Button>;

  return (
    <div className="checklists-page checklists-page--narrow" ref={ignoreRepeatedClick}>
      <NoAccess />
      <PageHeader
        title={run.title}
        back={template ? { to: `/checklists/${template.id}`, label: template.title } : { to: "/checklists", label: t("checklists.template.back", "Checklists") }}
        actions={
          <>
            {!inProgress && canManage && <Button onClick={() => send(ops.reopenRun(run))}>{t("checklists.run.reopen", "Reopen")}</Button>}
            {menu.length > 0 && <Menu label={menuLabel} items={menu} trigger={({ ref, props }) => <IconButton ref={ref} icon="more" variant="ghost" size="md" label={menuLabel} {...props} />} />}
          </>
        }
      >
        {!inProgress && <p className="checklists-meta">{t(`checklists.status.${run.status}`, run.status)}</p>}
      </PageHeader>

      {template && run.templateVersionAtStart && template.version && template.version > run.templateVersionAtStart && inProgress && (
        <Alert variant="info">{t("checklists.run.templateChanged", "The list changed since you started. These items stay as they were at the start.")}</Alert>
      )}
      {template?.deletedAt && <Alert variant="info">{t("checklists.run.templateInTrash", "The list is in the trash. You can still finish this one.")}</Alert>}
      {attention
        .filter((entry) => !rowIds.has(entry.entityId))
        .map((entry) => (
          <Alert key={entry.id} variant="warning" onDismiss={() => checklists.dismissAttention(entry.id)}>
            {attentionText(entry, { t, state })}
          </Alert>
        ))}

      <div className="checklists-progress">
        <ProgressBar done={p.done} total={p.total} />
        {/* "saved on this device" shares the line: nothing below moves when it appears */}
        <div className="checklists-progress__line">
          <p className="checklists-meta" role="status">
            {t("checklists.run.progressShort", "Done {done} of {total}", { done: p.done, total: p.total })}
            {announced && <span className="visually-hidden"> {announced}</span>}
          </p>
          {showSaved && <span className="checklists-meta--pending">{t("sync.status.savedLocallyShort", "Saved on this device")}</span>}
        </div>
      </div>

      {inProgress && allDone && !celebrationClosed && (
        <section className="checklists-alldone" aria-label={t("checklists.run.allDone", "All done")}>
          <span className="checklists-alldone__mark" aria-hidden="true">
            ✓
          </span>
          <h2 className="checklists-alldone__title">{t("checklists.run.allDone", "All done")}</h2>
          <p className="checklists-meta">
            {t("checklists.run.countShort", "{done} of {total}", { done: p.done, total: p.total })}
            {counts() && ` · ${counts()}`}
          </p>
          <div className="checklists-alldone__actions">
            <Button onClick={finish}>{t("checklists.run.finish.full", "Finish list")}</Button>
            <Button variant="secondary" onClick={() => setCelebrationClosed(true)}>
              {t("checklists.run.notYet", "Not yet")}
            </Button>
          </div>
        </section>
      )}

      {groups.map((group) => (
        <section key={group.id ?? "none"} className="checklists-group" aria-label={group.title ?? t("checklists.create.items", "Items")}>
          {group.title && <h2 className="checklists-group__title">{group.title}</h2>}
          <ul className="checklists-card">{group.items.map((item) => row(item, true))}</ul>
        </section>
      ))}

      {done.length > 0 && (
        <section className="checklists-group">
          <h2 className="checklists-group__title">
            <button type="button" className="checklists-disclosure" aria-expanded={doneOpen} aria-controls="checklists-done" onClick={() => setDoneOpen((v) => !v)}>
              <span aria-hidden="true">{doneOpen ? "▾" : "▸"}</span> {t("checklists.run.done", "Done ({n})", { n: done.length })}
            </button>
          </h2>
          <ul id="checklists-done" className="checklists-card" hidden={!doneOpen}>
            {doneOpen && done.map((item) => row(item, false))}
          </ul>
        </section>
      )}

      {inProgress && (
        <div className="checklists-bar">
          {canManage ? <AdHocForm run={run} items={items} send={send} /> : <span />}
          {finishButton}
        </div>
      )}

      <MissingDialog open={missingOpen} missing={p.missing} onBack={() => setMissingOpen(false)} onFinish={finish} onGoTo={goTo} />
      {renaming && (
        <RenameDialog
          title={run.title}
          onCancel={() => setRenaming(false)}
          onSave={async (title) => {
            if (title !== run.title && (await send(ops.renameRun(run, title))) === false) return;
            setRenaming(false);
          }}
        />
      )}
    </div>
  );
}

function AdHocForm({ run, items, send }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [text, setText] = useState("");
  const inputRef = useRef(null);
  const submit = async (event) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    if (value.length > LIMITS.itemText) {
      toast.warning(t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max: LIMITS.itemText, count: value.length }));
      return;
    }
    if (items.filter((i) => i.adHoc).length >= LIMITS.adHoc) {
      toast.warning(t("checklists.errors.limit_exceeded.adHoc", "Not added: there are already 100 items added on the go."));
      return;
    }
    if ((await send(ops.addAdHocItem(run, { text: value, position: rankBetween(items.at(-1)?.position ?? null, null) }).input)) === false) return;
    setText("");
    inputRef.current?.focus();
  };
  return (
    <form className="checklists-bar__form" onSubmit={submit}>
      <Input ref={inputRef} aria-label={t("checklists.run.adHoc.add", "Add item...")} placeholder={t("checklists.run.adHoc.add", "Add item...")} value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" variant="secondary">
        {t("common.add", "Add")}
      </Button>
    </form>
  );
}
