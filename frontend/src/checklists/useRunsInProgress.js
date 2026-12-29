import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../api/api";
import { queryKeys } from "../api/queryClient";
import { useAuth } from "../context/AuthContext";
import { onLive } from "../live/liveStore";

/**
 * Runs in progress of the active instance over REST, for widgets outside the checklist screens while this tab has no
 * local copy. The change feed is not touched (a full download is limited per hour). Memory only, like every query.
 */
export function useRunsInProgressQuery(enabled) {
  const { user } = useAuth();
  const instanceId = user?.instanceId;
  const queryClient = useQueryClient();
  const active = Boolean(enabled && instanceId);

  useEffect(() => {
    if (!active) return undefined;
    const refetch = (payload = {}) => {
      if (payload.instanceId !== undefined && payload.instanceId !== instanceId) return;
      queryClient.invalidateQueries({ queryKey: queryKeys.checklistRunsInProgress(instanceId) });
    };
    const offFeed = onLive("checklist", refetch);
    const offCatchUp = onLive("catch-up", () => refetch());
    return () => {
      offFeed();
      offCatchUp();
    };
  }, [active, instanceId, queryClient]);

  return useQuery({
    queryKey: queryKeys.checklistRunsInProgress(instanceId),
    queryFn: () => api.getChecklistRunsInProgress(instanceId),
    enabled: active,
  });
}

/** The same meaning of "done" as progress() of the local model: checked or skipped. */
export function countsOf(run) {
  return { done: (run.checkedCount ?? 0) + (run.skippedCount ?? 0), total: run.itemCount ?? 0 };
}
