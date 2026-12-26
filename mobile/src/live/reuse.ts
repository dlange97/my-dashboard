// Structural sharing for background refreshes (L0): a refetch that brings the same data returns the SAME
// references, so React skips re-renders, FlatList rows keep their state and the map WebView gets no new
// layer message (no marker flash). Changed items get new references, unchanged siblings keep theirs.

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Deep equality for JSON-like API data (plain objects, arrays, primitives). */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!isObject(a) || !isObject(b)) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!sameData(a[i], b[i])) return false;
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !sameData(a[key], b[key])) return false;
  }
  return true;
}

const idOf = (value: unknown): unknown => (isObject(value) && "id" in value ? value.id : undefined);

/**
 * `next` with every part that equals `prev` replaced by the `prev` reference. Arrays of items with an `id`
 * are matched by id (a moved or inserted item does not change its neighbours); other values by position.
 */
export function reuseUnchanged<T>(prev: T | undefined, next: T): T {
  if (prev === undefined) return next;
  if (sameData(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) {
    const byId = new Map<unknown, unknown>();
    for (const item of prev) {
      const id = idOf(item);
      if (id !== undefined) byId.set(id, item);
    }
    return next.map((item, index) => {
      const id = idOf(item);
      const old = id !== undefined ? byId.get(id) : prev[index];
      return old !== undefined && sameData(old, item) ? old : item;
    }) as unknown as T;
  }
  if (isObject(prev) && isObject(next) && !Array.isArray(prev) && !Array.isArray(next)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(next)) out[key] = reuseUnchanged((prev as Record<string, unknown>)[key], (next as Record<string, unknown>)[key]);
    return out as T;
  }
  return next;
}
