import { useEffect, useRef, useState } from "react";
import api from "../api/api";
import { API_CODES } from "../api/errors";
import type { LatLon } from "../components/map/mapBridge";
import {
  DEFAULT_GEOCODE_ATTRIBUTION,
  GEOCODE_CACHE_SIZE,
  GEOCODE_DEBOUNCE_MS,
  GEOCODE_MAX_PER_MINUTE,
  geocodePauseSeconds,
  isSearchableQuery,
  normalizeGeocodeQuery,
  parseGeocodeAttribution,
  parseGeocodeItems,
  type GeocodeAttribution,
  type GeocodePlace,
} from "../utils/geocoding";

export type GeocodeStatus =
  | "idle"
  | "loading"
  | "ready"
  /** Server 429 or the client limit: no requests until `retryInSeconds` passes. */
  | "rate_limited"
  /** 503 geocoding_unavailable: manual entry, retry after `retryInSeconds`. */
  | "unavailable"
  /** 503 geocoding_disabled: suggestions are off, manual entry only. */
  | "disabled"
  /** 403: no events.manage (or instance); the field stays plain text. */
  | "forbidden"
  /** 400: the server rejected this text; not sent again. */
  | "invalid"
  /** Network or other failure. */
  | "error";

interface Result {
  key: string;
  places: GeocodePlace[];
  attribution: GeocodeAttribution;
  status: GeocodeStatus;
  retryInSeconds: number | null;
}

const MINUTE_MS = 60_000;

/**
 * Address suggestions through our proxy (GEO-P10…P13): 300 ms debounce after
 * the last keystroke, at least 3 characters (2 letters or digits), the text
 * normalised and cut to 100 characters, one request in flight (the previous
 * one is aborted, late answers ignored), the last 20 answers cached, at most
 * 30 requests per minute for this field, and Retry-After honoured after a 429
 * or 503 (no automatic retries). `geocoding_disabled` turns suggestions off
 * for the life of the hook. Suggestions never change coordinates by
 * themselves: the caller applies a place only when the user picks it.
 * Texts are never logged.
 */
export function useGeocodeSuggestions(
  text: string,
  options: { enabled: boolean; lang?: "pl" | "en"; bias?: LatLon | null },
) {
  const { enabled, lang } = options;
  const key = normalizeGeocodeQuery(text);
  const cache = useRef(new Map<string, { places: GeocodePlace[]; attribution: GeocodeAttribution }>());
  const sentAt = useRef<number[]>([]);
  const pausedUntil = useRef<{ until: number; status: "rate_limited" | "unavailable" } | null>(null);
  const invalidKeys = useRef(new Set<string>());
  const bias = useRef<LatLon | null>(null);
  bias.current = options.bias ?? null;
  const [blocked, setBlocked] = useState<"disabled" | "forbidden" | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!enabled || blocked || !isSearchableQuery(key)) return undefined;

    const cached = cache.current.get(key);
    const controller = new AbortController();
    const report = (partial: Partial<Result> & { status: GeocodeStatus }) =>
      setResult({ key, places: [], attribution: DEFAULT_GEOCODE_ATTRIBUTION, retryInSeconds: null, ...partial });

    const timer = setTimeout(
      async () => {
        if (cached) {
          report({ status: "ready", places: cached.places, attribution: cached.attribution });
          return;
        }
        if (invalidKeys.current.has(key)) {
          report({ status: "invalid" });
          return;
        }
        const now = Date.now();
        const pause = pausedUntil.current;
        if (pause && now < pause.until) {
          report({ status: pause.status, retryInSeconds: Math.ceil((pause.until - now) / 1000) });
          return;
        }
        sentAt.current = sentAt.current.filter((t) => now - t < MINUTE_MS);
        if (sentAt.current.length >= GEOCODE_MAX_PER_MINUTE) {
          const freeAt = sentAt.current[0] + MINUTE_MS;
          report({ status: "rate_limited", retryInSeconds: Math.ceil((freeAt - now) / 1000) });
          return;
        }

        sentAt.current.push(now);
        report({ status: "loading" });
        try {
          const params: { q: string; lang?: "pl" | "en"; lat?: number; lon?: number } = { q: key };
          if (lang) params.lang = lang;
          if (bias.current) {
            params.lat = bias.current.lat;
            params.lon = bias.current.lon;
          }
          const data = await api.geocodeSearch(params, controller.signal);
          if (controller.signal.aborted) return;
          const entry = { places: parseGeocodeItems(data), attribution: parseGeocodeAttribution(data) };
          cache.current.delete(key);
          cache.current.set(key, entry);
          while (cache.current.size > GEOCODE_CACHE_SIZE) {
            cache.current.delete(cache.current.keys().next().value as string);
          }
          report({ status: "ready", ...entry });
        } catch (err: unknown) {
          if (controller.signal.aborted) return;
          const e = err as { status?: number; code?: string | null; retryAfter?: unknown };
          if (e?.status === 503 && e.code === API_CODES.GEOCODING_DISABLED) {
            setBlocked("disabled");
            return;
          }
          if (e?.status === 403) {
            setBlocked("forbidden");
            return;
          }
          if (e?.status === 429 || e?.status === 503) {
            const seconds = geocodePauseSeconds(e.retryAfter);
            const status = e.status === 429 ? "rate_limited" : "unavailable";
            pausedUntil.current = { until: Date.now() + seconds * 1000, status };
            report({ status, retryInSeconds: seconds });
            return;
          }
          if (e?.status === 400) {
            invalidKeys.current.add(key);
            report({ status: "invalid" });
            return;
          }
          report({ status: "error" });
        }
      },
      cached ? 0 : GEOCODE_DEBOUNCE_MS,
    );

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, enabled, blocked, lang]);

  if (!enabled) return { query: key, places: [], attribution: DEFAULT_GEOCODE_ATTRIBUTION, status: "idle" as GeocodeStatus, retryInSeconds: null };
  if (blocked) return { query: key, places: [], attribution: DEFAULT_GEOCODE_ATTRIBUTION, status: blocked as GeocodeStatus, retryInSeconds: null };
  // A result counts only for the text it was computed for.
  const current = result && result.key === key && isSearchableQuery(key) ? result : null;
  return {
    query: key,
    places: current?.places ?? [],
    attribution: current?.attribution ?? DEFAULT_GEOCODE_ATTRIBUTION,
    status: current?.status ?? ("idle" as GeocodeStatus),
    retryInSeconds: current?.retryInSeconds ?? null,
  };
}
