// Wires the live stream of the signed-in user to the app (L2): coalesced, invisible refetches (L0, AC-1…AC-16),
// the inbox counter (E8), checklist sync (E7), profile/permissions/membership (E9–E11) and the deactivation
// check (E12, K33: the API decides, SR-L39). Mounted once, inside AuthProvider and QueryClientProvider.
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RecentIds } from "@mydashboard/sync-core";
import api, { refreshSession } from "../api/api";
import { queryKeys } from "../api/queryClient";
import { useOptionalAuth } from "../context/AuthContext";
import { IS_DESKTOP } from "../platform";
import { liveCoordinator, startLive, stopLive } from "./liveController";
import { cachedVersionIn, createRefetchScheduler, planEnvelope } from "./liveEvents";
import { clearLiveState, emitLive, rememberActor, setLiveConnected, useLiveConnected } from "./liveStore";
import { isOwnOrigin } from "./originId";
import { sessionEpochOf } from "./useSessionWrite";

/** A stream that is back within this time after a planned close does not count as "down" (no polling flap). */
export const DOWN_GRACE_MS = 10_000;
/** SR-L45 / L2W-04: after a failure (hub restart: everyone behind one NAT at once) the catch-up waits 0–30 s. */
export const CATCH_UP_JITTER_MS = 30_000;
/** SR-L45: safety poll only without a stream and with the app visible: 5 min ± 30 s. */
export const SAFETY_POLL_MS = 5 * 60_000;
export const SAFETY_POLL_JITTER_MS = 30_000;
/**
 * L2W-01: E9–E11 (one role change reaches every holder of the role at once) are coalesced per tab: 2 s of quiet
 * (at most 10 s after the first one), at most one handling per 30 s, then a random 0–10 s spread before the
 * refresh / new subscriber token. Only the tab that owns the stream asks the server; the others take the result.
 */
export const ACCOUNT_DEBOUNCE_MS = 2_000;
export const ACCOUNT_MAX_WAIT_MS = 10_000;
export const ACCOUNT_MIN_INTERVAL_MS = 30_000;
export const ACCOUNT_JITTER_MS = 10_000;
/** L2W-04: a 429 of the API without Retry-After pauses live refetches this long; a Retry-After is capped. */
const API_PAUSE_DEFAULT_MS = 30_000;
const API_PAUSE_MAX_MS = 15 * 60_000;

const PLANNED = new Set(["planned", "renew", "expired"]);
const ACCOUNT_PLANS = new Set(["profile", "permissions", "membership"]);

function hidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

const freshStream = () => ({ sawOpen: false, lastReason: null, downTimer: null, catchUpTimer: null });
const freshAccount = () => ({ kinds: new Set(), firstAt: null, debounceTimer: null, runTimer: null, lastRunAt: null });

