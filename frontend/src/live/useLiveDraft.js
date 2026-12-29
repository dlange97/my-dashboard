import { useCallback, useEffect, useMemo, useRef, useState } from "react";

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Local draft of a form bound to a live server item (L0: background refresh
 * stays invisible and never overwrites what the user typed).
 *
 * - `source`: the current item from the query cache (null/undefined when it
 *   no longer exists, or for a "create" form).
 * - `toDraft(source)`: form value of an item; called with null for "create".
 * - While the draft equals the server version it was taken from (`base`), a
 *   newer server version replaces it in place (same inputs, focus kept).
 * - Once the user changed something, a newer server version only sets
 *   `stale` (show <RemoteChangeNotice>); `reload()` takes the server version.
 * - `removed`: the item was there and is gone now (deleted elsewhere).
 * - `paused` (e.g. while our own save is in flight): no comparison, so the
 *   answer of our own save never shows up as a change "from elsewhere".
 * - `isEqual(a, b)` compares two form values (default: JSON equality);
 *   `initial` ({ draft, base }) restores a draft kept outside the component.
 */
export function useLiveDraft(source, toDraft, { paused = false, isEqual = sameJson, initial = null } = {}) {
  const toDraftRef = useRef(toDraft);
  toDraftRef.current = toDraft;
  const isEqualRef = useRef(isEqual);
  isEqualRef.current = isEqual;

  const [state, setState] = useState(() => {
    if (initial) return { draft: initial.draft, base: initial.base ?? null };
    const base = source ? toDraft(source) : null;
    return { draft: base ?? toDraft(null), base };
  });

  const incoming = useMemo(() => (source ? toDraftRef.current(source) : null), [source]);
  const tracked = state.base !== null;
  const dirty = tracked && !isEqual(state.draft, state.base);
  const changed = tracked && incoming !== null && !isEqual(incoming, state.base);
  const removed = tracked && !source;

  useEffect(() => {
    if (!changed || paused || dirty) return;
    setState({ draft: incoming, base: incoming });
  }, [changed, paused, dirty, incoming]);

  const setDraft = useCallback(
    (next) => setState((current) => ({ ...current, draft: typeof next === "function" ? next(current.draft) : next })),
    [],
  );

  const reload = useCallback(() => {
    if (incoming) setState({ draft: incoming, base: incoming });
  }, [incoming]);

  return {
    draft: state.draft,
    base: state.base,
    setDraft,
    dirty,
    stale: changed && dirty && !paused,
    removed: removed && !paused,
    reload,
  };
}

/**
 * The live version of a snapshot kept in UI state (the item picked for a
 * dialog): `{ item, removed }`. `item` falls back to the snapshot, so a
 * dialog keeps its mode when the item is deleted elsewhere.
 */
export function findLive(list, snapshot, idOf = (item) => item?.id) {
  if (!snapshot) return { item: snapshot ?? null, removed: false };
  const id = idOf(snapshot);
  if (id === undefined || id === null) return { item: snapshot, removed: false };
  const live = Array.isArray(list) ? list.find((entry) => String(idOf(entry)) === String(id)) : undefined;
  return live ? { item: live, removed: false } : { item: snapshot, removed: true };
}
