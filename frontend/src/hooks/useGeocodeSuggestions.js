import { useCallback, useEffect, useRef, useState } from "react";
import api from "../api/api";
import {
  isSearchableQuery,
  normalizeGeocodeQuery,
  safeAttributionText,
  safeAttributionUrl,
  sanitizeGeocodeItems,
} from "../utils/geocoding";

export const GEOCODE_DEBOUNCE_MS = 300;
/** GEO-P12: hard client limit per field. */
export const GEOCODE_MAX_PER_MINUTE = 30;
const MINUTE_MS = 60_000;
const CACHE_SIZE = 20;
/** Pause when 429/503 come without a usable Retry-After, and the upper bound of any pause. */
const DEFAULT_PAUSE_S = 30;
const MAX_PAUSE_S = 300;

/**
 * Status of the suggestions:
 * - idle / loading / ready: normal work;
 * - paused: 429, geocoding_unavailable or the client limit; no requests until `pausedUntil`;
 * - manual: geocoding_disabled or 403; no more requests from this field (plain text input).
 */
const INITIAL = { status: "idle", items: [], attribution: null, reason: null, pausedUntil: 0 };

function pauseMs(retryAfter) {
  const seconds = Number(retryAfter);
  const value = Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_PAUSE_S;
  return Math.min(value, MAX_PAUSE_S) * 1000;
}

/**
 * Address suggestions from our geocoding proxy (G2; GEO-P10…P12, GEO-29/30):
 * debounce 300 ms, at least 3 characters (2 letters or digits), one request in flight (AbortController,
 * late answers ignored), the same text is not sent twice in a row, a 20-entry cache, at most 30 requests
 * a minute, Retry-After honoured on 429 and 503, geocoding_disabled switches the field to manual input.
 * Never retries on its own: only a new text can send the next request.
 *
 * @param {string} text  what the user typed ("" stops and clears the suggestions)
 * @param {{ enabled: boolean, lang: "pl"|"en" }} options  `enabled` = events.manage
 */
export function useGeocodeSuggestions(text, { enabled, lang }) {
  const [state, setState] = useState(INITIAL);
  const query = enabled ? normalizeGeocodeQuery(text) : "";
  const searchable = query !== "" && isSearchableQuery(query);

  const controllerRef = useRef(null);
  const lastSentRef = useRef(null);
  const sentAtRef = useRef([]);
  const cacheRef = useRef(new Map());
  const blockedRef = useRef({ manual: false, until: 0 });

  const abortInFlight = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  useEffect(() => () => abortInFlight(), [abortInFlight]);

  // Lift a pause when it ends (the notice goes away; nothing is re-sent automatically).
  const { pausedUntil } = state;
  useEffect(() => {
    if (!pausedUntil) return undefined;
    const timer = setTimeout(() => {
      setState((s) => (s.status === "paused" ? { ...s, status: "idle", reason: null, pausedUntil: 0 } : s));
    }, Math.max(0, pausedUntil - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [pausedUntil]);

  useEffect(() => {
    if (!enabled || blockedRef.current.manual) return undefined;
    if (!searchable) {
      abortInFlight();
      lastSentRef.current = null;
      setState((s) => (s.items.length || s.status === "loading" ? { ...s, status: s.status === "paused" ? s.status : "idle", items: [] } : s));
      return undefined;
    }
    const cacheKey = `${lang}|${query.toLocaleLowerCase()}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      abortInFlight();
      lastSentRef.current = cacheKey;
      setState((s) => ({ ...s, status: s.status === "paused" ? s.status : "ready", items: cached.items, attribution: cached.attribution }));
      return undefined;
    }
    if (lastSentRef.current === cacheKey) return undefined;
    // The text changed: the answer in flight is for an older text, drop it right away (GEO-P11).
    if (controllerRef.current) {
      abortInFlight();
      lastSentRef.current = null;
    }

    const timer = setTimeout(async () => {
      const now = Date.now();
      if (blockedRef.current.until > now) return;
      const recent = sentAtRef.current.filter((at) => now - at < MINUTE_MS);
      sentAtRef.current = recent;
      if (recent.length >= GEOCODE_MAX_PER_MINUTE) {
        const until = recent[0] + MINUTE_MS;
        blockedRef.current.until = until;
        setState((s) => ({ ...s, status: "paused", items: [], reason: "rate_limited", pausedUntil: until }));
        return;
      }

      abortInFlight();
      const controller = new AbortController();
      controllerRef.current = controller;
      lastSentRef.current = cacheKey;
      sentAtRef.current.push(now);
      setState((s) => ({ ...s, status: "loading" }));

      try {
        const data = await api.geocodeSearch({ q: query, lang }, controller.signal);
        if (controllerRef.current !== controller) return; // superseded: a newer text owns the list
        controllerRef.current = null;
        const entry = {
          items: sanitizeGeocodeItems(data?.items),
          attribution: { text: safeAttributionText(data?.attribution), url: safeAttributionUrl(data?.attributionUrl) },
        };
        cacheRef.current.delete(cacheKey);
        cacheRef.current.set(cacheKey, entry);
        if (cacheRef.current.size > CACHE_SIZE) cacheRef.current.delete(cacheRef.current.keys().next().value);
        setState((s) => ({ ...s, status: "ready", items: entry.items, attribution: entry.attribution }));
      } catch (error) {
        if (controller.signal.aborted || controllerRef.current !== controller) return;
        controllerRef.current = null;
        lastSentRef.current = null; // a failed text may be sent again later (after a pause)
        const { status, code, retryAfter } = error ?? {};
        if (status === 403 || (status === 503 && code === "geocoding_disabled")) {
          blockedRef.current.manual = true;
          setState({ ...INITIAL, status: "manual", reason: status === 403 ? "forbidden" : "geocoding_disabled" });
        } else if (status === 429 || status === 503) {
          const until = Date.now() + pauseMs(retryAfter);
          blockedRef.current.until = until;
          setState({ ...INITIAL, status: "paused", reason: status === 429 ? "rate_limited" : "geocoding_unavailable", pausedUntil: until });
        } else {
          // 400 (query rejected), network error, anything else: no suggestions, no retry loop.
          setState((s) => ({ ...s, status: "idle", items: [] }));
        }
      }
    }, GEOCODE_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [enabled, searchable, query, lang, abortInFlight]);

  /** Hides the current suggestions (after a pick or Escape) without touching pauses. */
  const clear = useCallback(() => {
    abortInFlight();
    setState((s) => ({ ...s, status: s.status === "loading" || s.status === "ready" ? "idle" : s.status, items: [] }));
  }, [abortInFlight]);

  return { ...state, clear };
}