export function useLiveUpdates({ random = Math.random } = {}) {
  const queryClient = useQueryClient();
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const userId = user?.id ?? null;
  const instanceId = user?.instanceId ?? null;
  const connected = useLiveConnected();

  const ctx = useRef({});
  ctx.current = { instanceId, refreshProfile: auth?.refreshProfile, adoptStoredProfile: auth?.adoptStoredProfile };
  const apiPause = useRef(0); // epoch ms until which live refetches wait (429 of the API, L2W-04)
  const scheduler = useRef(null);
  if (scheduler.current === null) {
    scheduler.current = createRefetchScheduler({ queryClient, pausedUntil: () => apiPause.current });
  }
  const seen = useRef(new RecentIds(512));
  const stream = useRef(freshStream());
  const account = useRef(freshAccount());

  // AC-13 / SR-L45: what changed while we were not listening comes from the API, never from hub history.
  const catchUp = (delayMs) => {
    const state = stream.current;
    if (state.catchUpTimer !== null) return;
    const epoch = sessionEpochOf(queryClient);
    const delay = Math.max(delayMs, apiPause.current - Date.now());
    state.catchUpTimer = setTimeout(() => {
      state.catchUpTimer = null;
      if (sessionEpochOf(queryClient) !== epoch) return;
      void queryClient.invalidateQueries({ refetchType: hidden() ? "none" : "active" }, { cancelRefetch: false }).catch(() => {});
      emitLive("catch-up");
    }, delay);
  };

  // L2W-01: the stream owner handles the account once; the new stream's `open` brings the one catch-up.
  const runAccount = (kinds, epoch) => {
    const coordinator = liveCoordinator();
    if (!coordinator?.isLeader || sessionEpochOf(queryClient) !== epoch) return; // the leader's tab does it
    const permissions = kinds.has("permissions");
    const membership = kinds.has("membership");
    void (async () => {
      if (permissions) {
        // E10: permissions are claims of the access token, topics of the subscriber token.
        const result = await refreshSession();
        if (result?.outcome === "expired") {
          await api.me(); // the K1 path signs out
          return;
        }
      }
      await ctx.current.refreshProfile?.();
      if (sessionEpochOf(queryClient) !== epoch || liveCoordinator() !== coordinator) return;
      if (membership) scheduler.current.schedule(queryKeys.myInstances());
      coordinator.announceAccount([...kinds]);
      if (permissions || membership) coordinator.renew();
    })().catch(() => {});
  };

  const queueAccount = (kind) => {
    const state = account.current;
    state.kinds.add(kind);
    if (state.runTimer !== null) return; // already due: the pending run takes this kind too
    const now = Date.now();
    if (state.firstAt === null) state.firstAt = now;
    if (state.debounceTimer !== null) clearTimeout(state.debounceTimer);
    const quiet = Math.max(0, Math.min(ACCOUNT_DEBOUNCE_MS, state.firstAt + ACCOUNT_MAX_WAIT_MS - now));
    const epoch = sessionEpochOf(queryClient);
    state.debounceTimer = setTimeout(() => {
      state.debounceTimer = null;
      state.firstAt = null;
      const at = Date.now();
      const floor = state.lastRunAt === null ? 0 : Math.max(0, state.lastRunAt + ACCOUNT_MIN_INTERVAL_MS - at);
      state.runTimer = setTimeout(() => {
        state.runTimer = null;
        state.lastRunAt = Date.now();
        const kinds = state.kinds;
        state.kinds = new Set();
        runAccount(kinds, epoch);
      }, floor + Math.floor(random() * ACCOUNT_JITTER_MS));
    }, quiet);
  };

  // A follower: the leader has re-read the account; take the stored profile, never ask the server again.
  const onAccount = (kinds) => {
    ctx.current.adoptStoredProfile?.();
    if (kinds.includes("membership")) scheduler.current.schedule(queryKeys.myInstances());
  };

  const onEnvelope = (envelope) => {
    if (!seen.current.add(envelope.eventId)) return; // D-L4: a replay or a second delivery
    const plan = planEnvelope(envelope, {
      activeInstanceId: ctx.current.instanceId,
      isOwn: isOwnOrigin,
      cachedVersion: (keys, id) => cachedVersionIn(queryClient, keys, id),
    });
    if (ACCOUNT_PLANS.has(plan.kind)) {
      queueAccount(plan.kind);
      return;
    }
    switch (plan.kind) {
      case "invalidate":
        if (plan.actor) rememberActor(plan.actor.resourceType, plan.actor.resourceId, plan.actor.actorId);
        plan.keys.forEach((key) => scheduler.current.schedule(key));
        break;
      case "inbox":
        emitLive("inbox", { unreadCount: plan.unreadCount });
        break;
      case "checklist":
        emitLive("checklist", { instanceId: plan.instanceId });
        break;
      case "deactivated":
        // E12 is a hint (SR-L39): the API answers 401 for a deactivated account (K33, D-L10) and the session path
        // signs out and wipes; a forged E12 changes nothing.
        void api.me().catch(() => {});
        break;
      default:
        break;
    }
  };

  const onStatus = (status) => {
    const state = stream.current;
    if (status.state === "open") {
      if (state.downTimer !== null) clearTimeout(state.downTimer);
      state.downTimer = null;
      if (state.sawOpen) catchUp(PLANNED.has(state.lastReason) ? 0 : Math.floor(random() * CATCH_UP_JITTER_MS));
      state.sawOpen = true;
      state.lastReason = null;
      setLiveConnected(true);
      return;
    }
    if (status.reason) state.lastReason = status.reason;
    if (status.state === "stopped" || status.state === "unauthorized") {
      if (state.downTimer !== null) clearTimeout(state.downTimer);
      state.downTimer = null;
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

  const handlers = useRef({ onEnvelope, onStatus, onAccount });
  handlers.current = { onEnvelope, onStatus, onAccount };

  // One stream per signed-in user; a new user (account switch) starts from nothing.
  useEffect(() => {
    if (!userId) return undefined;
    const state = stream.current;
    startLive({
      userId,
      keepWhenHidden: IS_DESKTOP,
      onEnvelope: (envelope) => handlers.current.onEnvelope(envelope),
      onStatus: (status, meta) => handlers.current.onStatus(status, meta),
      onAccount: (kinds) => handlers.current.onAccount(kinds),
    });
    return () => {
      stopLive();
      if (state.downTimer !== null) clearTimeout(state.downTimer);
      if (state.catchUpTimer !== null) clearTimeout(state.catchUpTimer);
      stream.current = freshStream();
    };
  }, [userId]);

  // SR-L37: an instance switch (or the end of the session) drops what was pending for the old one.
  useEffect(() => {
    const sched = scheduler.current;
    const ids = seen.current;
    return () => {
      sched.clear();
      ids.clear();
      clearLiveState();
      const state = stream.current;
      if (state.catchUpTimer !== null) clearTimeout(state.catchUpTimer);
      state.catchUpTimer = null;
      const pending = account.current;
      if (pending.debounceTimer !== null) clearTimeout(pending.debounceTimer);
      if (pending.runTimer !== null) clearTimeout(pending.runTimer);
      account.current = freshAccount();
      apiPause.current = 0;
    };
  }, [userId, instanceId]);

  // L2W-04: a 429 of the API (one IP, many clients) pauses live refetches and catch-ups for its Retry-After.
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event?.type !== "updated" || event.action?.type !== "error") return;
        const error = event.action.error;
        if (error?.status !== 429) return;
        const seconds = Number(error.retryAfter);
        const pause = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, API_PAUSE_MAX_MS) : API_PAUSE_DEFAULT_MS;
        apiPause.current = Math.max(apiPause.current, Date.now() + pause);
      }),
    [queryClient],
  );

  // Safety poll (requirements 4, SR-L45): only while no stream is up and the app is visible.
  useEffect(() => {
    if (!userId || connected) return undefined;
    let timer = null;
    const arm = () => {
      const delay = SAFETY_POLL_MS + Math.floor((random() * 2 - 1) * SAFETY_POLL_JITTER_MS);
      timer = setTimeout(() => {
        if (!hidden()) catchUp(0);
        arm();
      }, delay);
    };
    arm();
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, connected]);
}

/** Renders nothing; mounts the live updates for the signed-in user. */
export function LiveUpdates() {
  useLiveUpdates();
  return null;
}
