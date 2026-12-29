import React, { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useTranslation } from "../../context/TranslationContext";
import { Badge, Button, Dialog, ListSkeleton, QueryBoundary } from "../ui";
import { formatWhen } from "../../utils/tracking";
import { RunReasons } from "./RunStatus";

const STATUS = {
  queued: ["tracking.runs.queued", "waiting"],
  running: ["tracking.runs.running", "in progress"],
  succeeded: ["tracking.runs.succeeded", "done"],
  failed: ["tracking.runs.failed", "failed"],
};
const VARIANTS = { succeeded: "success", failed: "danger" };

/** History of the checks of a topic, 20 on a page. */
export default function RunsDialog({ topicId, instanceId, meta, run, onClose }) {
  const { t, locale } = useTranslation();
  const [page, setPage] = useState(1);
  const runs = useQuery({
    queryKey: queryKeys.trackingRuns(instanceId, topicId, page, `${run?.id}:${run?.status}`),
    queryFn: () => api.getTrackingRuns(topicId, { page }, instanceId),
    placeholderData: keepPreviousData,
  });

  return (
    <Dialog open onClose={onClose} title={t("tracking.runs.title", "Check history")}>
      <QueryBoundary query={runs} loading={<ListSkeleton rows={4} />}>
        {(data) => (
          <>
            {data.items.length === 0 && <p>{t("tracking.runs.empty", "No checks yet.")}</p>}
            <ol className="tracking-list">
              {data.items.map((item) => (
                <li key={item.id} className="tracking-run">
                  <div className="tracking-card__top">
                    <strong>{formatWhen(locale, item.createdAt)}</strong>
                    <Badge variant={VARIANTS[item.status]}>{t(...STATUS[item.status])}</Badge>
                    <span className="tracking-card__meta">
                      {item.trigger === "manual" ? t("tracking.runs.manual", "by hand") : t("tracking.runs.scheduled", "automatic")}
                    </span>
                  </div>
                  {item.status === "succeeded" && (
                    <p className="tracking-card__meta">
                      {t("tracking.runs.counts", "found: {found}, new: {new}, skipped: {skipped}", { found: item.foundCount, new: item.newCount, skipped: item.rejectedCount })}
                      {item.costUsd > 0 && ` · ${t("tracking.runs.cost", "cost: {cost} USD", { cost: new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(item.costUsd) })}`}
                    </p>
                  )}
                  <div className="tracking-card__meta"><RunReasons run={item} meta={meta} /></div>
                </li>
              ))}
            </ol>
            {data.total > data.perPage && (
              <div className="tracking-actions">
                <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>{t("common.previous", "Previous")}</Button>
                <Button variant="secondary" disabled={page * data.perPage >= data.total} onClick={() => setPage(page + 1)}>{t("common.next", "Next")}</Button>
              </div>
            )}
          </>
        )}
      </QueryBoundary>
    </Dialog>
  );
}
