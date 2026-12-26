// One hub stream per browser (SR-L44, AC-16): the leader tab (Web Lock "mydashboard-live") holds the connection
// and forwards each envelope over BroadcastChannel; the other tabs never connect. Dev runs HTTP/1.1, where every
// stream per tab would eat one of the 6 connections of the origin.
// - Only a visible tab asks for the lock. A hidden tab gives up a pending request at once and its leadership after
//   `hiddenCloseMs` (web), so a visible tab can take over; when none is left nothing is connected. Desktop keeps
//   its stream while minimised (K29, SR-L47): `keepWhenHidden`.
// - Without Web Locks (old browsers, tests) every tab is its own leader.
// - Followers re-validate what they receive (same origin, but still only a hint, SR-L41) and ignore another user.
import { parseLiveEnvelope } from "@mydashboard/sync-core";

export const LIVE_LOCK = "mydashboard-live";
export const LIVE_CHANNEL = "mydashboard-live";
/** "kilka minut" (requirements): a hidden web tab closes its stream after 5 minutes. */
export const HIDDEN_CLOSE_MS = 5 * 60_000;
/** L2W-01: what the leader may announce after handling E9–E11 (followers adopt, they do not ask the server). */
export const ACCOUNT_KINDS = Object.freeze(["profile", "permissions", "membership"]);

function isHidden(doc) {
  return doc?.visibilityState === "hidden";
}

/**
 * @param {{
 *   createConnection: (handlers: { onEnvelope: Function, onStatus: Function }) => { start(): void, stop(): void, renew(): void, nudge(): void },
 *   onEnvelope: (envelope: object) => void,
 *   onStatus: (status: { state: string, reason?: string }, meta: { leader: boolean }) => void,
 *   onAccount?: (kinds: string[]) => void,
 *   locks?: LockManager | null, channelFactory?: ((name: string) => BroadcastChannel) | null,
 *   doc?: Document, win?: Window, keepWhenHidden?: boolean, hiddenCloseMs?: number,
 *   setTimer?: Function, clearTimer?: Function,
 * }} options
 */
