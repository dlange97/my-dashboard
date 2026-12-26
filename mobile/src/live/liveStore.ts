// Small in-memory state of the live updates, without a React provider:
// - status: is a stream up (drives the fallback polling);
// - actors: who last changed a resource elsewhere (K30 "Changed by X"), from `actorId` of E1–E5 only;
// - inbox: the unread counter of E8.
// SR-L37: cleared on logout, account switch and instance change. Nothing here is persisted.
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const inboxListeners = new Set<(unreadCount: number) => void>();
const actors = new Map<string, string>(); // `${resourceType}:${resourceId}` → actorId
let connected = false;

function notify(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeLiveStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLiveConnected(next: boolean): void {
  if (connected === next) return;
  connected = next;
  notify();
}

export function isLiveConnected(): boolean {
  return connected;
}

export function useLiveConnected(): boolean {
  return useSyncExternalStore(subscribeLiveStore, isLiveConnected);
}

export function rememberActor(resourceType: string, resourceId: string, actorId: string): void {
  const key = `${resourceType}:${resourceId}`;
  if (actors.get(key) === actorId) return;
  actors.delete(key);
  actors.set(key, actorId);
  if (actors.size > 200) actors.delete(actors.keys().next().value as string);
  notify();
}

export function lastActorOf(resourceType: string, resourceId: string | number | null | undefined): string | null {
  if (resourceId === null || resourceId === undefined) return null;
  return actors.get(`${resourceType}:${resourceId}`) ?? null;
}

export function onLiveInbox(listener: (unreadCount: number) => void): () => void {
  inboxListeners.add(listener);
  return () => {
    inboxListeners.delete(listener);
  };
}

export function emitLiveInbox(unreadCount: number): void {
  inboxListeners.forEach((listener) => listener(unreadCount));
}

export function clearLiveState(): void {
  if (actors.size === 0) return;
  actors.clear();
  notify();
}
