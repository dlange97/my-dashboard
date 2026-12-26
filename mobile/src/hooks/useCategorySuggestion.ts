import { useEffect, useRef, useState } from 'react';
import api from '../api/api';
import type { ShoppingCategoryKey } from '../api/contract';
import { isCategoryKey } from '../utils/shoppingCategories';
import { getSuggestPausedUntil, pauseSuggestions } from '../utils/suggestPause';

/** Wait after the last keystroke before asking the server (the server allows 60 requests/min/user). */
export const SUGGEST_DEBOUNCE_MS = 400;
export const SUGGEST_MIN_CHARS = 2;
const SUGGEST_MAX_CHARS = 100;

export type SuggestionProblem = 'rate_limited' | 'unavailable' | null;

interface Result {
  key: string;
  category: ShoppingCategoryKey | null;
  problem: SuggestionProblem;
}

/** Cache key: the same product typed with other case/spacing hits the same entry. */
export function normalizeSuggestName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Category hint for a product name (D5/D6): debounced, at least 2 characters,
 * the previous request is cancelled, results are cached per normalised name for
 * the life of the hook. Never throws and never blocks saving: 403 stops further
 * calls, 429 pauses them for `Retry-After`, any other failure is just "no hint".
 * Does nothing (no request at all) while `enabled` is false, e.g. without shopping.manage.
 * Names are never logged.
 */
export function useCategorySuggestion(name: string, enabled: boolean) {
  const cache = useRef(new Map<string, ShoppingCategoryKey | null>());
  const forbidden = useRef(false);
  const [result, setResult] = useState<Result | null>(null);

  const key = normalizeSuggestName(name);
  const trimmed = name.trim();

  useEffect(() => {
    if (!enabled || forbidden.current || key.length < SUGGEST_MIN_CHARS || key.length > SUGGEST_MAX_CHARS) {
      return undefined;
    }
    const cached = cache.current.get(key);
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        if (cached !== undefined) {
          setResult({ key, category: cached, problem: null });
          return;
        }
        if (Date.now() < getSuggestPausedUntil()) {
          setResult({ key, category: null, problem: 'rate_limited' });
          return;
        }
        try {
          const response = await api.suggestCategory(trimmed, controller.signal);
          if (controller.signal.aborted) return;
          const category =
            response?.source !== 'none' && isCategoryKey(response?.category) ? response.category : null;
          cache.current.set(key, category);
          setResult({ key, category, problem: null });
        } catch (err: unknown) {
          if (controller.signal.aborted) return;
          const status = (err as { status?: number })?.status;
          if (status === 403) forbidden.current = true;
          if (status === 429) {
            pauseSuggestions((err as { retryAfter?: unknown })?.retryAfter);
          }
          setResult({ key, category: null, problem: status === 429 ? 'rate_limited' : 'unavailable' });
        }
      },
      cached !== undefined ? 0 : SUGGEST_DEBOUNCE_MS,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, trimmed, enabled]);

  // A result counts only for the name it was computed for.
  const current = enabled && result?.key === key ? result : null;
  return {
    suggestion: current?.category ?? null,
    problem: current?.problem ?? null,
  };
}
