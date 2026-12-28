import React, { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Badge, Button, EmptyState, ListSkeleton, PageHeader, QueryBoundary } from "../../components/ui";
import TopicDetail from "../../components/tracking/TopicDetail";
import TopicForm, { TypePicker } from "../../components/tracking/TopicForm";
import KeysNotice from "../../components/tracking/KeysNotice";
import { formatWhen, isActiveRun, TRACKING_MANAGE } from "../../utils/tracking";
import "../../styles/tracking.css";

/** /tracking, /tracking/new, /tracking/:topicId and /tracking/:topicId/edit. */
export default function TrackingPage() {
  const { user, hasPermission } = useAuth();
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { topicId } = useParams();
  const instanceId = user?.instanceId;
  const canManage = hasPermission(TRACKING_MANAGE);
  const [picked, setPicked] = useState(null);
  const creating = pathname.endsWith("/new") && canManage;
  const editing = pathname.endsWith("/edit") && canManage;
  const open = creating ? null : topicId;

  const meta = useQuery({ queryKey: queryKeys.trackingMeta(instanceId), queryFn: () => api.getTrackingMeta(instanceId), enabled: Boolean(instanceId) });
  const topics = useQuery({
    queryKey: queryKeys.trackingTopics(instanceId),
    queryFn: () => api.getTrackingTopics(instanceId),
    enabled: Boolean(instanceId),
    refetchInterval: (query) => (query.state.data?.items.some((x) => isActiveRun(x.lastRun)) ? 5000 : false),
  });

  const startNew = () => {
    setPicked(null);
    navigate("/tracking/new");
  };
  const add = canManage && <Button onClick={startNew}>{t("tracking.newTopic", "New topic")}</Button>;

  let main = null;
  if (creating) {
    main = picked ? (
      <TopicForm type={picked.type} template={picked.template} instanceId={instanceId} />
    ) : (
      <TypePicker onPick={(type, template) => setPicked({ type, template })} />
    );
  } else if (open && editing) {
    const topic = topics.data?.items.find((x) => x.id === open);
    main = topic ? <TopicForm key={topic.id} topic={topic} instanceId={instanceId} /> : <ListSkeleton />;
  } else if (open) {
    main = <TopicDetail key={open} topicId={open} instanceId={instanceId} meta={meta.data} canManage={canManage} />;
  }

  return (
    <div className={`tracking-page${main ? " tracking-page--open" : ""}`}>
      <PageHeader title={t("tracking.title", "Tracking")} actions={add} />
      {!canManage && (
        <Alert variant="info">{t("tracking.readOnly", "You can browse. Adding topics and starting checks is done by an administrator.")}</Alert>
      )}
      <div className="tracking-layout">
        <div className="tracking-aside">
          {!open && <KeysNotice meta={meta.data} />}
          <QueryBoundary query={topics} loading={<ListSkeleton rows={3} />}>
            {(data) =>
              data.items.length === 0 ? (
                <EmptyState
                  title={t("tracking.empty", "You are not tracking anything yet")}
                  body={t("tracking.empty.body", "Describe once what you look for, for example a flat or a grant, and get links to new finds every week.")}
                  action={add || undefined}
                />
              ) : (
                <ul className="tracking-list">
                  {data.items.map((topic) => (
                    <li key={topic.id}>
                      <Link className="tracking-card tracking-topic" to={`/tracking/${topic.id}`} aria-current={topic.id === open ? "page" : undefined}>
                        <span className="tracking-card__top">
                          <strong className="tracking-card__title">{topic.name}</strong>
                          {topic.newCount > 0 && <Badge>{t("tracking.newCount", "{count} new", { count: topic.newCount })}</Badge>}
                        </span>
                        <span className="tracking-card__meta">
                          {isActiveRun(topic.lastRun)
                            ? t("tracking.searching", "Searching…")
                            : t("tracking.lastRun", "Last checked: {when}", { when: formatWhen(locale, topic.lastRunAt) })}
                          {` · ${t(`tracking.schedule.${topic.schedule}`, topic.schedule)}`}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )
            }
          </QueryBoundary>
        </div>
        {main && <div className="tracking-main">{main}</div>}
      </div>
    </div>
  );
}
