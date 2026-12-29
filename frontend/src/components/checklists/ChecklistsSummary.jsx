import React from "react";
import { Link } from "react-router-dom";
import { useOptionalChecklists } from "../../checklists/ChecklistsContext";
import { progress, runItemsOf, runsInProgress } from "../../checklists/model";
import { useTranslation } from "../../context/TranslationContext";
import DashboardTile from "../dashboard/DashboardTile";
import { ChecklistIcon } from "../icons/FeatureIcons";
import { CardSkeleton, EmptyState } from "../ui";

const SHOWN = 3;

/** UX 1.1: dashboard tile "Checklists in progress" (up to 3 runs with progress), from the local copy. */
export default function ChecklistsSummary({ frame }) {
  const { t } = useTranslation();
  const checklists = useOptionalChecklists();
  const runs = checklists ? runsInProgress(checklists.state) : [];
  return (
    <DashboardTile
      frame={frame}
      title={t("dashboard.tile.checklists.title", "Checklists in progress")}
      icon={<ChecklistIcon size={18} />}
      count={checklists?.ready ? runs.length : undefined}
      link={{ to: "/checklists", label: t("dashboard.tile.checklists.all", "All checklists") }}
    >
      {!checklists?.ready ? (
        <CardSkeleton lines={2} />
      ) : runs.length === 0 ? (
        <EmptyState variant="compact" as="h3" title={t("dashboard.tile.checklists.empty", "Nothing in progress.")} />
      ) : (
        <ul className="dash-list">
          {runs.slice(0, SHOWN).map((run) => {
            const p = progress(runItemsOf(checklists.state, run.id));
            return (
              <li key={run.id} className="dash-list__item">
                <Link to={`/checklists/runs/${run.id}`} className="dash-list__link">
                  {run.title}
                </Link>
                <span className="dash-list__meta">
                  <progress className="dash-progress" max={Math.max(1, p.total)} value={p.done} aria-hidden="true" />
                  {t("checklists.run.progressShort", "Done {done} of {total}", { done: p.done, total: p.total })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </DashboardTile>
  );
}
