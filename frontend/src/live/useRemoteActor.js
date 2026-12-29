// K30: "Changed by X". The live envelope only carries `actorId` (E1–E5, when the actor is a participant, SR-L15);
// the name comes from GET /auth/users/options with the normal authorization of this user (SR-L46), cached per
// instance. Unknown actor (not in the first page, another instance, removed account): no name, generic text.
import { useQuery } from "@tanstack/react-query";
import api from "../api/api";
import { queryKeys } from "../api/queryClient";
import { useOptionalAuth } from "../context/AuthContext";
import { useLastActor } from "./liveStore";

/** The API returns at most 100 per page and has no lookup by id (reported as an API gap). */
const OPTIONS_PAGE = 100;

export function displayNameOf(option) {
  if (!option || typeof option !== "object") return null;
  const name = [option.firstName, option.lastName]
    .filter((part) => typeof part === "string" && part.trim() !== "")
    .map((part) => part.trim())
    .join(" ");
  if (name) return name;
  return typeof option.email === "string" && option.email.trim() ? option.email.trim() : null;
}

/** actorId of the last change of this resource made in another tab or device (from the live stream), or null. */
export function useRemoteActorId(resourceType, resourceId) {
  return useLastActor(resourceType, resourceId);
}

/**
 * Name of `actorId` among the users of the active instance; null while unknown or when it is the signed-in user
 * (a change from another device: "changed elsewhere"). Needs a QueryClientProvider.
 */
export function useActorName(actorId) {
  const auth = useOptionalAuth();
  const instanceId = auth?.user?.instanceId ?? null;
  const self = auth?.user?.id ?? null;
  const query = useQuery({
    queryKey: queryKeys.userOptions(instanceId),
    queryFn: () => api.getShareableUsers({ page: 1, perPage: OPTIONS_PAGE }).then((data) => (Array.isArray(data?.items) ? data.items : [])),
    enabled: Boolean(actorId && instanceId && actorId !== self),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!actorId || actorId === self || !Array.isArray(query.data)) return null;
  return displayNameOf(query.data.find((option) => option?.id === actorId));
}
