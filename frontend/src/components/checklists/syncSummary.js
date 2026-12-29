// UX 2.1: one state for the global sync chip and the per-resource line. Pure, so it is tested without React.

/**
 * @param {{ state?: string, pending?: number, nextRetryAt?: number|null, lastSyncAt?: number|null, reason?: string|null, online?: boolean|null } | null} status
 * @param {{ attention?: number, online?: boolean, now?: number, queueLimit?: number }} extra
 * @returns {{ kind: "synced"|"syncing"|"offline"|"retrying"|"attention"|"limit"|"paused", pending: number, retryInS: number|null }}
 */
export function syncSummary(status, { attention = 0, online = true, now = Date.now(), queueLimit = 5000 } = {}) {
  const pending = status?.pending ?? 0;
  const base = { pending, retryInS: null };
  if (pending >= queueLimit) return { ...base, kind: "limit" };
  if (attention > 0) return { ...base, kind: "attention" };
  if (status?.state === "paused" || status?.state === "stopped") return { ...base, kind: status.reason ? "paused" : "synced" };
  if (online === false || status?.online === false) return { ...base, kind: "offline" };
  if (status?.state === "syncing") return { ...base, kind: "syncing" };
  // F7b3-03: the server keeps deferring and the automatic retries stopped: "not synced", the next poll continues
  if (status?.reason === "deferred" && pending > 0) return { ...base, kind: "retrying" };
  if (status?.state === "retrying") {
    const retryInS = status.nextRetryAt ? Math.max(1, Math.ceil((status.nextRetryAt - now) / 1000)) : null;
    return { ...base, kind: "retrying", retryInS };
  }
  return { ...base, kind: pending > 0 ? "syncing" : "synced" };
}
