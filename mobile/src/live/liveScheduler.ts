// AC-10 / AC-15 / SR-L45: per key the first change refetches after a 500 ms window, later ones are collected into
// one trailing refetch, at most one every 2 s per key. Keys due together are sent in one call, so a listener of
// several keys runs once. A 429 of the API pauses everything for its Retry-After (L2W-04).
import { invalidateLive } from "./liveBus";

export const COALESCE_MS = 500;
export const MIN_REFETCH_INTERVAL_MS = 2_000;

export interface RefetchScheduler {
  schedule: (keys: readonly string[]) => void;
  clear: () => void;
}

export function createRefetchScheduler({
  invalidate = invalidateLive,
  pausedUntil = () => 0,
}: { invalidate?: (keys: readonly string[]) => void; pausedUntil?: () => number } = {}): RefetchScheduler {
  const due = new Map<string, number>(); // key → when
  const lastRun = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const arm = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (due.size === 0) return;
    const at = Math.max(Math.min(...due.values()), pausedUntil());
    timer = setTimeout(flush, Math.max(0, at - Date.now()));
  };

  const flush = () => {
    timer = null;
    const now = Date.now();
    const keys: string[] = [];
    if (now >= pausedUntil()) {
      due.forEach((at, key) => {
        if (at > now) return;
        keys.push(key);
        due.delete(key);
        lastRun.set(key, now);
      });
    }
    if (keys.length) invalidate(keys);
    arm();
  };

  return {
    schedule(keys) {
      const now = Date.now();
      for (const key of keys) {
        if (due.has(key)) continue;
        const last = lastRun.get(key);
        due.set(key, Math.max(now + COALESCE_MS, last === undefined ? 0 : last + MIN_REFETCH_INTERVAL_MS));
      }
      arm();
    },
    clear() {
      due.clear();
      lastRun.clear();
      arm();
    },
  };
}
