import React from "react";
import { Link } from "react-router-dom";
import { useChecklistsPolling, useOptionalChecklists } from "../../checklists/ChecklistsContext";
import { progress, runItemsOf, runsInProgress } from "../../checklists/model";
import { countsOf, useRunsInProgressQuery } from "../../checklists/useRunsInProgress";
import { useTranslation } from "../../context/TranslationContext";
import DashboardTile from "../dashboard/DashboardTile";
import { ChecklistIcon } from "../icons/FeatureIcons";
import { CardSkeleton, EmptyState } from "../ui";

const SHOWN = 3;

/**
 * UX 1.1: dashboard tile "Checklists in progress" (up to 3 runs with progress). From the local copy when there is one
 * (then an incremental sync keeps it fresh); otherwise over REST, because the dashboard must not download the feed on
 * every load.
 */
export default function ChecklistsSummary({ frame }) {
  const { t } = useTranslation();
  const checklists = useOptionalChecklists();
  const ready = Boolean(checklists?.ready);
  const local = Boolean(checklists?.downloaded);
  useChecklistsPolling(local);
  const query = useRunsInProgressQuery(ready && !local);
  const tile = {
    frame,
    title: t("dashboard.tile.checklists.title", "Checklists in progress"),
    icon: <ChecklistIcon size={18} />,
    link: { to: "/checklists", label: t("dashboard.tile.checklists.all", "All checklists") },
  };

  if (!ready) {
    return (
      <DashboardTile {...tile}>
        <CardSkeleton lines={2} />
      </DashboardTile>
    );
  }
  if (local) {
    const runs = runsInProgress(checklists.state);
    return (
      <DashboardTile {...tile} count={runs.length}>
        <RunList runs={runs.slice(0, SHOWN).map((run) => ({ id: run.id, title: run.title, ...progress(runItemsOf(checklists.state, run.id)) }))} />
      </DashboardTile>
    );
  }
  return (
    <DashboardTile {...tile} count={query.data?.pagination?.total} query={query} loading={<CardSkeleton lines={2} />}>
      {() => <RunList runs={(query.data?.items ?? []).slice(0, SHOWN).map((run) => ({ id: run.id, title: run.title, ...countsOf(run) }))} />}
    </DashboardTile>
  );
}

function RunList({ runs }) {
  const { t } = useTranslation();
  if (runs.length === 0) return <EmptyState variant="compact" as="h3" title={t("dashboard.tile.checklists.empty", "Nothing in progress.")} />;
  return (
    <ul className="dash-list">
      {runs.map((run) => (
        <li key={run.id} className="dash-list__item">
          <Link to={`/checklists/runs/${run.id}`} className="dash-list__link">
            {run.title}
          </Link>
          <span className="dash-list__meta">
            <progress className="dash-progress" max={Math.max(1, run.total)} value={run.done} aria-hidden="true" />
            {t("checklists.run.progressShort", "Done {done} of {total}", { done: run.done, total: run.total })}
          </span>
        </li>
      ))}
    </ul>
  );
}
