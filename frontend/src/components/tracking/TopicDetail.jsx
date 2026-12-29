import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, ConfirmDialog, EmptyState, ListSkeleton, QueryBoundary, Segmented, useToast } from "../ui";
import { ERROR_CODES, formatWhen, isActiveRun, OUTCOMES, safeHref } from "../../utils/tracking";
import KeysNotice from "./KeysNotice";
import ResultCard from "./ResultCard";

const POLL_MS = 3000;

export default function TopicDetail({ topicId, instanceId, meta, canManage }) {
  const { t, locale } = useTranslation();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [view, setView] = useState("all");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const newest = useRef(null);

  const topicQuery = useQuery({
    queryKey: queryKeys.trackingTopic(instanceId, topicId),
    queryFn: () => api.getTrackingTopic(topicId, instanceId),
    refetchInterval: (query) => (isActiveRun(query.state.data?.lastRun) ? POLL_MS : false),
  });
  const run = topicQuery.data?.lastRun ?? null;
  const results = useQuery({
    // The state of the last run is part of the key: a finished check reloads the list.
    queryKey: queryKeys.trackingResults(instanceId, topicId, view, page, `${run?.id}:${run?.status}`),
    queryFn: () => api.getTrackingResults(topicId, { view, page }, instanceId),
    enabled: topicQuery.data !== undefined,
    placeholderData: keepPreviousData,
  });

  // "New" is counted per person and cleared when they leave the topic, not while they read it.
  if (results.data?.items.length) {
    const top = results.data.items.reduce((max, item) => (item.firstSeenAt > max ? item.firstSeenAt : max), "");
    if (!newest.current || top > newest.current) newest.current = top;
  }
  useEffect(
    () => () => {
      const upTo = newest.current;
      newest.current = null;
      if (upTo) {
        api
          .markTrackingSeen(topicId, upTo, instanceId)
          .then(() => client.invalidateQueries({ queryKey: queryKeys.tracking(instanceId) }))
          .catch(() => {});
      }
    },
    [topicId, instanceId, client],
  );

  const refresh = () => client.invalidateQueries({ queryKey: queryKeys.tracking(instanceId) });
  const fail = (error) =>
    toast.error(ERROR_CODES[error?.code] ? t(...ERROR_CODES[error.code]) : t("tracking.error.generic", "That did not work. Try again."));
  const act = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const setState = async (item, state) => {
    await act(() => api.updateTrackingResult(item.id, state, instanceId));
    if (state === "hidden") {
      toast.show({
        message: t("tracking.hidden.toast", "Result hidden."),
        action: { label: t("common.undo", "Undo"), onClick: () => act(() => api.updateTrackingResult(item.id, item.state, instanceId)) },
      });
    }
  };

  const remove = () =>
    act(async () => {
      setConfirmDelete(false);
      newest.current = null;
      await api.deleteTrackingTopic(topicId, instanceId);
      navigate("/tracking");
    });

  const nextKey = meta?.providers.find((p) => p.state === "ready");

  return (
    <QueryBoundary query={topicQuery} loading={<ListSkeleton rows={4} />}>
      {(topic) => {
        const counts = results.data?.counts;
        const active = isActiveRun(run);
        const suggestions = run?.searchSuggestionsHtml;
        return (
          <section className="tracking-detail" aria-labelledby="tracking-topic-title">
            <Link className="tracking-back" to="/tracking">
              <span aria-hidden="true">←</span> {t("tracking.backToList", "All topics")}
            </Link>
            <h2 id="tracking-topic-title" className="tracking-detail__title">{topic.name}</h2>
            <p className="tracking-card__meta">
              {t("tracking.lastRun", "Last checked: {when}", { when: formatWhen(locale, topic.lastRunAt) })}
              {topic.schedule !== "manual" && ` · ${t("tracking.nextRun", "next: {when}", { when: formatWhen(locale, topic.nextRunAt) })}`}
            </p>

            {canManage && (
              <div className="tracking-actions">
                <Button onClick={() => act(() => api.runTrackingTopic(topicId, instanceId))} loading={busy} disabled={active || !meta?.enabled || !nextKey}>
                  {t("tracking.run", "Check now")}
                </Button>
                <Button variant="secondary" onClick={() => navigate(`/tracking/${topicId}/edit`)}>
                  {t("common.edit", "Edit")}
                </Button>
                <Button variant="danger-ghost" onClick={() => setConfirmDelete(true)}>
                  {t("common.delete", "Delete")}
                </Button>
              </div>
            )}
            {canManage && nextKey && (
              <p className="tracking-card__meta">
                {nextKey.paid
                  ? t("tracking.nextKey.paid", "Will use the paid key: {name}", { name: nextKey.label })
                  : t("tracking.nextKey.free", "Will use the free key: {name}", { name: nextKey.label })}
              </p>
            )}

            <KeysNotice meta={meta} />
            {topic.pausedReason && (
              <Alert variant="warning">{t("tracking.paused", "Automatic checks are paused after errors. Edit the topic and save to resume.")}</Alert>
            )}
            {active && (
              <p role="status" className="tracking-running">
                {t("tracking.running", "Searching the web… You can leave, the result will be saved.")}
              </p>
            )}
            {run?.status === "failed" && (
              <Alert variant="error" live="polite" title={t("tracking.runFailed", "The last check failed. Earlier results are unchanged.")}>
                {run.errorCode === "all_providers_exhausted" && (
                  <p>{t("tracking.exhausted", "All keys have reached their limits or are unavailable.")}</p>
                )}
                <ul className="tracking-reasons">
                  {run.attempts.map((a) => (
                    <li key={a.provider}>
                      <strong>{meta?.providers.find((p) => p.provider === a.provider)?.label ?? a.provider}</strong>: {t(...(OUTCOMES[a.outcome] ?? OUTCOMES.no_result))}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            <Segmented
              label={t("tracking.view", "Which results")}
              value={view}
              onChange={(value) => {
                setView(value);
                setPage(1);
              }}
              options={[
                { value: "new", label: t("tracking.tab.new", "New"), count: counts?.new },
                { value: "all", label: t("tracking.tab.all", "All"), count: counts?.all },
                { value: "saved", label: t("tracking.tab.saved", "Saved"), count: counts?.saved },
                { value: "hidden", label: t("tracking.tab.hidden", "Hidden"), count: counts?.hidden },
              ]}
            />
            <p className="tracking-disclaimer">
              {t("tracking.disclaimer", "Hints read automatically. Check price and availability at the source. The list is not complete. Never pay a deposit without verifying the offer.")}
            </p>

            <QueryBoundary query={results} loading={<ListSkeleton rows={3} />}>
              {(data) => (
                <>
                  {data.items.length === 0 ? (
                    <EmptyState
                      variant="compact"
                      as="h3"
                      title={view === "new" ? t("tracking.noNew", "Nothing new since last time") : t("tracking.noResults", "No results here yet")}
                      body={run?.status === "succeeded" && run.rejectedCount > 0 ? t("tracking.rejected", "Skipped {count} without a trustworthy source or outside the filters.", { count: run.rejectedCount }) : " "}
                    />
                  ) : (
                    <ul className="tracking-list">
                      {data.items.map((item) => (
                        <ResultCard key={item.id} item={item} type={topic.type} canManage={canManage} onState={setState} />
                      ))}
                    </ul>
                  )}
                  {data.total > data.perPage && (
                    <div className="tracking-actions">
                      <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>{t("common.previous", "Previous")}</Button>
                      <Button variant="secondary" disabled={page * data.perPage >= data.total} onClick={() => setPage(page + 1)}>{t("common.next", "Next")}</Button>
                    </div>
                  )}
                  {data.listPages.length > 0 && (
                    <details className="tracking-pages">
                      <summary>{t("tracking.listPages", "Pages with many offers ({count})", { count: data.listPages.length })}</summary>
                      <ul>
                        {data.listPages.map((p) => (
                          <li key={p.id}>
                            {safeHref(p.url) && (
                              <a className="tracking-card__source" href={p.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">
                                {p.domain}: {p.title}
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </QueryBoundary>

            {suggestions && (
              <div className="tracking-suggestions">
                <p className="tracking-card__meta">{t("tracking.google", "Results found with Google Search. Related searches:")}</p>
                {/* Google's own markup, shown as required: no scripts, no access to the app. */}
                <iframe
                  title={t("tracking.google.frame", "Google Search suggestions")}
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  referrerPolicy="no-referrer"
                  srcDoc={`<base target="_blank">${suggestions}`}
                />
              </div>
            )}

            <ConfirmDialog
              open={confirmDelete}
              title={t("tracking.delete.title", "Delete this topic?")}
              message={t("tracking.delete.body", "Its results disappear for everyone.")}
              confirmLabel={t("common.delete", "Delete")}
              cancelLabel={t("common.cancel", "Cancel")}
              onCancel={() => setConfirmDelete(false)}
              onConfirm={remove}
            />
          </section>
        );
      }}
    </QueryBoundary>
  );
}
