import React, { useCallback, useEffect, useRef, useState } from "react";
import api from "../../api/api";
import { useChecklists } from "../../checklists/ChecklistsContext";
import { Button, EmptyState, ErrorState, ListSkeleton, PageHeader, Tabs, useToast } from "../../components/ui";
import { useTranslation } from "../../context/TranslationContext";
import "../../styles/checklists.css";

const DAY = 24 * 60 * 60 * 1000;
const asItems = (response) => (Array.isArray(response) ? response : Array.isArray(response?.items) ? response.items : []);

/** UX 1.9: trash (templates | runs), online only (C0 4.1), restore by the owner / the person who started the run. */
export default function ChecklistTrashPage({ client = api }) {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const { syncNow, scope, canManage } = useChecklists();
  const instanceId = scope?.instanceId;
  const instanceRef = useRef(instanceId);
  instanceRef.current = instanceId;
  const [tab, setTab] = useState("templates");
  const [data, setData] = useState({ templates: [], runs: [], loading: true, loaded: false, error: null, instanceId: null });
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

  // L0: the skeleton only before the first answer of this instance; a reload (back online, retry)
  // keeps the list on screen while it runs. L0W-06: a failed reload (403 above all) drops the list and
  // shows the error: nothing stays on screen the server no longer confirms.
  const load = useCallback(async () => {
    setData((d) => (d.loaded && d.instanceId === instanceId ? d : { templates: [], runs: [], loading: true, loaded: false, error: null, instanceId }));
    try {
      const [templates, runs] = await Promise.all([client.getChecklistTemplateTrash({}, instanceId), client.getChecklistRunTrash({}, instanceId)]);
      if (instanceRef.current !== instanceId) return; // answer for an instance that is no longer active
      setData({ templates: asItems(templates), runs: asItems(runs), loading: false, loaded: true, error: null, instanceId });
    } catch (error) {
      if (instanceRef.current !== instanceId) return;
      setData({ templates: [], runs: [], loading: false, loaded: false, error, instanceId });
    }
  }, [client, instanceId]);

  useEffect(() => {
    if (online) load();
  }, [online, load]);

  const restore = async (kind, entry) => {
    if (!canManage) return;
    try {
      await (kind === "templates" ? client.restoreChecklistTemplate(entry.id, instanceId) : client.restoreChecklistRun(entry.id, instanceId));
      toast.success(t("checklists.trash.restored", "Restored \"{name}\".", { name: entry.title }));
      setData((d) => ({ ...d, [kind]: d[kind].filter((e) => e.id !== entry.id) }));
      syncNow().catch(() => {});
    } catch {
      toast.error(t("checklists.trash.restoreError", "Couldn't restore \"{name}\".", { name: entry.title }));
    }
  };

  const format = (iso) => (iso ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(iso)) : "—");
  const daysLeft = (iso) => (iso ? Math.max(0, 30 - Math.floor((Date.now() - Date.parse(iso)) / DAY)) : 30);
  const current = data.instanceId === instanceId;
  const list = !current ? [] : tab === "templates" ? data.templates : data.runs;

  let body;
  if (!online) body = <EmptyState title={t("checklists.trash.offline", "The trash is available when you're online.")} />;
  else if (data.loading || !current) body = <ListSkeleton />;
  else if (data.error) body = <ErrorState error={data.error} onRetry={load} />;
  else if (list.length === 0) body = <EmptyState variant="compact" title={t("checklists.trash.empty", "The trash is empty.")} />;
  else
    body = (
      <ul className="checklists-templates">
        {list.map((entry) => (
          <li key={entry.id} className="checklists-template card">
            <span className="checklists-template__link">{entry.title}</span>
            <p className="checklists-meta">
              {t("checklists.trash.deletedAt", "deleted {date} · permanently deleted in {days} days", { date: format(entry.deletedAt), days: daysLeft(entry.deletedAt) })}
              {tab === "runs" && entry.templateTitle && ` · ${t("checklists.run.fromTemplate", "from template {name}", { name: entry.templateTitle })}`}
            </p>
            {/* F7b3-06: restoring needs checklists.manage (the server checks it too) */}
            {canManage && (
            <Button variant="secondary" size="sm" onClick={() => restore(tab, entry)} aria-label={`${t("checklists.trash.restore", "Restore")}: ${entry.title}`}>
              {t("checklists.trash.restore", "Restore")}
            </Button>
            )}
          </li>
        ))}
      </ul>
    );

  return (
    <div className="checklists-page">
      <PageHeader
        title={t("checklists.trash.title", "Checklist trash")}
        description={t("checklists.trash.body", "Items in the trash are permanently deleted after 30 days.")}
        back={{ to: "/checklists", label: t("checklists.template.back", "Checklists") }}
      />
      <Tabs
        label={t("checklists.trash.title", "Checklist trash")}
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "templates", label: t("checklists.trash.tab.templates", "Templates ({n})", { n: data.templates.length }), panel: body },
          { id: "runs", label: t("checklists.trash.tab.runs", "Runs ({n})", { n: data.runs.length }), panel: body },
        ]}
      />
    </div>
  );
}
