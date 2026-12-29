import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { UNDO_MS, useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { LIMITS, groupedItems, ops, runsOf } from "../../checklists/model";
import { useSend } from "../../checklists/useSend";
import { useStartRun } from "../../checklists/useStartRun";
import { useTemplateEditor } from "../../checklists/useTemplateEditor";
import ChecklistEditor from "../../components/checklists/editor/ChecklistEditor";
import { useLineDraft } from "../../components/checklists/editor/EditorRow";
import { attentionText } from "../../components/checklists/attentionText";
import NoAccess from "../../components/checklists/NoAccess";
import ShareChecklistDialog from "../../components/checklists/ShareChecklistDialog";
import { Alert, Button, ConfirmDialog, EmptyState, Field, IconButton, Input, Menu, PageHeader, ReadOnlyNotice, useToast, ListSkeleton } from "../../components/ui";
import api from "../../api/api";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import "../../styles/checklists.css";

/** A saved list (narrow column): edited in place, start or continue, share, trash. */
export default function ChecklistTemplatePage() {
  useChecklistsPolling();
  const { templateId } = useParams();
  const checklists = useChecklists();
  const { user } = useAuth();
  const { t, tn } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const [sharing, setSharing] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const send = useSend();
  const startRun = useStartRun();
  const { state, ready, firstLoad, canManage, takeBack, syncNow, scope, isQueued } = checklists;
  const template = state.template.get(templateId);

  if (!ready || firstLoad) return <ListSkeleton label={t("checklists.loading.download", "Downloading checklists to this device…")} />;
  if (!template) {
    if (checklists.moduleLost) return <NoAccess />;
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
  const items = [...state.item.values()].filter((entry) => entry.templateId === template.id);
  const itemCount = items.length;
  const active = runsOf(state, template.id).filter((r) => r.status === "in_progress");
  const waiting = state.pendingRoot.get(template.id) ?? 0;
  const attention = checklists.attention.filter((a) => a.rootId === template.id);

  const start = () => startRun(state, template);

  const trash = async () => {
    setConfirmTrash(false);
    const op = await send(ops.trashTemplate(template), { delayMs: UNDO_MS });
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

  const menu = [
    ...(active.length > 0 && editable ? [{ id: "another", label: t("checklists.run.startAnother", "Start a second copy"), onSelect: start }] : []),
    ...(isOwner && !trashed
      ? [{ id: "trash", label: t("checklists.template.trash", "Move to trash…"), danger: true, onSelect: () => (template.shareCount > 0 || active.length > 0 ? setConfirmTrash(true) : trash()) }]
      : []),
  ];
  const menuLabel = t("checklists.template.actions", "Actions for checklist \"{name}\"", { name: template.title });
  const rowIds = new Set(editable ? items.map((entry) => entry.id) : []);

  const actions = (
    <>
      {active.length > 0 ? (
        <Link to={`/checklists/runs/${active[0].id}`} className="btn btn--primary btn--md">
          {t("checklists.run.continue", "Continue")}
        </Link>
      ) : (
        editable && <Button onClick={start}>{t("checklists.template.start", "Start")}</Button>
      )}
      {isOwner && !trashed && <ShareButton onClick={() => setSharing(true)} />}
      {menu.length > 0 && <Menu label={menuLabel} items={menu} trigger={({ ref, props }) => <IconButton ref={ref} icon="more" variant="ghost" size="md" label={menuLabel} {...props} />} />}
    </>
  );

  return (
    <div className="checklists-page checklists-page--narrow">
      <NoAccess />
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

      {trashed && <Alert variant="warning">{t("checklists.template.inTrash", "This template is in the trash. The owner can restore it within 30 days.")}</Alert>}
      {!canManage && (
        <ReadOnlyNotice>
          {t("checklists.template.readOnly", "View only. You can browse and tick items in runs in progress. Starting runs and editing requires permission to manage checklists.")}
        </ReadOnlyNotice>
      )}
      {active.slice(1).map((r) => (
        <Alert key={r.id} variant="info">
          <Link to={`/checklists/runs/${r.id}`}>{t("checklists.template.activeBannerShort", "In progress: \"{title}\"", { title: r.title })}</Link>
        </Alert>
      ))}
      {attention
        .filter((entry) => !rowIds.has(entry.entityId))
        .map((entry) => (
          <Alert key={entry.id} variant="warning" onDismiss={() => checklists.dismissAttention(entry.id)}>
            {attentionText(entry, { t, state })}
          </Alert>
        ))}

      {editable ? <TemplateEditor key={template.id} template={template} attention={attention} /> : <TemplateView template={template} />}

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

function TemplateEditor({ template, attention }) {
  const { state, dismissAttention } = useChecklists();
  const { t } = useTranslation();
  const send = useSend();
  const model = useTemplateEditor(template);
  const title = useLineDraft(template.title, async (next, base) => next.length <= LIMITS.title && (await send(ops.updateTemplate({ ...template, title: base }, { title: next }))) !== false);
  return (
    <>
      <Field label={t("checklists.quick.name", "List name")}>
        <Input
          maxLength={LIMITS.title}
          value={title.value}
          onChange={(e) => title.change(e.target.value)}
          onBlur={() => title.commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") title.commit();
            else if (e.key === "Escape") title.revert();
          }}
        />
      </Field>
      <ChecklistEditor model={model} attention={attention} attentionText={(entry) => attentionText(entry, { t, state })} onDismissAttention={dismissAttention} />
    </>
  );
}

/** Without the right to edit: the same rows as plain text. */
function TemplateView({ template }) {
  const { state } = useChecklists();
  const { t } = useTranslation();
  const { groups, loose } = groupedItems(state, template.id);
  const all = [{ key: "none", title: null, items: loose }, ...groups.map(({ section, items }) => ({ key: section.id, title: section.title, items }))];
  return all
    .filter((group) => group.items.length > 0 || group.title)
    .map((group) => (
      <section key={group.key} className="checklists-group" aria-label={group.title ?? t("checklists.create.items", "Items")}>
        {group.title && <h2 className="checklists-group__title">{group.title}</h2>}
        <ul className="checklists-card">
          {group.items.map((item) => (
            <li key={item.id} className="checklists-row checklists-row--view">
              <span className="checklists-run-item__text">{item.text}</span>
              {item.required === false && <span className="checklists-badge">{t("checklists.item.optional", "(optional)")}</span>}
              {item.note && <p className="checklists-note">{item.note}</p>}
            </li>
          ))}
        </ul>
      </section>
    ));
}
