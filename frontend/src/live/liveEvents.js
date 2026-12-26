// Live envelope → what this tab does (L2). The envelope is only a hint (SR-L39, SR-L41): every action is a
// refetch through the authenticated API, a sync, or a session check; nothing from it is rendered or cached.
import { queryKeysForChange } from "./invalidate";

/** Envelope `resourceType` → entity type of invalidate.js (the query keys live there). */
const ENTITY_OF = Object.freeze({
  todo: "todo",
  note: "note",
  "shopping-list": "shoppingList",
  event: "event",
  "map-point": "mapPoint",
  route: "route",
  users: "user",
  "access-requests": "accessRequest",
});

const RESOURCE_EVENTS = new Set([
  "ResourceCreated",
  "ResourceUpdated",
  "ResourceDeleted",
  "ResourceRestored",
  "ResourceAccessGranted",
  "ResourceAccessRevoked",
]);
/** AC-8: the version in the cache (confirmed by the API) can make these redundant. Deletes and access changes never. */
const VERSION_SKIPPABLE = new Set(["ResourceCreated", "ResourceUpdated", "ResourceRestored"]);
/** K30: "Changed by X" only for content changes (actorId exists only in E1–E5 anyway). */
const ACTOR_EVENTS = new Set(["ResourceCreated", "ResourceUpdated", "ResourceRestored"]);

/**
 * @typedef {{ kind: "ignore", reason: string }
 *   | { kind: "invalidate", keys: unknown[][], actor?: { resourceType: string, resourceId: string, actorId: string } }
 *   | { kind: "inbox", unreadCount: number | null }
 *   | { kind: "checklist", instanceId: string }
 *   | { kind: "profile" } | { kind: "permissions" } | { kind: "membership" } | { kind: "deactivated" }} LivePlan
 */

/**
 * Pure decision for one validated envelope.
 * @param {object} envelope from parseLiveEnvelope
 * @param {{ activeInstanceId: string|null, isOwn: (e: object) => boolean, cachedVersion: (keys: unknown[][], id: string) => number|null }} ctx
 * @returns {LivePlan}
 */
export function planEnvelope(envelope, { activeInstanceId, isOwn, cachedVersion }) {
  if (!envelope || typeof envelope !== "object") return { kind: "ignore", reason: "invalid" };
  // AC-8: the echo of this tab's own write (the cache already has the server's answer).
  if (isOwn(envelope)) return { kind: "ignore", reason: "own" };

  const { event } = envelope;
  // Account-wide events (E9–E12, topic /u/{userId}) carry no instance.
  if (event === "ProfileChanged") return { kind: "profile" };
  if (event === "PermissionsChanged") return { kind: "permissions" };
  if (event === "MembershipChanged") return { kind: "membership" };
  if (event === "UserDeactivated") return { kind: "deactivated" };

  // Everything else belongs to one instance; another instance never refetches this view (SR-L38).
  if (!activeInstanceId || envelope.instanceId === null || String(envelope.instanceId) !== String(activeInstanceId)) {
    return { kind: "ignore", reason: "other_instance" };
  }
  if (event === "ChecklistFeedAdvanced") return { kind: "checklist", instanceId: envelope.instanceId };
  if (event === "InboxChanged") return { kind: "inbox", unreadCount: typeof envelope.unreadCount === "number" ? envelope.unreadCount : null };

  const entityType = ENTITY_OF[envelope.resourceType];
  if (!entityType) return { kind: "ignore", reason: "unknown_resource" };
  if (event === "InstanceDirectoryChanged") {
    // K34: only the user list and access requests are live.
    if (entityType !== "user" && entityType !== "accessRequest") return { kind: "ignore", reason: "not_live_view" };
  } else if (!RESOURCE_EVENTS.has(event) || entityType === "user" || entityType === "accessRequest") {
    return { kind: "ignore", reason: "unknown_event" };
  }

  const keys = queryKeysForChange({ entityType, id: envelope.resourceId, instanceId: envelope.instanceId }, activeInstanceId);
  if (keys.length === 0) return { kind: "ignore", reason: "no_keys" };

  if (VERSION_SKIPPABLE.has(event) && envelope.resourceId !== null && envelope.version !== null) {
    const known = cachedVersion(keys, envelope.resourceId);
    if (known !== null && known >= envelope.version) return { kind: "ignore", reason: "known_version" };
  }

  const plan = { kind: "invalidate", keys };
  if (ACTOR_EVENTS.has(event) && envelope.actorId && envelope.resourceId) {
    plan.actor = { resourceType: envelope.resourceType, resourceId: envelope.resourceId, actorId: envelope.actorId };
  }
  return plan;
}

