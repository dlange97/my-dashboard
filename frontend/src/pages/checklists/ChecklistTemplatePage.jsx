import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { UNDO_MS, useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { LIMITS, groupedItems, ops, rankBetween, runsOf, splitLines } from "../../checklists/model";
import { attentionText } from "../../components/checklists/attentionText";
import ShareChecklistDialog from "../../components/checklists/ShareChecklistDialog";
import { Alert, Button, ConfirmDialog, EmptyState, IconButton, Input, Menu, PageHeader, ReadOnlyNotice, useToast } from "../../components/ui";
import api from "../../api/api";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import "../../styles/checklists.css";

/** UX 1.4: template page (narrow column), inline item add / edit / delete, sections, start a run, share, trash. */
export default function ChecklistTemplatePage() {
  useChecklistsPolling();
  const { templateId } = useParams();
  const checklists = useChecklists();
  const { user } = useAuth();
  const { t, tn } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [sharing, setSharing] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [created, setCreated] = useState(Boolean(location.state?.created));
  const createdRef = useRef(null);
  const { state, ready, canManage, enqueue, takeBack, syncNow, scope, isQueued } = checklists;
  const template = state.template.get(templateId);

  useEffect(() => {
    if (created) createdRef.current?.focus();
  }, [created]);

  if (!ready) return <p role="status">{t("checklists.loading.download", "Downloading checklists to this device…")}</p>;
  if (!template) {
    return (
      <EmptyState
        as="h1"
        title={t("checklists.notFound.template", "Checklist not found. It may have been deleted or is no longer shared with you.")}
        action={<Link to="/checklists">{t("checklists.template.back", "Checklists")}</Link>}
      />
    );
  }

  const isOwner = template.ownerUserId === user?.id;
  const trashed = Boolean(template.deletedAt);
  const editable = canManage && !trashed;
  const { groups, loose } = groupedItems(state, template.id);
  const itemCount = groups.reduce((n, g) => n + g.items.length, 0) + loose.length;
  const active = runsOf(state, template.id).filter((r) => r.status === "in_progress");
  const waiting = state.pendingRoot.get(template.id) ?? 0;
  const attention = checklists.attention.filter((a) => a.rootId === template.id);

  const run = async (input, options) => {
    try {
      return await enqueue(input, options);
    } catch (error) {
      toast.error(checklists.isQueueLimit(error) ? t("sync.queueLimit", "You've reached 5,000 unsaved changes on this device. Connect to save them. Browsing still works.") : t("checklists.errors.generic", "This change wasn't saved."));
      return null;
    }
  };

  const start = async () => {
    const { id, input } = ops.startRun(state, template, `${template.title} · ${new Date().toLocaleDateString()}`);
    if (await run(input)) navigate(`/checklists/runs/${id}`);
  };

  const trash = async () => {
    setConfirmTrash(false);
    const op = await run(ops.trashTemplate(template), { delayMs: UNDO_MS });
    if (!op) return;
    navigate("/checklists");
    toast.show({
      variant: "success",
      message: t("checklists.trash.moved", "Moved \"{name}\" to the trash for 30 days.", { name: template.title }),
      action: {
        label: t("common.undo", "Undo"),
        onClick: async () => {
          if (await takeBack(op)) return;
          // F7b3-06 / H4-02: the delete is on the wire or applied: restore only once the server confirmed it (the op
          // left the queue). Still queued (offline, retry): a restore now would come before the delete.
          try {
            await syncNow();
            if (isQueued(op)) {
              toast.warning(t("checklists.trash.undoPending", "The move to the trash hasn't been sent yet. Once it is, you can restore the checklist from the trash."));
              return;
            }
            await api.restoreChecklistTemplate(template.id, scope?.instanceId);
            syncNow().catch(() => {});
            toast.success(t("checklists.trash.restored", "Restored \"{name}\".", { name: template.title }));
          } catch {
            toast.error(t("checklists.trash.restoreError", "Couldn't restore \"{name}\".", { name: template.title }));
          }
        },
      },
    });
  };

  const actions = (
    <>
      {editable && <Button onClick={start}>{t("checklists.template.start", "Start a run")}</Button>}
      {isOwner && !trashed && (
        <ShareButton onClick={() => setSharing(true)} />
      )}
      {isOwner && !trashed && (
        <Menu
          label={t("checklists.template.actions", "Actions for checklist \"{name}\"", { name: template.title })}
          items={[{ id: "trash", label: t("checklists.template.trash", "Move to trash…"), danger: true, onSelect: () => (template.shareCount > 0 || active.length > 0 ? setConfirmTrash(true) : trash()) }]}
          trigger={({ ref, props }) => (
            <IconButton ref={ref} icon="more" variant="ghost" label={t("checklists.template.actions", "Actions for checklist \"{name}\"", { name: template.title })} {...props} />
          )}
        />
      )}
    </>
  );

  return (
    <div className="checklists-page checklists-page--narrow">
      <PageHeader
        title={template.title}
        description={template.description || undefined}
        back={{ to: "/checklists", label: t("checklists.template.back", "Checklists") }}
        actions={actions}
      >
        <p className="checklists-meta">
          {tn("checklists.itemCount", itemCount, { one: "{n} item", other: "{n} items" })}
          {" · "}
          {isOwner ? t("checklists.template.ownerYou", "Owner: you") : t("checklists.template.sharedByShort", "Shared with you")}
          {waiting > 0 && (
            <span className="checklists-meta--pending">
              {" · "}
              {t("sync.status.savedLocally", "Saved on this device · {pending}", { pending: tn("sync.status.pending", waiting, { one: "{n} change waiting", other: "{n} changes waiting" }) })}
            </span>
          )}
        </p>
      </PageHeader>

      {created && (
        <div ref={createdRef} tabIndex={-1}>
          <Alert
            variant="success"
            title={t("checklists.created.title", "Checklist ready. Start now or add sections and notes.")}
            action={editable && <Button onClick={start}>{t("checklists.created.start", "Start now")}</Button>}
            onDismiss={() => setCreated(false)}
          />
        </div>
      )}
      {trashed && <Alert variant="warning">{t("checklists.template.inTrash", "This template is in the trash. The owner can restore it within 30 days.")}</Alert>}
      {!canManage && (
        <ReadOnlyNotice>
          {t("checklists.template.readOnly", "View only. You can browse and tick items in runs in progress. Starting runs and editing requires permission to manage checklists.")}
        </ReadOnlyNotice>
      )}
      {active.map((r) => (
        <Alert key={r.id} variant="info">
          <Link to={`/checklists/runs/${r.id}`}>{t("checklists.template.activeBannerShort", "In progress: \"{title}\"", { title: r.title })}</Link>
        </Alert>
      ))}
      {attention.map((entry) => (
        <Alert key={entry.id} variant="warning" onDismiss={() => checklists.dismissAttention(entry.id)}>
          {attentionText(entry, { t, state })}
        </Alert>
      ))}

      {groups.map(({ section, items }) => (
        <ItemGroup key={section.id} title={section.title} section={section} items={items} template={template} editable={editable} run={run} />
      ))}
      <ItemGroup title={t("checklists.section.untitled", "No section")} section={null} items={loose} template={template} editable={editable} run={run} showEmpty={groups.length === 0} />
      {editable && <AddSection template={template} lastPosition={groups.at(-1)?.section.position ?? null} run={run} />}

      {sharing && <ShareChecklistDialog template={template} onClose={() => setSharing(false)} />}
      <ConfirmDialog
        open={confirmTrash}
        title={t("checklists.trash.confirm.title", "Move \"{name}\" to the trash?", { name: template.title })}
        message={t("checklists.trash.confirm.bodyShort", "People you shared it with lose access. Runs in progress keep working. You can restore it within 30 days.")}
        confirmLabel={t("checklists.trash.confirm.submit", "Move to trash")}
        onConfirm={trash}
        onCancel={() => setConfirmTrash(false)}
      />
    </div>
  );
}

/** UX 1.8: online only; offline the button stays reachable with "Needs a connection" (aria-disabled). */
function ShareButton({ onClick }) {
  const { t } = useTranslation();
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return (
    <>
      <Button variant="secondary" aria-disabled={!online || undefined} aria-describedby={online ? undefined : "share-needs-online"} onClick={() => online && onClick()}>
        {t("checklists.template.share", "Share")}
      </Button>
      {!online && (
        <span id="share-needs-online" className="checklists-meta">
          {t("checklists.share.needsOnline", "Needs a connection")}
        </span>
      )}
    </>
  );
}

function ItemGroup({ title, section, items, template, editable, run, showEmpty = false }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { takeBack, state } = useChecklists();
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  const inputRef = useRef(null);
  if (!section && items.length === 0 && !showEmpty && !editable) return null;
  if (!section && items.length === 0 && !showEmpty) return null;
  const headingId = `section-${section?.id ?? "none"}`;

  const add = async (event) => {
    event.preventDefault();
    const lines = splitLines(text);
    if (!lines.length) return;
    const total = [...state.item.values()].filter((i) => i.templateId === template.id).length;
    const room = Math.max(0, LIMITS.items - total);
    const accepted = lines.slice(0, room).filter((line) => line.length <= LIMITS.itemText);
    if (accepted.length < lines.length && lines.some((line) => line.length > LIMITS.itemText)) {
      setError(t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max: LIMITS.itemText, count: Math.max(...lines.map((l) => l.length)) }));
      return;
    }
    setError(null);
    let last = items.at(-1)?.position ?? null;
    for (const line of accepted) {
      const position = rankBetween(last, null);
      last = position;
      await run(ops.createItem(template.id, { text: line, sectionId: section?.id ?? null, position }).input);
    }
    setText("");
    inputRef.current?.focus();
    if (accepted.length < lines.length) toast.warning(t("checklists.item.pastedPartial", "Added {added} of {total} items: a template can have at most 500.", { added: accepted.length, total: lines.length }));
  };

  const remove = async (item, index) => {
    const op = await run(ops.deleteItem(item), { delayMs: UNDO_MS });
    if (!op) return;
    const next = items[index + 1] ?? items[index - 1];
    requestAnimationFrame(() => (next ? document.getElementById(`item-${next.id}`) : inputRef.current)?.focus());
    toast.show({
      variant: "success",
      message: t("checklists.item.deleted", "Deleted \"{name}\".", { name: item.text }),
      action: {
        label: t("common.undo", "Undo"),
        onClick: async () => {
          if (await takeBack(op)) return;
          await run(ops.createItem(template.id, { text: item.text, sectionId: item.sectionId, position: item.position, required: item.required, note: item.note }).input);
        },
      },
    });
  };

  return (
    <section className="checklists-group" aria-labelledby={headingId}>
      <h2 id={headingId} className="checklists-group__title">
        {title} ({items.length})
      </h2>
      <ul className="checklists-items">
        {items.map((item, index) => (
          <TemplateItem key={item.id} item={item} editable={editable} run={run} onDelete={() => remove(item, index)} />
        ))}
      </ul>
      {editable && (
        <form className="checklists-add" onSubmit={add}>
          <Input
            ref={inputRef}
            aria-label={t("checklists.item.add", "Add item to \"{section}\"", { section: title })}
            placeholder={t("checklists.item.add", "Add item to \"{section}\"", { section: title })}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData?.getData("text") ?? "";
              if (pasted.includes("\n")) {
                e.preventDefault();
                setText(pasted);
              }
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${headingId}-error` : undefined}
          />
          <Button type="submit" variant="secondary">
            {t("common.add", "Add")}
          </Button>
          {error && (
            <p id={`${headingId}-error`} className="field__error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}

function TemplateItem({ item, editable, run, onDelete }) {
  const { t } = useTranslation();
  const { state } = useChecklists();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const pending = state.pending.get(item.id) ?? 0;

  const save = async (event) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || value.length > LIMITS.itemText) return;
    if (value !== item.text) await run(ops.updateItem(item, { text: value }));
    setEditing(false);
    requestAnimationFrame(() => document.getElementById(`item-${item.id}`)?.focus());
  };

  if (editing) {
    return (
      <li className="checklists-item checklists-item--editing">
        <form onSubmit={save} className="checklists-add">
          <Input
            autoFocus
            aria-label={t("checklists.item.text", "Item text")}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setText(item.text);
                setEditing(false);
              }
            }}
          />
          <Button type="submit">{t("common.save", "Save")}</Button>
          <Button variant="secondary" onClick={() => { setText(item.text); setEditing(false); }}>
            {t("common.cancel", "Cancel")}
          </Button>
        </form>
      </li>
    );
  }
  return (
    <li className="checklists-item">
      <span id={`item-${item.id}`} tabIndex={-1} className="checklists-item__text">
        {item.text}
        {item.required === false && <span className="checklists-meta"> {t("checklists.item.optional", "(optional)")}</span>}
        {pending > 0 && <span className="checklists-pending" title={t("sync.item.pending", "not synced")}>● <span className="visually-hidden">{t("sync.item.pending", "not synced")}</span></span>}
      </span>
      {item.note && <span className="checklists-item__note">{item.note}</span>}
      {editable && (
        <span className="checklists-item__actions">
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)} aria-label={t("checklists.item.edit", "Edit \"{name}\"", { name: item.text })}>
            {t("common.edit", "Edit")}
          </Button>
          <Button variant="ghost" size="sm" onClick={onDelete} aria-label={t("checklists.item.delete", "Delete \"{name}\"", { name: item.text })}>
            {t("common.delete", "Delete")}
          </Button>
        </span>
      )}
    </li>
  );
}

function AddSection({ template, lastPosition, run }) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const value = title.trim();
    if (!value || value.length > LIMITS.sectionTitle) return;
    await run(ops.createSection(template.id, value, rankBetween(lastPosition, null)).input);
    setTitle("");
  };
  return (
    <form className="checklists-add checklists-add--section" onSubmit={submit}>
      <Input aria-label={t("checklists.section.add", "Add section")} placeholder={t("checklists.section.add", "Add section")} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Button type="submit" variant="secondary">
        {t("checklists.section.add", "Add section")}
      </Button>
    </form>
  );
}

