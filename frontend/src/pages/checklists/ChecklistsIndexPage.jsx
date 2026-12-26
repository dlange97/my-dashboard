import React, { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { LIMITS, groupedItems, lastRunOf, ops, progress, runItemsOf, runsInProgress, splitLines, templates as allTemplates } from "../../checklists/model";
import { participantName } from "../../checklists/people";
import OfflineWorkCard from "../../components/offline/OfflineWorkCard";
import { Alert, Button, Dialog, EmptyState, Field, Input, ListSkeleton, PageHeader, Segmented, Textarea, useToast } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import "../../styles/checklists.css";

const FILTERS = ["all", "mine", "shared"];

/** UX 1.3: runs in progress first (the most common task), then templates with local filters (work offline). */
export default function ChecklistsIndexPage() {
  useChecklistsPolling();
  const checklists = useChecklists();
  const { user } = useAuth();
  const { t, tn } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const filter = FILTERS.includes(params.get("filter")) ? params.get("filter") : "all";
  const query = params.get("q") ?? "";
  const { state, ready, canManage } = checklists;

  const inProgress = runsInProgress(state);
  const list = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return allTemplates(state)
      .filter((tpl) => (filter === "mine" ? tpl.ownerUserId === user?.id : filter === "shared" ? tpl.ownerUserId !== user?.id : true))
      .filter((tpl) => !needle || String(tpl.title).toLocaleLowerCase().includes(needle))
      .sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || String(a.title).localeCompare(String(b.title)));
  }, [state, filter, query, user?.id]);

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const total = allTemplates(state).length;
  const newButton = canManage && <Button onClick={() => setCreating(true)}>{t("checklists.new", "New checklist")}</Button>;

  return (
    <div className="checklists-page">
      <PageHeader
        title={t("checklists.title", "Checklists")}
        description={t("checklists.subtitle", "Reusable lists for packing, inspections, closing up the house.")}
        actions={newButton}
      />
      <OfflineWorkCard userId={user?.id ?? null} eligible />

      {!ready ? (
        <ListSkeleton label={t("checklists.loading.download", "Downloading checklists to this device…")} />
      ) : (
        <>
          {inProgress.length > 0 && (
            <section aria-labelledby="checklists-in-progress" className="checklists-section">
              <h2 id="checklists-in-progress" className="checklists-section__title">
                {t("checklists.inProgress.title", "In progress")} ({inProgress.length})
              </h2>
              <ul className="checklists-runs">
                {inProgress.map((run) => {
                  const p = progress(runItemsOf(state, run.id));
                  const waiting = state.pending.get(run.id) ?? 0;
                  return (
                    <li key={run.id} className="checklists-run-card card">
                      <Link to={`/checklists/runs/${run.id}`} className="checklists-run-card__link">
                        {run.title}
                      </Link>
                      <p className="checklists-meta">{t("checklists.run.fromTemplate", "from template {name}", { name: run.templateTitle })}</p>
                      <p className="checklists-meta">
                        {t("checklists.run.progressShort", "Done {done} of {total}", { done: p.done, total: p.total })}
                        {p.missing.length > 0 && ` · ${t("checklists.run.missingShort", "{n} required left", { n: p.missing.length })}`}
                      </p>
                      {waiting > 0 && <p className="checklists-meta checklists-meta--pending">{tn("sync.status.pending", waiting, { one: "{n} change waiting", other: "{n} changes waiting" })}</p>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section aria-labelledby="checklists-templates" className="checklists-section">
            <h2 id="checklists-templates" className="checklists-section__title">
              {t("checklists.templates.title", "Templates")}
            </h2>
            {total === 0 ? (
              <EmptyState
                title={t("checklists.empty.title", "No checklists yet")}
                body={
                  canManage
                    ? t("checklists.empty.body", "Create a list once, e.g. packing for a trip, and reuse it. Every run is saved in history.")
                    : t("checklists.empty.readOnly", "No one has shared a checklist with you yet.")
                }
                action={newButton}
              />
            ) : (
              <>
                <div className="checklists-toolbar">
                  <Segmented
                    label={t("checklists.filter.label", "Show")}
                    value={filter}
                    onChange={(value) => setParam("filter", value)}
                    options={[
                      { value: "all", label: t("checklists.filter.all", "All") },
                      { value: "mine", label: t("checklists.filter.mine", "Mine") },
                      { value: "shared", label: t("checklists.filter.shared", "Shared with me") },
                    ]}
                  />
                  <Input
                    type="search"
                    aria-label={t("checklists.search", "Search checklists")}
                    placeholder={t("checklists.search", "Search checklists")}
                    value={query}
                    onChange={(event) => setParam("q", event.target.value)}
                  />
                </div>
                {list.length === 0 ? (
                  <EmptyState variant="filtered" onClearFilters={() => setParams({}, { replace: true })} />
                ) : (
                  <ul className="checklists-templates">
                    {list.map((tpl) => (
                      <TemplateRow key={tpl.id} template={tpl} state={state} me={user?.id} />
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
          <p className="checklists-footer">
            <Link to="/checklists/trash">{t("checklists.trash.link", "Trash")}</Link>
          </p>
        </>
      )}
      <NewChecklistDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function TemplateRow({ template, state, me }) {
  const { t, tn } = useTranslation();
  const { groups, loose } = groupedItems(state, template.id);
  const itemCount = groups.reduce((n, g) => n + g.items.length, 0) + loose.length;
  const last = lastRunOf(state, template.id);
  const waiting = state.pendingRoot.get(template.id) ?? 0;
  const owner = template.participants?.find?.((p) => p.userId === template.ownerUserId);
  return (
    <li className="checklists-template card">
      <Link to={`/checklists/${template.id}`} className="checklists-template__link">
        {template.title}
      </Link>
      <p className="checklists-meta">
        {tn("checklists.itemCount", itemCount, { one: "{n} item", other: "{n} items" })}
        {groups.length > 0 && ` · ${tn("checklists.sectionCount", groups.length, { one: "{n} section", other: "{n} sections" })}`}
        {" · "}
        {last
          ? t("checklists.lastRun", "Last run: {date}, {status}", {
              date: last.startedAt ? new Date(last.startedAt).toLocaleDateString() : "—",
              status: t(`checklists.status.${last.status}`, last.status),
            })
          : t("checklists.neverRun", "Not used yet")}
      </p>
      {template.ownerUserId !== me && (
        <p className="checklists-meta">{t("checklists.sharedBy", "From: {name}", { name: participantName(owner, { t }) })}</p>
      )}
      {template.ownerUserId === me && template.shareCount > 0 && (
        <p className="checklists-meta">{tn("checklists.sharedWith", template.shareCount, { one: "Shared with {n} person", other: "Shared with {n} people" })}</p>
      )}
      {waiting > 0 && <p className="checklists-meta checklists-meta--pending">{tn("sync.status.pending", waiting, { one: "{n} change waiting", other: "{n} changes waiting" })}</p>}
    </li>
  );
}

/** UX 1.10: name + one item per line; works offline (client ids). */
export function NewChecklistDialog({ open, onClose }) {
  const { enqueue, isQueueLimit } = useChecklists();
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [items, setItems] = useState("");
  const [errors, setErrors] = useState({});

  const reset = () => {
    setTitle("");
    setDescription("");
    setItems("");
    setErrors({});
  };

  const submit = async (event) => {
    event.preventDefault();
    const lines = splitLines(items);
    const next = {};
    if (!title.trim()) next.title = t("checklists.create.error.name", "Enter a name.");
    else if (title.trim().length > LIMITS.title) next.title = t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max: LIMITS.title, count: title.trim().length });
    if (!lines.length) next.items = t("checklists.create.error.items", "Add at least one item.");
    else if (lines.length > LIMITS.items) next.items = t("checklists.create.error.tooMany", "A checklist can have at most {max} items.", { max: LIMITS.items });
    else if (lines.some((line) => line.length > LIMITS.itemText)) next.items = t("checklists.create.error.itemTooLong", "Each item can have up to {max} characters.", { max: LIMITS.itemText });
    if (description.trim().length > LIMITS.description) next.description = t("checklists.errors.tooLong", "Up to {max} characters ({count} now).", { max: LIMITS.description, count: description.trim().length });
    setErrors(next);
    if (Object.keys(next).length) return;
    const { id, input } = ops.createTemplate({ title: title.trim(), description: description.trim(), lines });
    try {
      await enqueue(input);
    } catch (error) {
      toast.error(isQueueLimit(error) ? t("sync.queueLimit", "You've reached 5,000 unsaved changes on this device. Connect to save them. Browsing still works.") : t("checklists.errors.generic", "This change wasn't saved."));
      return;
    }
    reset();
    onClose();
    navigate(`/checklists/${id}`, { state: { created: true } });
  };

  const hasErrors = Object.keys(errors).length > 0;
  return (
    <Dialog
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title={t("checklists.create.title", "New checklist")}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={() => { reset(); onClose(); }}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" form="new-checklist-form">
            {t("checklists.create.submit", "Create")}
          </Button>
        </>
      }
    >
      <form id="new-checklist-form" onSubmit={submit} noValidate className="checklists-form">
        {hasErrors && (
          <Alert variant="danger" live="assertive">
            {t("form.errorSummary", "Fix the highlighted fields.")}
          </Alert>
        )}
        <Field label={t("checklists.create.name", "Name")} error={errors.title} required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={LIMITS.title + 50} />
        </Field>
        <Field label={t("checklists.create.description", "Description")} error={errors.description} optional>
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
        </Field>
        <Field
          label={t("checklists.create.items", "Items")}
          hint={t("checklists.create.itemsHint", "One item per line. You can add sections, notes and order later.")}
          error={errors.items}
          required
        >
          <Textarea value={items} onChange={(e) => setItems(e.target.value)} rows={6} />
        </Field>
      </form>
    </Dialog>
  );
}