/**
 * The highest `version` the cache holds for `id` under the first key (the list of that resource), from data
 * the API returned. null = unknown (not cached, no version): then the hint is followed.
 */
export function cachedVersionIn(queryClient, keys, id) {
  const [listKey] = keys;
  if (!listKey) return null;
  let best = null;
  for (const [, data] of queryClient.getQueriesData({ queryKey: listKey })) {
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : null;
    if (!list) continue;
    const item = list.find((entry) => entry && String(entry.id) === String(id));
    const version = Number(item?.version);
    if (Number.isSafeInteger(version) && version >= 1) best = best === null ? version : Math.max(best, version);
  }
  return best;
}

export const COALESCE_MS = 500;
/** Architect decision (AC-10): protective ceiling per key; a later change is never dropped (trailing call). */
export const MIN_REFETCH_INTERVAL_MS = 2_000;
/** A change seen while the key is still fetching waits for that fetch (it may have read the old state). */
const MAX_BUSY_RECHECKS = 20;

/**
 * AC-10 / AC-15 / SR-L45: per query key the first change refetches after a 500 ms coalescing window (leading),
 * further changes are collected into one trailing refetch, at most one every 2 s, and at most one in flight: a
 * refetch due while the key is still fetching waits for it instead of being swallowed by `cancelRefetch: false`.
 * A hidden tab only marks queries stale (AC-11); the focus refetch picks them up.
 * SR-L36/L37: a refetch scheduled in an earlier session epoch is dropped, `clear()` drops all pending ones.
 */
export function createRefetchScheduler({
  queryClient,
  isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden",
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  windowMs = COALESCE_MS,
  minIntervalMs = MIN_REFETCH_INTERVAL_MS,
  pausedUntil = () => 0,
}) {
  const entries = new Map(); // JSON key → { timer, lastRun }

  const run = (id, queryKey, epoch, busyRechecks = 0) => {
    const entry = entries.get(id);
    if (entry) entry.timer = null;
    if ((queryClient.sessionEpoch ?? 0) !== epoch) return;
    const hidden = isHidden();
    if (entry && !hidden && busyRechecks < MAX_BUSY_RECHECKS && queryClient.isFetching?.({ queryKey }) > 0) {
      entry.timer = setTimer(() => run(id, queryKey, epoch, busyRechecks + 1), windowMs);
      return;
    }
    if (entry) entry.lastRun = now();
    void queryClient
      .invalidateQueries({ queryKey, refetchType: hidden ? "none" : "active" }, { cancelRefetch: false })
      .catch(() => {
        // a failed background refetch keeps the data on screen (AC-2)
      });
  };

  return {
    schedule(queryKey) {
      const id = JSON.stringify(queryKey);
      const entry = entries.get(id) ?? { timer: null, lastRun: null };
      entries.set(id, entry);
      if (entry.timer !== null) return;
      const sinceLast = entry.lastRun === null ? Infinity : now() - entry.lastRun;
      // L2W-04: after a 429 of the API the live refetches wait for its Retry-After.
      const delay = Math.max(windowMs, minIntervalMs - sinceLast, pausedUntil() - now());
      const epoch = queryClient.sessionEpoch ?? 0;
      entry.timer = setTimer(() => run(id, queryKey, epoch), delay);
    },
    clear() {
      entries.forEach((entry) => {
        if (entry.timer !== null) clearTimer(entry.timer);
      });
      entries.clear();
    },
    get pending() {
      return [...entries.values()].filter((entry) => entry.timer !== null).length;
    },
  };
}
