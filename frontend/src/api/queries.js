import { useQuery } from "@tanstack/react-query";
import api from "./api";
import { asList } from "./lists";
import { queryKeys } from "./queryClient";
import { useAuth } from "../context/AuthContext";

/**
 * Shared list queries of the current instance. Views and dashboard tiles
 * use the same keys, so one request feeds both (e.g. events → tile
 * "Upcoming events" and the calendar tile).
 */
function useInstanceList(keyFn, fetcher) {
  const { user } = useAuth();
  const instanceId = user?.instanceId;
  return useQuery({
    queryKey: keyFn(instanceId),
    queryFn: () => fetcher().then(asList),
    enabled: Boolean(instanceId),
  });
}

export const useTodosQuery = () => useInstanceList(queryKeys.todos, api.getTodos);
export const useShoppingListsQuery = () => useInstanceList(queryKeys.shoppingLists, api.getLists);
export const useNotesQuery = () => useInstanceList(queryKeys.notes, api.getNotes);
export const useEventsQuery = () => useInstanceList(queryKeys.events, api.getEvents);

export function useMyInstancesQuery() {
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.myInstances(),
    queryFn: () => api.getMyInstances(),
    enabled: Boolean(user),
  });
}
