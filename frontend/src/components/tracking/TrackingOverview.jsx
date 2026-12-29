import React from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, EmptyState, ListSkeleton, PageHeader, QueryBoundary, useToast } from "../ui";
import { INTEGRATIONS_MANAGE, isActiveRun, TRACKING_ANNOTATE, TRACKING_MANAGE } from "../../utils/tracking";
import KeysNotice from "./KeysNotice";
import KeysPanel from "./KeysPanel";
import SetupSteps from "./SetupSteps";
import TopicCard from "./TopicCard";

/** New results are shown for at most 5 topics, the others say only how many (SR-ZA11). */
const PEEK_TOPICS = 5;
const PEEK_RESULTS = 3;

/** /tracking: what is new in every topic, and in one place whether anything can be checked. */
export default function TrackingOverview({ instanceId, metaQuery, onNewTopic }) {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const toast = useToast();
  const canManage = hasPermission(TRACKING_MANAGE);
  const meta = metaQuery.data;
  const topics = useQuery({
    queryKey: queryKeys.trackingTopics(instanceId),
    queryFn: () => api.getTrackingTopics(instanceId),
    enabled: Boolean(instanceId),
    refetchInterval: (query) => (query.state.data?.items.some((x) => isActiveRun(x.lastRun)) ? 5000 : false),
  });
  const items = topics.data?.items ?? [];
  const peeked = items.filter((topic) => topic.newCount > 0).slice(0, PEEK_TOPICS);
  const peeks = useQueries({
    queries: peeked.map((topic) => ({
      queryKey: queryKeys.trackingResults(instanceId, topic.id, "new", "peek", `${topic.lastRun?.id}:${topic.newCount}`),
      queryFn: () => api.getTrackingResults(topic.id, { view: "new", perPage: PEEK_RESULTS }, instanceId),
    })),
  });
  const peekOf = (topic) => peeks[peeked.indexOf(topic)]?.data?.items;

  const recheck = async () => {
    const { data } = await metaQuery.refetch();
    if (data && !data.enabled) toast.info(t("tracking.setup.stillOff", "Tracking is still switched off."));
  };
  const setup = canManage && meta && !meta.enabled && topics.data;
  const add = canManage && <Button onClick={onNewTopic}>{t("tracking.newTopic", "New topic")}</Button>;

  return (
    <div className="tracking-page">
      <PageHeader title={t("tracking.title", "Tracking")} actions={(!setup || items.length > 0) && add} />
      {!canManage && (
        <Alert variant="info">
          {hasPermission(TRACKING_ANNOTATE)
            ? t("tracking.member", "You can save and hide results, write notes, compare and plan. Topics and checks belong to an administrator.")
            : t("tracking.viewer", "You can browse, compare and plan. Topics, checks and saving results belong to others.")}
        </Alert>
      )}
      {setup ? (
        <SetupSteps meta={meta} topicCount={items.length} canManageKeys={hasPermission(INTEGRATIONS_MANAGE)} onRecheck={recheck} checking={metaQuery.isFetching} onNewTopic={onNewTopic} />
      ) : (
        !(canManage && meta && !meta.enabled) && <KeysNotice meta={meta} />
      )}
      <QueryBoundary query={topics} loading={<ListSkeleton rows={3} />}>
        {() =>
          items.length === 0 ? (
            !setup && (
              <EmptyState
                title={t("tracking.empty", "You are not tracking anything yet")}
                body={t("tracking.empty.body", "Describe once what you look for, for example a flat or a grant, and get links to new finds every week.")}
                action={add || undefined}
              />
            )
          ) : (
            <ul className="tracking-grid" aria-label={t("tracking.topics", "Topics")}>
              {items.map((topic) => <TopicCard key={topic.id} topic={topic} peek={peekOf(topic)} enabled={meta?.enabled} />)}
            </ul>
          )
        }
      </QueryBoundary>
      <KeysPanel meta={meta} />
    </div>
  );
}
