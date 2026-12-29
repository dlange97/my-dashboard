import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "../api/api";
import { useAuth } from "../context/AuthContext";
import { queryKeys } from "../api/queryClient";
import { knownCategory } from "../utils/shoppingCategories";
import { getSuggestPausedUntil, pauseSuggestions } from "../utils/suggestPause";

export const SUGGEST_DEBOUNCE_MS = 400;
export const SUGGEST_MIN_LENGTH = 2;
const SUGGEST_STALE_MS = 5 * 60_000;

/** Cache key of a name: trimmed, whitespace collapsed, lower-cased, NFC. */
export function normalizeSuggestName(name) {
  return String(name ?? "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

/**
 * Category hint for a product name (backend: POST …/suggest-category).
 * - only for users with shopping.manage (the endpoint needs it);
 * - debounced (400 ms), at least 2 characters;
 * - TanStack Query hands an AbortSignal to the request, so a stale request
 *   is cancelled when the name changes; results are cached per normalized name;
 * - never throws and never blocks adding a product: 403/network errors give
 *   no hint, 429 pauses hinting for Retry-After seconds and sets `rateLimited`.
 * @returns {{ suggestion: {category: string|null, confidence: "high"|"low"}|null, rateLimited: boolean }}
 */
export function useCategorySuggestion(name, { enabled = true } = {}) {
  const { user, hasPermission } = useAuth();
  const allowed = enabled && hasPermission("shopping.manage");
  const normalized = normalizeSuggestName(name);
  const [debounced, setDebounced] = useState(normalized);
  const [forbidden, setForbidden] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (normalized === debounced) return undefined;
    const timer = setTimeout(() => setDebounced(normalized), SUGGEST_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [normalized, debounced]);

  const pausedUntil = getSuggestPausedUntil();
  const paused = pausedUntil > now;
  useEffect(() => {
    if (!paused) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), pausedUntil - Date.now() + 10);
    return () => clearTimeout(timer);
  }, [paused, pausedUntil]);

  const active =
    allowed && !forbidden && !paused && normalized === debounced && debounced.length >= SUGGEST_MIN_LENGTH;
  const query = useQuery({
    queryKey: queryKeys.categorySuggestion(user?.instanceId, debounced),
    queryFn: ({ signal }) => api.suggestCategory(debounced, signal),
    enabled: active,
    staleTime: SUGGEST_STALE_MS,
    gcTime: SUGGEST_STALE_MS,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const status = query.error?.status;
  const retryAfter = query.error?.retryAfter;
  useEffect(() => {
    if (status === 403) setForbidden(true);
    if (status === 429) {
      // Module-level pause (survives unmounting); based on when the error happened.
      pauseSuggestions(retryAfter, query.errorUpdatedAt || Date.now());
      setNow(Date.now());
    }
  }, [status, retryAfter, query.errorUpdatedAt]);

  const data = query.data;
  const current = active && data && typeof data === "object";
  const suggestion = current
    ? { category: knownCategory(data.category), confidence: data.confidence === "high" ? "high" : "low" }
    : null;
  return { suggestion, rateLimited: paused };
}
