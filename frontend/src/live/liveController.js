// The one live connection of this tab (module singleton), so the session code can close it synchronously before
// anything else on logout, account switch or a forced sign-out (SR-L35) without going through React.
import { createLiveConnection } from "./liveClient";
import { createLiveCoordinator } from "./liveCoordinator";
import { clearLiveState, setLiveConnected } from "./liveStore";
import { resetClientOrigin } from "./originId";

let active = null;
let connectionFactory = createLiveConnection;
const rejected = new Map(); // reason → count (diagnostics only, never logged with data)

function countRejected(reason) {
  rejected.set(reason, (rejected.get(reason) ?? 0) + 1);
}

/** Starts (or restarts for another user) the coordinated stream of this tab. */
export function startLive({ userId, onEnvelope, onStatus, onAccount, keepWhenHidden = false, coordinatorOptions = {} }) {
  stopLive();
  active = createLiveCoordinator({
    createConnection: (handlers) => connectionFactory({ ...handlers, onRejected: countRejected }),
    onEnvelope,
    onStatus,
    onAccount,
    keepWhenHidden,
    ...coordinatorOptions,
  });
  active.start(userId);
  return active;
}

/** SR-L35/L37: stream closed and in-memory token dropped first, then the live state of the session. Idempotent.
 * L2W-07: the next session of this tab gets a new X-Client-Origin. */
export function stopLive() {
  const coordinator = active;
  active = null;
  coordinator?.stop();
  setLiveConnected(false);
  clearLiveState();
  resetClientOrigin();
}

export function liveCoordinator() {
  return active;
}

/** Counts of dropped events per reason (SR-L41 metric). */
export function liveRejectedCounts() {
  return Object.fromEntries(rejected);
}

/** Tests: replaces how a connection is made (null = the real one). */
export function setLiveConnectionFactoryForTests(factory) {
  connectionFactory = factory ?? createLiveConnection;
}
