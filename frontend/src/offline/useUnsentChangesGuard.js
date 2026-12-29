import { useEffect } from "react";
import { offlineData } from "./offlineData";

/**
 * U3 F14: without "this is my device" the queue lives in this tab only. Closing or reloading the tab with unsent
 * changes asks first (the browser shows its own text). With the opt-in the queue is durable: no prompt.
 */
export function useUnsentChangesGuard(userId, offline = offlineData(), win = typeof window !== "undefined" ? window : undefined) {
  useEffect(() => {
    if (!win || !userId) return undefined;
    const onBeforeUnload = (event) => {
      if ((offline.pendingInMemory?.(userId) ?? 0) === 0) return;
      event.preventDefault();
      event.returnValue = ""; // legacy browsers need a value to show the prompt
    };
    win.addEventListener("beforeunload", onBeforeUnload);
    return () => win.removeEventListener("beforeunload", onBeforeUnload);
  }, [offline, userId, win]);
}
