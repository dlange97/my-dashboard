// Live refresh bus (L0): one in-process channel from "something changed" to the screens that show it.
// Today the triggers are local (screen focus, foreground, own mutations); the future push client (L1,
// threat model pending) will call `invalidateLive(resourcesFor(change))` and nothing else.
// No transport here on purpose.

type Revalidate = () => void;

/** What a listener already shows for an id: its `version`, "absent", or unknown (null). */
export type Known = number | "absent" | null;
export type Peek = (id: string) => Known;

const listeners = new Map<string, Set<Revalidate>>();
const peeks = new Map<Revalidate, Peek>();

/** `Known` of `id` in data the API returned: a list of items with ids, or one item. */
export function knownIn(data: unknown, id: string): Known {
  const list = Array.isArray(data) ? data : null;
  const item = (list ?? [data]).find(
    (entry) => typeof entry === "object" && entry !== null && String((entry as { id?: unknown }).id) === id,
  ) as { version?: unknown } | undefined;
  if (!item) return list ? "absent" : null;
  return typeof item.version === "number" && Number.isSafeInteger(item.version) ? item.version : null;
}

/** `Known` of every mounted listener of `keys` (empty: nothing is mounted). */
export function peekLive(keys: readonly string[], id: string): Known[] {
  const due = new Set<Revalidate>();
  for (const key of keys) listeners.get(key)?.forEach((fn) => due.add(fn));
  return [...due].map((fn) => peeks.get(fn)?.(id) ?? null);
}

/** A mounted resource listens for its keys. Returns the unsubscribe function. */
export function subscribeLive(keys: readonly string[], revalidate: Revalidate, peek?: Peek): () => void {
  if (peek) peeks.set(revalidate, peek);
  for (const key of keys) {
    let set = listeners.get(key);
    if (!set) {
      set = new Set();
      listeners.set(key, set);
    }
    set.add(revalidate);
  }
  return () => {
    peeks.delete(revalidate);
    for (const key of keys) {
      const set = listeners.get(key);
      set?.delete(revalidate);
      if (set && set.size === 0) listeners.delete(key);
    }
  };
}

/**
 * Asks every mounted resource with one of `keys` to refetch in the background (silently: the current data
 * stays on screen). Each listener runs at most once per call, even when it matches several keys.
 */
export function invalidateLive(keys: readonly string[]): void {
  const due = new Set<Revalidate>();
  for (const key of keys) listeners.get(key)?.forEach((fn) => due.add(fn));
  run(due);
}

/** Catch-up (AC-13): every mounted resource refetches, silently. */
export function invalidateAllLive(): void {
  const due = new Set<Revalidate>();
  listeners.forEach((set) => set.forEach((fn) => due.add(fn)));
  run(due);
}

function run(due: Set<Revalidate>): void {
  due.forEach((fn) => {
    try {
      fn();
    } catch {
      // a listener never breaks the others
    }
  });
}

/** Tests only. */
export function __resetLiveBusForTests(): void {
  listeners.clear();
  peeks.clear();
}
