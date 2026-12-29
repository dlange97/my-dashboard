import React from "react";
import { ListSkeleton } from "./Display";
import { ErrorState } from "./Feedback";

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
  const error = query?.error ?? null;
  const retry = query?.refetch ?? query?.reload;

  if (isLoading) return loading ?? <ListSkeleton />;
  if (error && query?.data === undefined) {
    if (typeof errorFallback === "function") return errorFallback(error, retry);
    return errorFallback ?? <ErrorState error={error} variant={errorVariant} onRetry={retry} />;
  }
  if (empty !== undefined && isEmpty(query?.data)) return empty;
  return typeof children === "function" ? children(query?.data) : children;
}
