import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

/** Current session epoch of a query client (bumped by every `clear()`: logout, instance switch). */
export function sessionEpochOf(queryClient) {
  return queryClient?.sessionEpoch ?? 0;
}

/**
 * `setQueryData` only while the session is the one `epoch` was taken in;
 * returns undefined (and writes nothing) for an answer of an earlier session.
 */
export function writeInSession(queryClient, epoch, queryKey, updater) {
  if (sessionEpochOf(queryClient) !== epoch) return undefined;
  return queryClient.setQueryData(queryKey, updater);
}

/**
 * SR-L36 (L0W-05): cache writer bound to the session the component was
 * mounted in. A mutation whose answer arrives after logout or an instance
 * switch (`queryClient.clear()`) must not create a cache entry the next
 * session would see. Every data view remounts on those events (the shell's
 * `<Outlet key={instanceId}>`, the route guards on sign-out), so the epoch of
 * the mount identifies the session of every action the view started.
 *
 *   const write = useSessionWrite();
 *   write(queryKeys.todos(instanceId), (prev) => …);
 */
export function useSessionWrite() {
  const queryClient = useQueryClient();
  const [epoch] = useState(() => sessionEpochOf(queryClient));
  return useCallback((queryKey, updater) => writeInSession(queryClient, epoch, queryKey, updater), [queryClient, epoch]);
}
