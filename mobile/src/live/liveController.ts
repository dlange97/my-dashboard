// The one live connection of the app (module singleton), so the session code can close it synchronously before
// anything else on logout, account switch or a forced sign-out (SR-L35). No native imports here: the host
// (useLiveUpdates) injects how a connection is made.
import type { LiveConnection } from "@mydashboard/sync-core";
import { clearActorNames } from "./actorNames";
import { clearLiveState, setLiveConnected } from "./liveStore";
import { resetClientOrigin } from "./originId";

let connection: LiveConnection | null = null;

/** A new session: the previous stream and token are gone first. Not connected until `resumeLive()`. */
export function startLive(create: () => LiveConnection): void {
  connection?.stop();
  connection = create();
}

/** Foreground: connect (no-op while already connected). */
export function resumeLive(): void {
  connection?.start();
}

/** Left the foreground (AC-12): the stream closes now; the token stays in memory for the return. */
export function pauseLive(): void {
  connection?.stop({ keepToken: true });
  setLiveConnected(false);
}

/** E10 / E11: other permissions or instances need other topics, so a new token. */
export function renewLive(): void {
  connection?.renew();
}

/** The network is back: skip the remaining backoff (SR-L47). */
export function nudgeLive(): void {
  connection?.nudge();
}

/** SR-L35/L37: stream closed and token forgotten first, then everything the session left in memory. Idempotent. */
export function stopLive(): void {
  const current = connection;
  connection = null;
  current?.stop();
  setLiveConnected(false);
  clearLiveState();
  clearActorNames();
  resetClientOrigin();
}
