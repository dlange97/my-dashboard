import { queryKeys } from "../api/queryClient";

/**
 * The one place where a future server push ("entity X changed") turns into
 * TanStack Query invalidations. No transport here: whoever receives a
 * notification later calls `invalidateForChange(queryClient, change, instanceId)`.
 *
 * A notification carries identifiers only. It never writes data into the
 * cache: the affected queries refetch through the authenticated API, so the
 * UI shows nothing the API would not return to this user. Unknown entity
 * types, malformed input and changes of another instance are ignored.
 *
 * Checklists are not here on purpose: they sync through packages/sync-core
 * (records + queue in IndexedDB), not through TanStack Query.
 */
const ENTITY_KEYS = Object.freeze({
  todo: (instanceId) => [queryKeys.todos(instanceId)],
  shoppingList: (instanceId) => [queryKeys.shoppingLists(instanceId)],
  shoppingProduct: (instanceId) => [queryKeys.shoppingLists(instanceId)],
  note: (instanceId) => [queryKeys.notes(instanceId), queryKeys.notesTrash(instanceId)],
  event: (instanceId) => [queryKeys.events(instanceId)],
  route: (instanceId) => [queryKeys.mapRoutes(instanceId)],
  mapPoint: (instanceId) => [queryKeys.mapPoints(instanceId)],
  // the prefix covers the audit trail as well
  aiIntegration: (instanceId) => [queryKeys.aiIntegrations(instanceId)],
  user: (instanceId) => [queryKeys.users(instanceId)],
  accessRequest: (instanceId) => [queryKeys.accessRequestsCount(instanceId)],
  instance: () => [queryKeys.myInstances()],
});

export const LIVE_ENTITY_TYPES = Object.freeze(Object.keys(ENTITY_KEYS));

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function validInstanceId(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0;
  return typeof value === "string" && ID_PATTERN.test(value);
}

function validId(value) {
  if (value === undefined || value === null) return true; // "something of this type changed"
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0;
  return typeof value === "string" && ID_PATTERN.test(value);
}

/**
 * Pure mapping: `{ entityType, id?, instanceId }` (instanceId required except for `instance`) → list of query key
 * prefixes to invalidate for the active instance. Returns [] when the change
 * must be ignored.
 *
 * @param {{ entityType?: unknown, id?: unknown, instanceId?: unknown }} change
 * @param {string|number|null|undefined} activeInstanceId
 * @returns {Array<Array<unknown>>}
 */
export function queryKeysForChange(change, activeInstanceId) {
  if (!change || typeof change !== "object") return [];
  const { entityType, id, instanceId } = change;
  if (typeof entityType !== "string" || !Object.prototype.hasOwnProperty.call(ENTITY_KEYS, entityType)) return [];
  if (!validId(id)) return [];
  if (entityType !== "instance") {
    if (activeInstanceId === undefined || activeInstanceId === null || activeInstanceId === "") return [];
    // L0W-04 (SR-L38): an instance-bound change must name its instance; a missing one is a
    // broken envelope, not "the active instance". Another instance never touches this cache.
    if (!validInstanceId(instanceId) || String(instanceId) !== String(activeInstanceId)) return [];
  }
  return ENTITY_KEYS[entityType](activeInstanceId);
}

/**
 * Invalidates what `change` affects. Active queries refetch in the background
 * (the UI keeps showing the cached data, see QueryBoundary); a fetch already
 * in flight is not cancelled, so a burst of notifications costs one request.
 *
 * @returns {Promise<number>} how many key prefixes were invalidated
 */
export async function invalidateForChange(queryClient, change, activeInstanceId) {
  const keys = queryKeysForChange(change, activeInstanceId);
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false })));
  return keys.length;
}
