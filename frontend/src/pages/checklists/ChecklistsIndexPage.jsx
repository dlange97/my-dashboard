import React, { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useChecklists, useChecklistsPolling } from "../../checklists/ChecklistsContext";
import { runsInProgress, templates as allTemplates } from "../../checklists/model";
import { useQuickComposer } from "../../checklists/useQuickComposer";
import { useStartRun } from "../../checklists/useStartRun";
import NoAccess from "../../components/checklists/NoAccess";
import QuickComposer from "../../components/checklists/QuickComposer";
import RunTile from "../../components/checklists/RunTile";
import StarterChips from "../../components/checklists/StarterChips";
import TemplateRow from "../../components/checklists/TemplateRow";
import OfflineWorkCard from "../../components/offline/OfflineWorkCard";
import { Alert, Button, EmptyState, Input, ListSkeleton, PageHeader, Segmented } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import "../../styles/checklists.css";

const FILTERS = ["all", "mine", "shared"];
/** Search and filter only once the list no longer fits a glance. */
const TOOLBAR_FROM = 9;

/** Start screen: new list in place, runs in progress, my lists with one-click start, ready-made lists. */
export default function ChecklistsIndexPage() {
  useChecklistsPolling();
  const { ready, firstLoad } = useChecklists();
  const { user } = useAuth();
  const { t } = useTranslation();
  return (
    <div className="checklists-page">
      <PageHeader title={t("checklists.title", "Checklists")} actions={<Link to="/checklists/trash" className="btn btn--ghost btn--md">{t("checklists.trash.link", "Trash")}</Link>} />
      {ready && !firstLoad ? <StartScreen me={user?.id} /> : <ListSkeleton label={t("checklists.loading.download", "Downloading checklists to this device…")} />}
      <OfflineWorkCard userId={user?.id ?? null} eligible compact />
    </div>
  );
}

function StartScreen({ me }) {
  const { state, canManage, moduleLost, loadFailed, syncNow } = useChecklists();
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const composer = useQuickComposer(me);
  const startRun = useStartRun();
  const total = allTemplates(state).length;
  const toolbar = total >= TOOLBAR_FROM;
  const filter = toolbar && FILTERS.includes(params.get("filter")) ? params.get("filter") : "all";
  const query = toolbar ? (params.get("q") ?? "") : "";
  const inProgress = runsInProgress(state);
  const list = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return allTemplates(state)
      .filter((tpl) => (filter === "mine" ? tpl.ownerUserId === me : filter === "shared" ? tpl.ownerUserId !== me : true))
      .filter((tpl) => !needle || String(tpl.title).toLocaleLowerCase().includes(needle))
      .sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || String(a.title).localeCompare(String(b.title)));
  }, [state, filter, query, me]);

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const pickStarter = (preset) => {
    composer.begin(preset);
    window.scrollTo?.({ top: 0 });
  };

  // no access: never "no lists yet"; an open composer stays with what was typed
  if (moduleLost) {
    return (
      <>
        <NoAccess />
        {composer.open && <QuickComposer composer={composer} />}
      </>
    );
  }

  return (
    <>
      {canManage && <QuickComposer composer={composer} />}

      {inProgress.length > 0 && (
        <section aria-labelledby="checklists-in-progress" className="checklists-section">
          <h2 id="checklists-in-progress" className="checklists-section__title">
            {t("checklists.inProgress.title", "In progress")}
          </h2>
          <ul className="checklists-tiles">
            {inProgress.map((run) => (
              <RunTile key={run.id} run={run} state={state} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="checklists-templates" className="checklists-section">
        <h2 id="checklists-templates" className="checklists-section__title">
          {t("checklists.templates.title", "My lists")}
        </h2>
        {total === 0 ? (
          <div className="checklists-empty">
            {loadFailed ? (
              <Alert variant="warning" live="polite" title={t("checklists.loadFailed.title", "Your checklists could not be loaded")}>
                <p>{t("checklists.loadFailed.body", "They are safe on the server. Try again in a moment.")}</p>
                <Button variant="secondary" size="sm" onClick={() => syncNow()}>{t("common.retry", "Try again")}</Button>
              </Alert>
            ) : (
              <EmptyState
                as="h3"
                title={t("checklists.empty.title", "No checklists yet")}
                body={canManage ? t("checklists.empty.body", "Save once, start with one click. Begin with a ready-made list or from scratch.") : t("checklists.empty.readOnly", "No one has shared a checklist with you yet.")}
                action={canManage && !composer.open && <Button onClick={() => composer.begin()}>{t("checklists.new", "New checklist")}</Button>}
              />
            )}
          </div>
        ) : (
          <>
            {toolbar && (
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
                <Input type="search" aria-label={t("checklists.search", "Search checklists")} placeholder={t("checklists.search", "Search checklists")} value={query} onChange={(event) => setParam("q", event.target.value)} />
              </div>
            )}
            {list.length === 0 ? (
              <EmptyState variant="filtered" onClearFilters={() => setParams({}, { replace: true })} />
            ) : (
              <ul className="checklists-card">
                {list.map((tpl) => (
                  <TemplateRow key={tpl.id} template={tpl} state={state} me={me} canManage={canManage} onStart={(template) => startRun(state, template)} />
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {canManage && (
        <section aria-labelledby="checklists-starters" className="checklists-section">
          <h2 id="checklists-starters" className="checklists-section__title">
            {t("checklists.starters.title", "Ready-made lists")}
          </h2>
          <StarterChips onPick={pickStarter} />
        </section>
      )}
    </>
  );
}
