import React, { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { ListSkeleton, PageHeader, QueryBoundary } from "../../components/ui";
import TopicDetail from "../../components/tracking/TopicDetail";
import TopicForm, { TypePicker } from "../../components/tracking/TopicForm";
import TrackingOverview from "../../components/tracking/TrackingOverview";
import { TRACKING_MANAGE } from "../../utils/tracking";
import "../../styles/tracking.css";

/** /tracking, /tracking/new, /tracking/:topicId and /tracking/:topicId/edit. */
export default function TrackingPage() {
  const { user, hasPermission } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { topicId } = useParams();
  const instanceId = user?.instanceId;
  const canManage = hasPermission(TRACKING_MANAGE);
  const [picked, setPicked] = useState(null);
  const creating = pathname.endsWith("/new") && canManage;
  const editing = Boolean(topicId) && pathname.endsWith("/edit") && canManage;

  const meta = useQuery({ queryKey: queryKeys.trackingMeta(instanceId), queryFn: () => api.getTrackingMeta(instanceId), enabled: Boolean(instanceId) });
  const edited = useQuery({
    queryKey: queryKeys.trackingTopic(instanceId, topicId),
    queryFn: () => api.getTrackingTopic(topicId, instanceId),
    enabled: Boolean(instanceId) && editing,
  });

  if (topicId && !editing) return <TopicDetail key={topicId} topicId={topicId} instanceId={instanceId} meta={meta.data} />;
  if (!creating && !editing) {
    return (
      <TrackingOverview
        instanceId={instanceId}
        metaQuery={meta}
        onNewTopic={() => {
          setPicked(null);
          navigate("/tracking/new");
        }}
      />
    );
  }

  const back = editing
    ? { to: `/tracking/${topicId}`, label: edited.data?.name ?? t("common.back", "Back") }
    : { to: "/tracking", label: t("tracking.backToList", "All topics") };
  return (
    <div className="tracking-page tracking-page--form">
      <PageHeader title={editing ? t("tracking.criteria", "Criteria") : t("tracking.newTopic", "New topic")} back={back} />
      {editing && (
        <QueryBoundary query={edited} loading={<ListSkeleton />}>
          {(topic) => <TopicForm topic={topic} instanceId={instanceId} meta={meta.data} />}
        </QueryBoundary>
      )}
      {creating && picked && <TopicForm type={picked.type} template={picked.template} instanceId={instanceId} meta={meta.data} />}
      {creating && !picked && <TypePicker onPick={(type, template) => setPicked({ type, template })} />}
    </div>
  );
}
