import React from "react";
import { Link } from "react-router-dom";
import { Badge } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { formatArea, formatPrice, formatWhen, isActiveRun } from "../../utils/tracking";

/** One topic of the overview. `peek`: up to 3 new results; showing them does not mark them as seen. */
export default function TopicCard({ topic, peek = [], enabled = true }) {
  const { t, locale } = useTranslation();
  const run = topic.lastRun;
  let last = t("tracking.lastRun", "Last checked: {when}", { when: formatWhen(locale, topic.lastRunAt) });
  if (isActiveRun(run)) last = t("tracking.searching", "Searching…");
  else if (run?.status === "failed") last = `⚠ ${t("tracking.lastFailed", "The last check failed, {when}", { when: formatWhen(locale, run.finishedAt) })}`;
  else if (run) last = t("tracking.lastResult", "Checked {when}: {found} found, {new} new", { when: formatWhen(locale, run.finishedAt), found: run.foundCount, new: run.newCount });

  return (
    <li className="tracking-card tracking-topic">
      <div className="tracking-card__top">
        <h2 className="tracking-card__title"><Link to={`/tracking/${topic.id}`}>{topic.name}</Link></h2>
        {topic.newCount > 0 && <Badge variant="primary">{t("tracking.newCount", "{count} new", { count: topic.newCount })}</Badge>}
        {topic.priceChangeCount > 0 && <Badge>{t("tracking.priceChanges", "Price changes: {count}", { count: topic.priceChangeCount })}</Badge>}
        {topic.pausedReason && <Badge variant="warning">{t("tracking.pausedBadge", "Paused")}</Badge>}
      </div>
      <p className="tracking-card__meta">{last}</p>
      {peek.length > 0 && (
        <ul className="tracking-peek">
          {peek.map((item) => (
            <li key={item.id}>
              {[item.price && formatPrice(locale, item.price, item.currency), item.areaM2 && formatArea(locale, item.areaM2), item.title].filter(Boolean).join(" · ")}
            </li>
          ))}
        </ul>
      )}
      <p className="tracking-card__meta">
        {topic.pausedReason && t("tracking.paused", "Automatic checks are paused after errors. Edit the topic and save to resume.")}
        {!topic.pausedReason && !enabled && topic.schedule !== "manual" && t("tracking.waiting", "The schedule waits until tracking is switched on")}
        {!topic.pausedReason && (enabled || topic.schedule === "manual") &&
          t(`tracking.schedule.${topic.schedule}`, topic.schedule) + (topic.nextRunAt ? `, ${t("tracking.nextRun", "next: {when}", { when: formatWhen(locale, topic.nextRunAt) })}` : "")}
      </p>
    </li>
  );
}