export function createLiveCoordinator({
  createConnection,
  onEnvelope,
  onStatus,
  onAccount = () => {},
  locks = typeof navigator !== "undefined" ? navigator.locks ?? null : null,
  channelFactory = typeof BroadcastChannel !== "undefined" ? (name) => new BroadcastChannel(name) : null,
  doc = typeof document !== "undefined" ? document : undefined,
  win = typeof window !== "undefined" ? window : undefined,
  keepWhenHidden = false,
  hiddenCloseMs = HIDDEN_CLOSE_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  let userId = null;
  let channel = null;
  let connection = null;
  let leader = false;
  let releaseLock = null;
  let lockRequest = null; // AbortController of a pending lock request
  let hiddenTimer = null;
  let leaderStatus = null;

  const post = (message) => {
    try {
      channel?.postMessage({ ...message, userId });
    } catch {
      // channel closed
    }
  };

  const reportStatus = (status, fromLeader) => {
    try {
      onStatus(status, { leader: fromLeader });
    } catch {
      // a faulty listener must not break the stream
    }
  };

  const deliver = (envelope) => {
    try {
      onEnvelope(envelope);
    } catch {
      // see reportStatus
    }
  };

  const becomeLeader = () => {
    leader = true;
    connection = createConnection({
      onEnvelope: (envelope) => {
        deliver(envelope);
        post({ type: "envelope", envelope });
      },
      onStatus: (status) => {
        leaderStatus = { state: status.state, ...(status.reason ? { reason: status.reason } : {}) };
        reportStatus(leaderStatus, true);
        post({ type: "status", status: leaderStatus });
      },
    });
    connection.start();
  };

  const resign = () => {
    if (connection) connection.stop();
    connection = null;
    if (leader) post({ type: "status", status: { state: "stopped" } });
    leader = false;
    leaderStatus = null;
    const release = releaseLock;
    releaseLock = null;
    release?.();
  };

  const cancelLockRequest = () => {
    lockRequest?.abort();
    lockRequest = null;
  };

  const requestLeadership = () => {
    if (!userId || leader || lockRequest) return;
    if (!locks?.request) {
      becomeLeader();
      return;
    }
    const controller = new AbortController();
    lockRequest = controller;
    const forUser = userId;
    locks
      .request(LIVE_LOCK, { signal: controller.signal }, () => {
        if (lockRequest === controller) lockRequest = null;
        if (userId !== forUser || controller.signal.aborted) return undefined; // stopped meanwhile: release at once
        return new Promise((resolve) => {
          releaseLock = resolve;
          becomeLeader();
          if (isHidden(doc) && !keepWhenHidden) armHiddenTimer();
        });
      })
      .catch(() => {
        // AbortError: the request was withdrawn (hidden, stopped)
        if (lockRequest === controller) lockRequest = null;
      });
  };

  const armHiddenTimer = () => {
    if (hiddenTimer !== null || keepWhenHidden) return;
    hiddenTimer = setTimer(() => {
      hiddenTimer = null;
      if (isHidden(doc)) resign();
    }, hiddenCloseMs);
  };

  const disarmHiddenTimer = () => {
    if (hiddenTimer !== null) clearTimer(hiddenTimer);
    hiddenTimer = null;
  };

  const onVisibility = () => {
    if (!userId) return;
    if (isHidden(doc)) {
      if (keepWhenHidden) return;
      cancelLockRequest();
      if (leader) armHiddenTimer();
      return;
    }
    disarmHiddenTimer();
    if (!leader) requestLeadership();
  };

  const onOnline = () => connection?.nudge();

  const onMessage = (event) => {
    const message = event?.data;
    if (!message || typeof message !== "object" || message.userId !== userId || !userId) return;
    if (message.type === "envelope" && !leader) {
      // A plain object from structured clone: re-checked like data from the hub.
      let text;
      try {
        text = JSON.stringify(message.envelope);
      } catch {
        return;
      }
      const check = parseLiveEnvelope(text);
      if (check.ok) deliver(check.envelope);
    } else if (message.type === "status" && !leader) {
      const state = typeof message.status?.state === "string" ? message.status.state : null;
      if (state) reportStatus({ state, ...(typeof message.status.reason === "string" ? { reason: message.status.reason } : {}) }, false);
    } else if (message.type === "hello" && leader && leaderStatus) {
      post({ type: "status", status: leaderStatus });
    } else if (message.type === "renew" && leader) {
      connection?.renew();
    } else if (message.type === "account" && !leader && Array.isArray(message.kinds)) {
      const kinds = ACCOUNT_KINDS.filter((kind) => message.kinds.includes(kind));
      if (kinds.length === 0) return;
      try {
        onAccount(kinds);
      } catch {
        // see reportStatus
      }
    }
  };

  return {
    /** Starts for `id` (the signed-in user); a call for another user restarts. */
    start(id) {
      if (!id) return;
      if (userId === id) return;
      if (userId) this.stop();
      userId = id;
      if (channelFactory) {
        try {
          channel = channelFactory(LIVE_CHANNEL);
          channel.unref?.();
          channel.onmessage = onMessage;
        } catch {
          channel = null;
        }
      }
      doc?.addEventListener?.("visibilitychange", onVisibility);
      win?.addEventListener?.("online", onOnline);
      post({ type: "hello" });
      if (!isHidden(doc) || keepWhenHidden) requestLeadership();
    },

    /** SR-L35: the stream closes first (and the in-memory desktop token goes with it), synchronously. */
    stop() {
      if (!userId) return;
      cancelLockRequest();
      disarmHiddenTimer();
      resign();
      doc?.removeEventListener?.("visibilitychange", onVisibility);
      win?.removeEventListener?.("online", onOnline);
      try {
        channel?.close();
      } catch {
        // already closed
      }
      channel = null;
      userId = null;
    },

    /** L2W-01: the leader tells the other tabs that it has re-read the account (they take the stored profile). */
    announceAccount(kinds) {
      if (!leader) return;
      post({ type: "account", kinds: ACCOUNT_KINDS.filter((kind) => kinds.includes(kind)) });
    },

    /** New token and stream (E10, E11); a follower asks the leader. */
    renew() {
      if (leader) connection?.renew();
      else post({ type: "renew" });
    },

    get isLeader() {
      return leader;
    },

    get userId() {
      return userId;
    },
  };
}
