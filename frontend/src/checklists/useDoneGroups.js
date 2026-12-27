import { useCallback, useEffect, useRef, useState } from "react";

export const SETTLE_MS = 600;
export const HIGHLIGHT_MS = 2000;
/** Someone else's change moves a row only this long after the last touch or key press of this user. */
export const QUIET_MS = 2500;

const isDone = (item) => item.state !== "unchecked";
const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
const rowOf = (itemId) => document.getElementById(`run-item-${itemId}`);

/** The next open row's checkbox after `row`, else the previous one. */
function neighbourCheckbox(row) {
  const boxes = [...document.querySelectorAll('[data-run-open="true"] input[type="checkbox"]')];
  const own = row.querySelector('input[type="checkbox"]');
  const index = boxes.indexOf(own);
  return index < 0 ? null : (boxes[index + 1] ?? boxes[index - 1] ?? null);
}

/**
 * Where each run item is shown (open list or "Done"), one step behind its state: the own tick moves after a short
 * pause; a change made by someone else is highlighted and moves only once the row is neither focused nor hovered,
 * so nothing jumps away under the user's hand. Positions in the data do not change.
 */
export function useDoneGroups(items, me) {
  const [placed, setPlaced] = useState(() => new Map());
  const [highlighted, setHighlighted] = useState(() => new Set());
  const timers = useRef(new Map());
  const known = useRef(new Map());
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const touched = useRef(0);

  useEffect(() => {
    const touch = () => (touched.current = Date.now());
    const events = ["pointerdown", "keydown", "wheel", "touchmove"];
    events.forEach((name) => window.addEventListener(name, touch, { capture: true, passive: true }));
    return () => events.forEach((name) => window.removeEventListener(name, touch, { capture: true }));
  }, []);

  const unseen = items.filter((item) => !placed.has(item.id));
  if (unseen.length) setPlaced(new Map([...placed, ...unseen.map((item) => [item.id, isDone(item)])]));

  const settle = useCallback((id) => {
    timers.current.delete(id);
    const item = itemsRef.current.find((entry) => entry.id === id);
    if (!item) return;
    const row = rowOf(id);
    const hadFocus = Boolean(row?.contains(document.activeElement));
    const next = hadFocus && isDone(item) ? neighbourCheckbox(row) : null;
    setPlaced((current) => new Map(current).set(id, isDone(item)));
    // after the move: keyboard users continue with the next open item
    if (hadFocus) requestAnimationFrame(() => (next ?? rowOf(id)?.querySelector("input"))?.focus());
  }, []);

  useEffect(() => {
    const remote = [];
    for (const item of items) {
      const before = known.current.get(item.id);
      known.current.set(item.id, item.state);
      if (before !== undefined && before !== item.state && item.stateChangedByUserId && item.stateChangedByUserId !== me) remote.push(item.id);
    }
    if (remote.length) {
      setHighlighted((current) => new Set([...current, ...remote]));
      setTimeout(() => setHighlighted((current) => new Set([...current].filter((id) => !remote.includes(id)))), HIGHLIGHT_MS);
    }
    for (const item of items) {
      if (!placed.has(item.id) || placed.get(item.id) === isDone(item)) {
        clearTimeout(timers.current.get(item.id)?.handle);
        timers.current.delete(item.id);
        continue;
      }
      if (timers.current.has(item.id)) continue;
      const fromOther = Boolean(item.stateChangedByUserId) && item.stateChangedByUserId !== me;
      const attempt = () => {
        const row = rowOf(item.id);
        const busy = Date.now() - touched.current < QUIET_MS;
        if (fromOther && row && (busy || row.contains(document.activeElement) || row.matches(":hover"))) {
          timers.current.set(item.id, { handle: setTimeout(attempt, SETTLE_MS) });
          return;
        }
        settle(item.id);
      };
      timers.current.set(item.id, { handle: setTimeout(attempt, reducedMotion() ? 0 : SETTLE_MS) });
    }
  }, [items, placed, me, settle]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach((timer) => clearTimeout(timer.handle));
      pending.clear();
    };
  }, []);

  return { inDone: (item) => placed.get(item.id) ?? isDone(item), highlighted };
}
