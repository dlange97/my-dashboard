import React from "react";
import { Link } from "react-router-dom";
import { progress, runItemsOf } from "../../checklists/model";
import { useCalmPending } from "../../checklists/useCalm";
import { useTranslation } from "../../context/TranslationContext";
import ProgressBar from "./ProgressBar";

const TONES = ["primary", "success", "warning", "info"];

/** Stable decorative colour of a list. */
function toneOf(id) {
  let hash = 0;
  for (const char of String(id)) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  return TONES[hash % TONES.length];
}

export default function RunTile({ run, state }) {
  const { t, tn } = useTranslation();
  const p = progress(runItemsOf(state, run.id));
  const waiting = state.pending.get(run.id) ?? 0;
  const showWaiting = useCalmPending(waiting > 0);
  return (
    <li className={`checklists-tile checklists-tile--${toneOf(run.templateId ?? run.id)}`}>
      <Link to={`/checklists/runs/${run.id}`} className="checklists-tile__title">
        {run.title}
      </Link>
      <ProgressBar done={p.done} total={p.total} />
      <div className="checklists-tile__foot">
        <p className="checklists-meta">
          {t("checklists.run.countShort", "{done} of {total}", { done: p.done, total: p.total })}
          {p.total - p.done > 0 && ` · ${t("checklists.run.left", "{n} left", { n: p.total - p.done })}`}
          {showWaiting && waiting > 0 && <span className="checklists-meta--pending"> · {tn("sync.status.pending", waiting, { one: "{n} change waiting", other: "{n} changes waiting" })}</span>}
        </p>
        <Link to={`/checklists/runs/${run.id}`} className="btn btn--primary btn--md" aria-label={t("checklists.run.continueNamed", "Continue: {name}", { name: run.title })}>
          {t("checklists.run.continue", "Continue")}
        </Link>
      </div>
    </li>
  );
}
