// Quick synchronisation stays invisible: a passing state is shown only when it lasts, and then long enough to be
// read. Problems that stay (offline, needs attention, paused) are shown at once.
import { useEffect, useRef, useState } from "react";

export const CALM_DELAY_MS = 1000;
export const CALM_HOLD_MS = 1000;

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/** True after `active` lasted `delay` ms; then stays true for at least `hold` ms. */
export function useCalmFlag(active, { delay = CALM_DELAY_MS, hold = CALM_HOLD_MS } = {}) {
  const [shown, setShown] = useState(() => active && delay === 0);
  const since = useRef(0);
  useEffect(() => {
    if (active === shown) return undefined;
    const wait = active ? delay : Math.max(0, since.current + hold - Date.now());
    const change = () => {
      if (active) since.current = Date.now();
      setShown(active);
    };
    if (wait === 0) {
      change();
      return undefined;
    }
    const timer = setTimeout(change, wait);
    return () => clearTimeout(timer);
  }, [active, shown, delay, hold]);
  return shown;
}

/** "Not sent yet" marker of one entry: at once while offline, otherwise only when sending takes long. */
export function useCalmPending(pending) {
  return useCalmFlag(pending, { delay: offline() ? 0 : CALM_DELAY_MS });
}

/** syncSummary() as the user sees it: "syncing" and "retrying" wait, "retrying" does not alternate with "syncing". */
export function useCalmSummary(summary) {
  const busy = summary.kind === "syncing" || summary.kind === "retrying";
  const show = useCalmFlag(busy);
  const last = useRef(null);
  if (summary.kind === "retrying" || (summary.kind === "syncing" && last.current?.kind !== "retrying")) last.current = summary;
  if (!busy && !show) last.current = null;
  if (!busy && summary.kind !== "synced") return summary;
  if (!show) return { ...summary, kind: "synced", retryInS: null };
  return last.current ?? summary;
}
