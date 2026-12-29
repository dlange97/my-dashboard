import { useCallback, useEffect, useRef, useState } from "react";
import api from "../api/api";

/**
 * Dashboard layout: tile order, size (S/M/L) and hidden tiles.
 *
 * Server contract (PATCH /auth/me → dashboardLayout, W4) stores
 * `{ order: string[], scales: { [id]: { x, y } }, hidden: string[] }` with
 * 0.5 ≤ x,y ≤ 1.5. The server keeps `hidden` when a client omits it.
 * Sizes are encoded in `scales[id].x` (S 0.75, M 1.25, L 1.5); x = 1 (old
 * default or missing) means "the tile's default size", so layouts saved by
 * the previous free-resize UI keep working.
 */
export const TILE_SIZES = ["S", "M", "L"];
const SIZE_TO_SCALE = { S: 0.75, M: 1.25, L: 1.5 };
const SAVE_DEBOUNCE_MS = 400;

function scaleToSize(scale, fallback) {
  const x = Number(typeof scale === "object" && scale !== null ? scale.x : scale);
  if (!Number.isFinite(x) || Math.abs(x - 1) < 0.1) return fallback;
  if (x < 1) return "S";
  if (x < 1.4) return "M";
  return "L";
}

export function normalizeLayout(raw, tiles) {
  const ids = tiles.map((tile) => tile.id);
  const rawOrder = Array.isArray(raw?.order) ? raw.order.filter((id) => ids.includes(id)) : [];
  const order = [...new Set(rawOrder), ...ids.filter((id) => !rawOrder.includes(id))];
  const sizes = Object.fromEntries(
    tiles.map((tile) => [tile.id, scaleToSize(raw?.scales?.[tile.id], tile.defaultSize)]),
  );
  const hidden = Array.isArray(raw?.hidden)
    ? [...new Set(raw.hidden.filter((id) => ids.includes(id)))]
    : [];
  return { order, sizes, hidden };
}

export function defaultLayout(tiles) {
  return normalizeLayout(null, tiles);
}

export function toServerLayout({ order, sizes, hidden = [] }) {
  return {
    order,
    scales: Object.fromEntries(
      Object.entries(sizes).map(([id, size]) => [id, { x: SIZE_TO_SCALE[size] ?? 1, y: 1 }]),
    ),
    hidden,
  };
}

// Legacy (pre-W4): hidden tiles lived in localStorage per user and instance.
// Read once to migrate them to the server layout, then the key is removed.
function hiddenStorageKey(user) {
  return `mydashboard_dashboard_hidden:${user?.id ?? user?.email ?? "anon"}:${user?.instanceId ?? "-"}`;
}

function readHidden(user) {
  try {
    const parsed = JSON.parse(localStorage.getItem(hiddenStorageKey(user)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function clearLegacyHidden(user) {
  try {
    localStorage.removeItem(hiddenStorageKey(user));
  } catch {
    // storage unavailable: nothing to clean
  }
}

/**
 * Returns { layout, ready, move, moveTo, setSize, setHidden, replace }.
 * Every change is saved with a debounce; `replace(layout)` is used by
 * "Restore default" and its "Undo".
 * `takeFreshProfile` (AuthContext): true once when `user` was read from the server a moment ago (page load); then
 * the layout comes from it instead of a second GET /auth/me. Every later visit reads the server again.
 */
export function useDashboardLayout(user, tiles, takeFreshProfile) {
  const tilesRef = useRef(tiles);
  tilesRef.current = tiles;
  const [layout, setLayout] = useState(() => normalizeLayout(user?.dashboardLayout ?? null, tiles));
  const [ready, setReady] = useState(false);
  const persisted = useRef("");
  const legacyPending = useRef(false);

  useEffect(() => {
    let active = true;
    const loaded = takeFreshProfile?.(user) ? Promise.resolve({ user }) : api.me();
    loaded
      .then((response) => {
        if (!active) return;
        const next = normalizeLayout(response?.user?.dashboardLayout ?? null, tilesRef.current);
        persisted.current = JSON.stringify(toServerLayout(next));
        // One-time migration: the server has no hidden tiles yet but this browser does.
        const legacy = next.hidden.length === 0 ? readHidden(user).filter((id) => tilesRef.current.some((tile) => tile.id === id)) : [];
        if (legacy.length > 0) {
          legacyPending.current = true;
          setLayout({ ...next, hidden: legacy });
        } else {
          clearLegacyHidden(user);
          setLayout(next);
        }
      })
      .catch(() => {
        persisted.current = JSON.stringify(toServerLayout(layout));
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
    // The layout is loaded once per mount (the page remounts on instance switch).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ready) return undefined;
    const payload = toServerLayout(layout);
    const serialized = JSON.stringify(payload);
    if (serialized === persisted.current) return undefined;
    const timer = setTimeout(() => {
      api
        .updateMyDashboardLayout(payload)
        .then(() => {
          persisted.current = serialized;
          if (legacyPending.current) {
            legacyPending.current = false;
            clearLegacyHidden(user);
          }
        })
        .catch(() => {});
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [layout, ready, user]);

  const update = useCallback((updater) => setLayout((current) => updater(current)), []);

  /** Moves `id` by `delta` positions within `visibleIds` (hidden tiles keep their slots). */
  const move = useCallback(
    (id, delta, visibleIds) =>
      update((current) => {
        const from = visibleIds.indexOf(id);
        const to = from + delta;
        if (from === -1 || to < 0 || to >= visibleIds.length) return current;
        return moveBefore(current, id, visibleIds[to], delta > 0);
      }),
    [update],
  );

  /** Drag & drop: put `id` in the place of `targetId`. */
  const moveTo = useCallback(
    (id, targetId) =>
      update((current) => {
        if (!id || !targetId || id === targetId) return current;
        const after = current.order.indexOf(id) < current.order.indexOf(targetId);
        return moveBefore(current, id, targetId, after);
      }),
    [update],
  );

  const setSize = useCallback(
    (id, size) => update((current) => ({ ...current, sizes: { ...current.sizes, [id]: size } })),
    [update],
  );

  const setHidden = useCallback(
    (id, hide) =>
      update((current) => ({
        ...current,
        hidden: hide
          ? [...new Set([...current.hidden, id])]
          : current.hidden.filter((hiddenId) => hiddenId !== id),
      })),
    [update],
  );

  const replace = useCallback((next) => update(() => next), [update]);

  return { layout, ready, move, moveTo, setSize, setHidden, replace };
}

function moveBefore(current, id, targetId, after) {
  const order = current.order.filter((tileId) => tileId !== id);
  const index = order.indexOf(targetId);
  order.splice(after ? index + 1 : index, 0, id);
  return { ...current, order };
}
