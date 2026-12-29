// Wires the live stream of the signed-in user to the app (L3, mobile twin of frontend/src/live/useLiveUpdates.js):
// the stream only in the foreground (AC-12), silent refetches, the inbox counter (E8), checklist sync (E7),
// profile / permissions / membership (E9–E11), the deactivation check (E12, K33: the API decides, SR-L39),
// catch-up after every reconnect and a slow safety poll without a stream. Mounted once, inside AuthProvider.
import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import type { LiveEnvelope, LiveStatus } from "@mydashboard/sync-core";
import api, { refreshSessionOutcome, setOnRateLimited } from "../api/api";
import { sessionUserId } from "../api/session";
import { useAuth } from "../context/AuthContext";
import { invalidateAllLive, peekLive } from "./liveBus";
import { createLiveConnection } from "./liveClient";
import { nudgeLive, pauseLive, renewLive, resumeLive, startLive, stopLive } from "./liveController";
import { planEnvelope } from "./liveEvents";
import { createRefetchScheduler } from "./liveScheduler";
import { clearLiveState, emitLiveInbox, rememberActor, setLiveConnected, useLiveConnected } from "./liveStore";
import { LIVE } from "./invalidate";
import { isOwnOrigin } from "./originId";

/** A stream that is back within this time does not count as "down" (no polling flap). */
export const DOWN_GRACE_MS = 10_000;
/** Back in the foreground without a stream after this long: catch up anyway (hub down). */
export const RESUME_CATCH_UP_MS = 5_000;
/** L2W-04: after a failure (hub restart: everyone behind one NAT at once) the catch-up waits 0–30 s. */
export const CATCH_UP_JITTER_MS = 30_000;
export const CATCH_UP_MIN_INTERVAL_MS = 5_000;
export const SAFETY_POLL_MS = 5 * 60_000;
export const SAFETY_POLL_JITTER_MS = 30_000;
/** L2W-01: E9–E11 are coalesced (2 s quiet, max 10 s), at most one handling per 30 s, spread over 0–10 s. */
export const ACCOUNT_DEBOUNCE_MS = 2_000;
export const ACCOUNT_MAX_WAIT_MS = 10_000;
export const ACCOUNT_MIN_INTERVAL_MS = 30_000;
export const ACCOUNT_JITTER_MS = 10_000;
const API_PAUSE_DEFAULT_MS = 30_000;
const API_PAUSE_MAX_MS = 15 * 60_000;

const PLANNED = new Set(["planned", "renew", "expired", "resume"]);

type Timer = ReturnType<typeof setTimeout> | null;
type AccountKind = "profile" | "permissions" | "membership";

function cancel(timer: Timer): null {
  if (timer !== null) clearTimeout(timer);
  return null;
}

const inForeground = () => AppState.currentState === "active" || AppState.currentState == null;

const freshStream = () => ({
  missed: false, // something may have been missed: the next `open` catches up
  lastReason: null as string | null,
  downTimer: null as Timer,
  catchUpTimer: null as Timer,
  resumeTimer: null as Timer,
  lastCatchUpAt: 0,
});
const freshAccount = () => ({
  kinds: new Set<AccountKind>(),
  firstAt: null as number | null,
  debounceTimer: null as Timer,
  runTimer: null as Timer,
  lastRunAt: null as number | null,
});

