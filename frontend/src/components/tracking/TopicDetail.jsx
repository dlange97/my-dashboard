import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, ConfirmDialog, IconButton, ListSkeleton, Menu, PageHeader, QueryBoundary, useToast } from "../ui";
import { criteriaSummary, ERROR_CODES, formatWhen, isActiveRun, TRACKING_MANAGE } from "../../utils/tracking";
import KeysNotice from "./KeysNotice";
import RunsDialog from "./RunsDialog";
import RunStatus from "./RunStatus";
import TopicResults from "./TopicResults";

const POLL_MS = 3000;

/** Why "Check now" is off, or which key it will use. */
function runHint({ t, locale, meta, active }) {
  if (!meta) return { blocked: true, text: null };
  const next = meta.providers.find((p) => p.state === "ready");
  const { today } = meta;
  if (active) return { blocked: true, text: t("tracking.why.running", "a check is in progress") };
  if (!meta.enabled) return { blocked: true, text: t("tracking.why.off", "switched off on the server") };
  if (!next) return { blocked: true, text: t("tracking.why.noKey", "no key can be used now") };
  if (today && (today.mine >= today.mineLimit || today.household >= today.householdLimit)) {
    return { blocked: true, text: t("tracking.why.daily", "The daily limit of checks is used up. It starts again {when}.", { when: formatWhen(locale, today.resetsAt) }) };
  }
  return {
    blocked: false,
    text: next.paid
      ? t("tracking.nextKey.paid", "Will use the paid key: {name}", { name: next.label })
      : t("tracking.nextKey.free", "Will use the free key: {name}", { name: next.label }),
  };
}

export default function TopicDetail({ topicId, instanceId, meta }) {
  const { t, locale } = useTranslation();
  const { hasPermission } = useAuth();
  const canManage = hasPermission(TRACKING_MANAGE);
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showRuns, setShowRuns] = useState(false);
  const newest = useRef(null);

  const topicQuery = useQuery({
    queryKey: queryKeys.trackingTopic(instanceId, topicId),
    queryFn: () => api.getTrackingTopic(topicId, instanceId),
    enabled: Boolean(instanceId),
    refetchInterval: (query) => (isActiveRun(query.state.data?.lastRun) ? POLL_MS : false),
  });
  const topic = topicQuery.data;
  const run = topic?.lastRun ?? null;
  const active = isActiveRun(run);

  // "New" is counted per person and cleared when they leave the topic, not while they read it.
  const onShown = useCallback((upTo) => {
    if (!newest.current || upTo > newest.current) newest.current = upTo;
  }, []);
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

  /** Runs a write, shows its error and reloads; resolves to whether it worked. */
  const act = async (work) => {
    setBusy(true);
    try {
      await work();
      return true;
    } catch (error) {
      toast.error(ERROR_CODES[error?.code] ? t(...ERROR_CODES[error.code]) : t("tracking.error.generic", "That did not work. Try again."));
      return false;
    } finally {
      await client.invalidateQueries({ queryKey: queryKeys.tracking(instanceId) });
      setBusy(false);
    }
  };
  const remove = () =>
    act(async () => {
      setConfirmDelete(false);
      await api.deleteTrackingTopic(topicId, instanceId);
      newest.current = null;
      navigate("/tracking");
    });

  const hint = runHint({ t, locale, meta, active });
  const more = t("tracking.topicMore", "More: topic");
  const actions = canManage && topic && (
    <>
      <Button aria-describedby="tracking-run-hint" onClick={() => act(() => api.runTrackingTopic(topicId, instanceId))} loading={busy} disabled={hint.blocked}>
        {t("tracking.run", "Check now")}
      </Button>
      <Button variant="secondary" onClick={() => navigate(`/tracking/${topicId}/edit`)}>{t("tracking.criteria", "Criteria")}</Button>
      <Menu
        label={more}
        items={[{ id: "delete", label: t("common.delete", "Delete"), danger: true, onSelect: () => setConfirmDelete(true) }]}
        trigger={({ ref, props }) => <IconButton ref={ref} icon="more" size="md" variant="ghost" label={more} {...props} />}
      />
    </>
  );

  return (
    <div className="tracking-page">
      <PageHeader
        title={topic?.name ?? t("tracking.title", "Tracking")}
        description={topic && criteriaSummary(topic, t, locale)}
        back={{ to: "/tracking", label: t("tracking.backToList", "All topics") }}
        actions={actions}
      />
      <QueryBoundary query={topicQuery} loading={<ListSkeleton rows={4} />}>
        {() => (
          <>
            <div className="tracking-card__meta tracking-facts">
              <span>{t("tracking.lastRun", "Last checked: {when}", { when: formatWhen(locale, topic.lastRunAt) })}</span>
              {topic.nextRunAt && <span>{t("tracking.nextRun", "next: {when}", { when: formatWhen(locale, topic.nextRunAt) })}</span>}
              {canManage && hint.text && <span id="tracking-run-hint">{hint.text}</span>}
              <Button variant="ghost" onClick={() => setShowRuns(true)}>{t("tracking.runs.title", "Check history")}</Button>
            </div>
            <KeysNotice meta={meta} />
            {topic.pausedReason && (
              <Alert variant="warning">{t("tracking.paused", "Automatic checks are paused after errors. Edit the topic and save to resume.")}</Alert>
            )}
            <RunStatus run={run} meta={meta} canManage={canManage} />
            <TopicResults topic={topic} instanceId={instanceId} act={act} onShown={onShown} />
            {run?.searchSuggestionsHtml && (
              <div className="tracking-suggestions">
                <p className="tracking-card__meta">{t("tracking.google", "Results found with Google Search. Related searches:")}</p>
                {/* Google's own markup, shown as required: no scripts, no access to the app. */}
                <iframe
                  title={t("tracking.google.frame", "Google Search suggestions")}
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  referrerPolicy="no-referrer"
                  srcDoc={`<base target="_blank">${run.searchSuggestionsHtml}`}
                />
              </div>
            )}
          </>
        )}
      </QueryBoundary>
      {showRuns && <RunsDialog topicId={topicId} instanceId={instanceId} meta={meta} run={run} onClose={() => setShowRuns(false)} />}
      <ConfirmDialog
        open={confirmDelete}
        title={t("tracking.delete.title", "Delete this topic?")}
        message={t("tracking.delete.body", "Its results disappear for everyone.")}
        confirmLabel={t("common.delete", "Delete")}
        cancelLabel={t("common.cancel", "Cancel")}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
      />
    </div>
  );
}
