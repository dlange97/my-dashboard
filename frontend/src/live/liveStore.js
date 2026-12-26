// Small in-memory state of the live updates, shared by the app's widgets without a React provider:
// - status: is a stream up in this browser (own or the leader tab's): drives the fallback polling;
// - actors: who last changed a resource elsewhere (K30 "Changed by X"), from `actorId` of E1–E5 only;
// - bus: hints for widgets outside TanStack Query (inbox E8, checklists E7, catch-up).
// SR-L37: cleared together with the query cache (logout, instance switch). Nothing here is persisted.
import { useSyncExternalStore } from "react";

const listeners = new Set();
let connected = false;
const actors = new Map(); // `${resourceType}:${resourceId}` → actorId
let version = 0;

function notify() {
  version += 1;
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore
    }
  });
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setLiveConnected(next) {
  if (connected === next) return;
  connected = next;
  notify();
}

export function isLiveConnected() {
  return connected;
}

/** true while a hub stream delivers updates to this tab (polling fallbacks pause, AC-14). */
export function useLiveConnected() {
  return useSyncExternalStore(subscribe, () => connected, () => false);
}

const actorKey = (resourceType, resourceId) => `${resourceType}:${resourceId}`;

export function rememberActor(resourceType, resourceId, actorId) {
  if (!resourceId || !actorId) return;
  const key = actorKey(resourceType, resourceId);
  if (actors.get(key) === actorId) return;
  actors.delete(key);
  actors.set(key, actorId);
  if (actors.size > 200) actors.delete(actors.keys().next().value);
  notify();
}

export function lastActorOf(resourceType, resourceId) {
  if (resourceId === undefined || resourceId === null) return null;
  return actors.get(actorKey(resourceType, String(resourceId))) ?? null;
}

/** actorId of the last change of this resource made by someone else (null when unknown). */
export function useLastActor(resourceType, resourceId) {
  return useSyncExternalStore(
    subscribe,
    () => lastActorOf(resourceType, resourceId),
    () => null,
  );
}

// ── bus ──────────────────────────────────────────────────────────────────────────────────────────────────────
const handlers = new Map(); // topic → Set

/** topic: "inbox" ({ unreadCount? }), "checklist" ({ instanceId }), "catch-up" ({}) */
export function onLive(topic, handler) {
  if (!handlers.has(topic)) handlers.set(topic, new Set());
  handlers.get(topic).add(handler);
  return () => handlers.get(topic)?.delete(handler);
}

export function emitLive(topic, payload = {}) {
  handlers.get(topic)?.forEach((handler) => {
    try {
      handler(payload);
    } catch {
      // a faulty widget must not stop the others
    }
  });
}

/** SR-L37: everything of the previous session or instance goes. */
export function clearLiveState() {
  const changed = actors.size > 0;
  actors.clear();
  if (changed) notify();
}

export function liveStoreVersionForTests() {
  return version;
}
