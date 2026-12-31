import React from "react";
import { ListSkeleton } from "./Display";
import { ErrorState } from "./Feedback";

const OFFLINE_ERROR = { status: 0 };

/**
 * One way to render loading / error / empty / data in every view.
 *
 *   <QueryBoundary query={q} isEmpty={(d) => d.length === 0} empty={<EmptyState …/>}>
 *     {(data) => <List items={data} />}
 *   </QueryBoundary>
 *
 * `query` is { data, error, isLoading, refetch } (useQuery) or the legacy
 * { data, loading, error, reload } (useApiData). The default loading
 * fallback is a skeleton that appears only after 200 ms.
 *
 * Offline, a query that never loaded is paused: neither loading nor failed, and without data. It is shown as
 * "Can't reach the server" (children must not get undefined) and continues by itself when the network is back.
 */
export default function QueryBoundary({
  query,
  loading,
  error: errorFallback,
  empty,
  isEmpty = (data) => Array.isArray(data) && data.length === 0,
  errorVariant = "section",
  children,
}) {
  const isLoading = query?.isLoading ?? query?.loading ?? false;
  const paused = query?.fetchStatus === "paused" && query.data === undefined;
  const error = query?.error ?? (paused ? OFFLINE_ERROR : null);
  const retry = query?.refetch ?? query?.reload;

  if (isLoading) return loading ?? <ListSkeleton />;
  if (error && query?.data === undefined) {
    if (typeof errorFallback === "function") return errorFallback(error, retry);
    return errorFallback ?? <ErrorState error={error} variant={errorVariant} onRetry={retry} />;
  }
  if (empty !== undefined && isEmpty(query?.data)) return empty;
  return typeof children === "function" ? children(query?.data) : children;
}