export function useLiveUpdates({ random = Math.random }: { random?: () => number } = {}): void {
  const { user, isAuthenticated, refreshProfile } = useAuth();
  // CM-03: the user of the stream is the one of the access token, not a cached profile.
  const userId = isAuthenticated && user?.id && sessionUserId() === user.id ? user.id : null;
  const instanceId = user?.instanceId ?? null;
  const connected = useLiveConnected();

  const ctx = useRef({ instanceId, refreshProfile });
  ctx.current = { instanceId, refreshProfile };
  const apiPause = useRef(0);
  const scheduler = useRef<ReturnType<typeof createRefetchScheduler> | null>(null);
  if (scheduler.current === null) scheduler.current = createRefetchScheduler({ pausedUntil: () => apiPause.current });
  const stream = useRef(freshStream());
  const account = useRef(freshAccount());
  /** SR-L36: bumped when the user changes; late steps of an older session stop. */
  const epoch = useRef(0);

  const catchUp = (delayMs: number) => {
    const state = stream.current;
    if (state.catchUpTimer !== null) return;
    const now = Date.now();
    const delay = Math.max(delayMs, apiPause.current - now, state.lastCatchUpAt + CATCH_UP_MIN_INTERVAL_MS - now, 0);
    state.catchUpTimer = setTimeout(() => {
      state.catchUpTimer = null;
      state.lastCatchUpAt = Date.now();
      invalidateAllLive();
    }, delay);
  };

  const runAccount = async (kinds: Set<AccountKind>) => {
    const mine = epoch.current;
    if (kinds.has("permissions")) {
      // E10: permissions are claims of the access token, topics of the subscriber token.
      if ((await refreshSessionOutcome()) === "rejected") {
        await api.me(); // the K1 path signs out
        return;
      }
    }
    await ctx.current.refreshProfile();
    if (epoch.current !== mine) return;
    if (kinds.has("permissions") || kinds.has("membership")) renewLive();
  };

  const queueAccount = (kind: AccountKind) => {
    const state = account.current;
    state.kinds.add(kind);
    if (state.runTimer !== null) return;
    const now = Date.now();
    if (state.firstAt === null) state.firstAt = now;
    cancel(state.debounceTimer);
    const quiet = Math.max(0, Math.min(ACCOUNT_DEBOUNCE_MS, state.firstAt + ACCOUNT_MAX_WAIT_MS - now));
    state.debounceTimer = setTimeout(() => {
      state.debounceTimer = null;
      state.firstAt = null;
      const floor = state.lastRunAt === null ? 0 : Math.max(0, state.lastRunAt + ACCOUNT_MIN_INTERVAL_MS - Date.now());
      state.runTimer = setTimeout(
        () => {
          state.runTimer = null;
          state.lastRunAt = Date.now();
          const kinds = state.kinds;
          state.kinds = new Set();
          runAccount(kinds).catch(() => {});
        },
        floor + Math.floor(random() * ACCOUNT_JITTER_MS),
      );
    }, quiet);
  };

  const onEnvelope = (envelope: LiveEnvelope) => {
    const plan = planEnvelope(envelope, { activeInstanceId: ctx.current.instanceId, isOwn: isOwnOrigin, peek: peekLive });
    switch (plan.kind) {
      case "invalidate":
        if (plan.actor) rememberActor(plan.actor.resourceType, plan.actor.resourceId, plan.actor.actorId);
        scheduler.current?.schedule(plan.keys);
        break;
      case "inbox":
        if (plan.unreadCount !== null) emitLiveInbox(plan.unreadCount);
        scheduler.current?.schedule([LIVE.inbox]);
        break;
      case "profile":
      case "permissions":
      case "membership":
        queueAccount(plan.kind);
        break;
      case "deactivated":
        // E12 is a hint (SR-L39): the API answers 401 for a deactivated account and the session path signs out
        // and wipes; a forged E12 changes nothing.
        api.me().catch(() => {});
        break;
      default:
        break;
    }
  };

  const onStatus = (status: LiveStatus) => {
    const state = stream.current;
    if (status.state === "open") {
      state.downTimer = cancel(state.downTimer);
      state.resumeTimer = cancel(state.resumeTimer);
      if (state.missed) catchUp(PLANNED.has(state.lastReason ?? "") ? 0 : Math.floor(random() * CATCH_UP_JITTER_MS));
      state.missed = true; // from now on a new `open` means there was a gap
      state.lastReason = null;
      setLiveConnected(true);
      return;
    }
    // "stopped" is our own pause or sign-out: handled where it is caused
    if (status.state === "stopped") return;
    if (status.reason) {
      state.lastReason = status.reason;
      state.missed = true; // also a stream that never opened: the first `open` catches up
    }
    if (status.state === "unauthorized") {
      state.downTimer = cancel(state.downTimer);
      setLiveConnected(false);
      return;
    }
    if (state.downTimer === null) {
      state.downTimer = setTimeout(() => {
        state.downTimer = null;
        setLiveConnected(false);
      }, DOWN_GRACE_MS);
    }
  };

  const handlers = useRef({ onEnvelope, onStatus, catchUp });
  handlers.current = { onEnvelope, onStatus, catchUp };

  // One stream per signed-in user, only while the app is in the foreground.
  useEffect(() => {
    if (!userId) return undefined;
    stream.current = freshStream();
    let active = inForeground();
    startLive(() =>
      createLiveConnection({
        onEnvelope: (envelope) => handlers.current.onEnvelope(envelope),
        onStatus: (status) => handlers.current.onStatus(status),
      }),
    );
    if (active) resumeLive();

    const appState = AppState.addEventListener("change", (next) => {
      const state = stream.current;
      if (next !== "active") {
        if (!active) return;
        active = false;
        pauseLive();
        // AC-12: nothing runs in the background; the return catches up
        scheduler.current?.clear();
        state.downTimer = cancel(state.downTimer);
        state.catchUpTimer = cancel(state.catchUpTimer);
        state.resumeTimer = cancel(state.resumeTimer);
        state.missed = true;
        return;
      }
      if (active) return;
      active = true;
      state.lastReason = "resume";
      resumeLive();
      state.resumeTimer = setTimeout(() => {
        state.resumeTimer = null;
        handlers.current.catchUp(0);
      }, RESUME_CATCH_UP_MS);
    });
    let online: boolean | null = null;
    const offNet = NetInfo.addEventListener((net) => {
      const now = net.isConnected !== false && net.isInternetReachable !== false;
      if (now && online === false && active) nudgeLive();
      online = now;
    });
    setOnRateLimited((retryAfter) => {
      const seconds = Number(retryAfter);
      const pause = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, API_PAUSE_MAX_MS) : API_PAUSE_DEFAULT_MS;
      apiPause.current = Math.max(apiPause.current, Date.now() + pause);
    });

    return () => {
      appState.remove();
      offNet();
      setOnRateLimited(null);
      stopLive();
      epoch.current += 1;
      const state = stream.current;
      cancel(state.downTimer);
      cancel(state.catchUpTimer);
      cancel(state.resumeTimer);
      cancel(account.current.debounceTimer);
      cancel(account.current.runTimer);
      account.current = freshAccount();
      apiPause.current = 0;
    };
  }, [userId]);

  // SR-L37: an instance switch drops what was pending for the old one (the stream covers all instances, D-L3).
  useEffect(() => {
    const pending = scheduler.current;
    return () => {
      pending?.clear();
      clearLiveState();
      stream.current.catchUpTimer = cancel(stream.current.catchUpTimer);
    };
  }, [userId, instanceId]);

  // Safety poll (SR-L45): only while no stream is up and the app is in the foreground.
  useEffect(() => {
    if (!userId || connected) return undefined;
    let timer: Timer = null;
    const arm = () => {
      const delay = SAFETY_POLL_MS + Math.floor((random() * 2 - 1) * SAFETY_POLL_JITTER_MS);
      timer = setTimeout(() => {
        if (inForeground()) handlers.current.catchUp(0);
        arm();
      }, delay);
    };
    arm();
    return () => {
      cancel(timer);
    };
  }, [userId, connected, random]);
}
