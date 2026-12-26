// One pattern for every server list on the phone (L0, invisible refresh):
// - the full loading state only on the first load, while there is no data yet;
// - a background refresh (focus, live bus, after an own change) keeps the data on screen, never shows a
//   spinner and never replaces the content with an error; unchanged items keep their references (reuse.ts),
//   so rows do not remount, scroll and keyboard stay;
// - pull-to-refresh is a user action: only `refresh()` drives `refreshing`;
// - responses that arrive out of order are dropped; refreshes requested while one runs collapse into one.
import { useCallback, useEffect, useRef, useState } from "react";
import { knownIn, subscribeLive } from "./liveBus";
import { reuseUnchanged } from "./reuse";

export interface LiveResourceOptions<T> {
  /** Bus keys this resource listens to (see invalidate.ts). */
  keys: readonly string[];
  fetch: () => Promise<T>;
  /** False: nothing is fetched (no permission); the data stays undefined. */
  enabled?: boolean;
  /** Changing it starts over (new first load), e.g. another list id. */
  identity?: string;
}

export interface LiveResource<T> {
  data: T | undefined;
  /** First load only: no data yet and the first fetch is running. */
  initialLoading: boolean;
  /** Error of the first load (no data to show). Background errors keep the data and are not shown. */
  error: unknown;
  /** Pull-to-refresh indicator (user action). */
  refreshing: boolean;
  /** User refresh: shows `refreshing`, resolves when done. */
  refresh: () => Promise<void>;
  /** Background refresh: silent. */
  revalidate: () => Promise<void>;
  /** Local change (optimistic update, result of an own mutation). */
  mutate: (update: (prev: T | undefined) => T) => void;
}

export function useLiveResource<T>({ keys, fetch, enabled = true, identity = "" }: LiveResourceOptions<T>): LiveResource<T> {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [initialLoading, setInitialLoading] = useState(enabled);
  const [refreshing, setRefreshing] = useState(false);

  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;
  const dataRef = useRef<T | undefined>(undefined);
  const seq = useRef(0);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const mounted = useRef(true);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback((): Promise<void> => {
    if (!enabledRef.current) return Promise.resolve();
    if (running.current) {
      again.current = true; // one more after the current one, never two in parallel
      return running.current;
    }
    const mine = ++seq.current;
    const job = (async () => {
      try {
        const next = await fetchRef.current();
        if (!mounted.current || mine !== seq.current) return;
        const shared = reuseUnchanged(dataRef.current, next);
        dataRef.current = shared;
        setData(shared);
        setError(null);
      } catch (err) {
        if (!mounted.current || mine !== seq.current) return;
        if (dataRef.current === undefined) setError(err ?? new Error("load failed"));
      } finally {
        if (mounted.current && mine === seq.current) setInitialLoading(false);
      }
    })().finally(() => {
      running.current = null;
      if (again.current && mounted.current) {
        again.current = false;
        void run();
      }
    });
    running.current = job;
    return job;
  }, []);

  // first load (and a new identity starts over)
  useEffect(() => {
    seq.current += 1; // drop answers for the previous identity
    running.current = null;
    again.current = false;
    dataRef.current = undefined;
    setData(undefined);
    setError(null);
    setInitialLoading(enabled);
    if (enabled) void run();
  }, [identity, enabled, run]);

  const keyList = keys.join("\u0000");
  useEffect(() => {
    if (!enabled) return undefined;
    return subscribeLive(
      keyList.split("\u0000"),
      () => {
        void run();
      },
      (id) => knownIn(dataRef.current, id),
    );
  }, [keyList, enabled, run]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await run();
    } finally {
      if (mounted.current) setRefreshing(false);
    }
  }, [run]);

  const mutate = useCallback((update: (prev: T | undefined) => T) => {
    const next = update(dataRef.current);
    dataRef.current = next;
    setData(next);
  }, []);

  return { data, initialLoading, error, refreshing, refresh, revalidate: run, mutate };
}
