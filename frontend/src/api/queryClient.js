import { QueryClient } from "@tanstack/react-query";
import { resetSuggestPause } from "../utils/suggestPause";
import { resetReverseGeocodePause } from "../utils/reverseGeocodePause";

/**
 * TanStack Query client (F2). One instance for the app:
 * - no retries for 4xx (ApiError.status 400–499: the answer will not change),
 *   up to 2 retries for network/5xx errors;
 * - L2: refetch on window focus of stale queries only (staleTime 30 s, so at most once per 30 s, SR-L45);
 *   with the live stream this also picks up what a hidden tab only marked stale (AC-11);
 * - `queryClient.clear()` on logout and on instance switch (K4), so no data
 *   from another session or instance is ever shown.
 */
export function shouldRetry(failureCount, error) {
  const status = error?.status;
  if (typeof status === "number" && status >= 400 && status < 500) return false;
  return failureCount < 2;
}

export function createQueryClient(overrides = {}) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetry,
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        ...overrides.queries,
      },
      mutations: { retry: false, ...overrides.mutations },
    },
  });
  // Wherever the cache is wiped (logout, instance switch) the module-level
  // 429 pause of category hints and the reverse geocoding pause of the map (G23-05) go with it.
  // SR-L36 (L0W-05): every clear() starts a new session epoch; writes from an earlier one are dropped
  // (see live/useSessionWrite.js).
  client.sessionEpoch = 0;
  const clear = client.clear.bind(client);
  client.clear = () => {
    client.sessionEpoch += 1;
    resetSuggestPause();
    resetReverseGeocodePause();
    clear();
  };
  return client;
}

export const queryClient = createQueryClient();

/** Query keys in one place: every key starts with the resource name. */
export const queryKeys = {
  myInstances: () => ["my-instances"],
  todos: (instanceId) => ["todos", instanceId],
  shoppingLists: (instanceId) => ["shopping-lists", instanceId],
  categorySuggestion: (instanceId, name) => ["category-suggestion", instanceId, name],
  checklistRunsInProgress: (instanceId) => ["checklist-runs", instanceId, "in-progress"],
  notes: (instanceId) => ["notes", instanceId],
  notesTrash: (instanceId) => ["notes-trash", instanceId],
  events: (instanceId) => ["events", instanceId],
  mapRoutes: (instanceId) => ["map-routes", instanceId ?? null],
  mapPoints: (instanceId) => ["map-points", instanceId ?? null],
  users: (instanceId) => ["users", instanceId ?? null],
  // K30 "Changed by X": names of the users of the instance (GET /auth/users/options, first page).
  userOptions: (instanceId) => ["user-options", instanceId ?? null],
  aiIntegrations: (instanceId) => ["ai-integrations", instanceId],
  aiIntegrationAudit: (instanceId, page) => ["ai-integrations", instanceId, "audit", page],
  tracking: (instanceId) => ["tracking", instanceId],
  trackingMeta: (instanceId) => ["tracking", instanceId, "meta"],
  trackingSettings: (instanceId) => ["tracking", instanceId, "settings"],
  trackingTopics: (instanceId) => ["tracking", instanceId, "topics"],
  trackingTopic: (instanceId, id) => ["tracking", instanceId, "topic", id],
  trackingResults: (instanceId, id, view, page, run) => ["tracking", instanceId, "results", id, view, page, run],
  trackingRuns: (instanceId, id, page, run) => ["tracking", instanceId, "runs", id, page, run],
  trackingPrices: (instanceId, id, changedAt) => ["tracking", instanceId, "prices", id, changedAt],
};
