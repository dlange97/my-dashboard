// Checklists (C-web): the sync layer of the signed-in user and the local-first view of the active instance.
//
// - One registry per signed-in user (createChecklistSync, webSync.js): engines per (user, instance), C37.
// - The view = server records of the active scope + its queue replayed on top (model.buildState).
// - Results: conflicts and rejections become "needs attention" entries (UX 2.3), kept per scope in the
//   store's meta (local only, never queued, max 30 days); access_revoked opens AccessLostDialog (UX 2.4).
// - The feed is pulled only for a screen that shows checklists (useChecklistsPolling). A device without consent keeps no
//   cursor, so a pull on every page load would use up the hourly limit of full downloads. A queue left on the device
//   (any instance) is still sent from every screen.
// - Polling every 60 s only while a checklist screen is open and the tab is visible (C0 4.2 point 6).
// Errors of the whole request (401/403/426/429/5xx) are mapped by syncTransport.js and handled by sync-core.
//
// F7b3-01 (C37): everything the provider holds (engine, data, attention) is tagged with the scope it belongs to and
// only shown or used while that scope is the active one. Right after an instance switch the view is empty and
// writes are refused (null) until the engine of the new instance is ready; nothing goes into the previous one.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { QueueLimitError } from "@mydashboard/sync-core";
import { useAuth } from "../context/AuthContext";
import { ATTENTION_META_KEY, offlineData } from "../offline/offlineData";
import { createChecklistSync } from "../offline/webSync";
import { buildState } from "./model";
import { onLive } from "../live/liveStore";

const ChecklistsContext = createContext(null);

// The composer draft of "Sign in again" (403): memory only, taken back by the same user and instance, dropped by
// any other sign-in.
let reloginDraft = null;

export const POLL_MS = 60_000;
export const ATTENTION_META = ATTENTION_META_KEY;
const ATTENTION_MAX = 50;
const ATTENTION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** UX U-7: "Finish" / "Delete" wait this long in the queue so "Undo" can take them back unsent. */
export const UNDO_MS = 8000;

const entityTypeOf = (opType) => String(opType).split(".")[0];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const keyOf = (scope) => (scope ? `${scope.userId}\u0000${scope.instanceId}` : null);
const sameScope = (a, b) => Boolean(a && b && a.userId === b.userId && a.instanceId === b.instanceId);
const EMPTY_DATA = Object.freeze({ key: null, records: [], ops: [], loaded: false, downloaded: false });

/** The user's own unsent value of an op, for "Your version: …" (UX 2.3). */
function mineOf(op) {
  const p = isObject(op.payload) ? op.payload : {};
  const value = p.text ?? p.title ?? p.state ?? p.note ?? null;
  return typeof value === "string" ? value : null;
}

/** The texts a user typed into a queued op. */
function typedTexts(op) {
  const p = isObject(op.payload) ? op.payload : {};
  const rows = (list) => (Array.isArray(list) ? list : []);
  const items = rows(p.items).map((item) => item?.text);
  const sections = rows(p.sections).map((section) => section?.title);
  // a run's snapshot repeats the list: nothing typed there
  const own = op.type === "run.start" ? [] : [p.title, p.text, p.note, ...sections, ...items];
  return own.filter((value) => typeof value === "string" && value);
}

/**
 * F7b3-04: `current` is the server envelope {entityType, entityId, version, data, rootId} (ChangeFeed::current).
 * Accepted only for the op's own entity and type; the root is the SERVER's, never the client op's.
 */
export function currentOf(op, result) {
  const current = result?.current;
  if (!isObject(current) || !isObject(current.data)) return null;
  if (current.entityId !== op.entityId || current.entityType !== entityTypeOf(op.type)) return null;
  return current;
}

/** F7b3-02: only what the text needs (attentionText); no copy of the server record. */
function attentionFrom(op, result, now) {
  const current = currentOf(op, result);
  const state = current?.data?.state;
  const status = current?.data?.status;
  return {
    id: op.opId,
    status: result.status,
    code: result.code ?? (result.status === "conflict" ? "conflict" : null),
    limit: typeof result.limit === "string" ? result.limit : null,
    opType: op.type,
    entityId: op.entityId,
    rootId: (typeof current?.rootId === "string" && current.rootId) || op.rootId || null,
    mine: mineOf(op),
    // which field "Use mine" writes again (a name only, never a server value)
    field: ["text", "note", "state"].find((name) => typeof op.payload?.[name] === "string") ?? null,
    currentState: typeof state === "string" ? state : null,
    currentStatus: typeof status === "string" ? status : null,
    at: now,
  };
}

const lostWith = (entityId) => (entry) => entry.rootId === entityId || entry.entityId === entityId;

export function ChecklistsProvider({ children, factory = createChecklistSync, offline = offlineData(), now = () => Date.now() }) {
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? null;
  const instanceId = user?.instanceId ?? null;
  const enabled = Boolean(userId && instanceId && hasPermission("checklists.view"));
  const scope = useMemo(() => (enabled ? Object.freeze({ userId, instanceId }) : null), [enabled, userId, instanceId]);
  const key = keyOf(scope);

  const [sync, setSync] = useState(null); // { registry, storage, dispose }
  const [engineState, setEngine] = useState(null);
  const [dataState, setData] = useState(EMPTY_DATA);
  const [statusState, setStatus] = useState(null);
  const [attentionState, setAttention] = useState({ key: null, list: [] });
  const [accessLostState, setAccessLost] = useState(null);
  const [moduleLostState, setModuleLost] = useState(null); // { key, texts }
  const [pollers, setPollers] = useState(0);
  const handlers = useRef({});
  const stateRef = useRef(null);
  const userRef = useRef(userId);
  userRef.current = userId;
  // Quick-composer draft: memory of this tab only (never storage), dropped when the signed-in scope changes.
  const draftRef = useRef({ key, value: null });
  if (draftRef.current.key !== key) draftRef.current = { key, value: null };
  if (key && reloginDraft) {
    if (reloginDraft.key === key) draftRef.current = { key, value: reloginDraft.value };
    reloginDraft = null;
  }
  const moduleLost = moduleLostState && moduleLostState.key === key ? moduleLostState : null;
  const readDraft = useCallback(() => (draftRef.current.key === key ? draftRef.current.value : null), [key]);
  const writeDraft = useCallback(
    (value) => {
      if (draftRef.current.key === key) draftRef.current = { key, value };
    },
    [key],
  );
  const attentionRef = useRef(attentionState);
  attentionRef.current = attentionState;

  // F7b3-01: only what belongs to the active scope counts (also in the render right after a switch).
  const engine = engineState && sameScope(engineState.scope, scope) ? engineState : null;
  const data = dataState.key === key ? dataState : EMPTY_DATA;
  const status = engine ? statusState : null;
  const attention = useMemo(() => (attentionState.key === key ? attentionState.list : []), [attentionState, key]);
  const accessLost = accessLostState && accessLostState.key === key ? accessLostState : null;

  // registry per signed-in user
  useEffect(() => {
    if (!enabled) return undefined;
    const created = factory({
      userId,
      currentUserId: () => userRef.current,
      hooks: {
        onResults: (s, items) => handlers.current.onResults?.(s, items),
        onChanges: (s) => handlers.current.onChanges?.(s),
        onReset: (s) => handlers.current.onChanges?.(s),
        onAccessRevoked: (s, change, dropped) => handlers.current.onAccessRevoked?.(s, change, dropped),
        onModuleForbidden: (s) => handlers.current.onModuleForbidden?.(s),
      },
    });
    setSync(created);
    return () => {
      setSync(null);
      setEngine(null);
      created.dispose().catch(() => {});
    };
    // a new registry only for another user (the instance switch keeps it: C37)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, userId]);

  const refresh = useCallback(async () => {
    if (!sync || !engine || !scope) return;
    const forKey = keyOf(engine.scope);
    try {
      const downloaded = engine.status.lastSyncAt !== null; // read before the records: never "downloaded" without them
      const records = await sync.storage.listRecords(engine.scope);
      setData({ key: forKey, records, ops: engine.queue.all(), loaded: true, downloaded });
    } catch {
      setData((current) => (current.key === forKey ? { ...current, loaded: true } : current)); // closed store (wipe in progress)
    }
  }, [sync, engine, scope]);

  // signed out: the next sign-in (also of the same user) starts without the "no access" state
  useEffect(() => {
    if (!scope) setModuleLost(null);
  }, [scope]);

  // engine of the active instance
  useEffect(() => {
    if (!sync || !scope) return undefined;
    let cancelled = false;
    let unsubscribe = () => {};
    // F7b3-01: nothing of the previous instance survives the switch, not even for one render
    setEngine(null);
    setStatus(null);
    setData(EMPTY_DATA);
    setAttention({ key: null, list: [] });
    setAccessLost(null);
    setModuleLost(null);
    sync.registry
      .engineFor(scope)
      .then(async (created) => {
        if (cancelled) return;
        const stored = await sync.storage.getMeta(scope, ATTENTION_META).catch(() => null);
        if (cancelled) return;
        setAttention({ key: keyOf(scope), list: (Array.isArray(stored) ? stored : []).filter((a) => now() - (a.at ?? 0) < ATTENTION_TTL_MS) });
        unsubscribe = created.subscribe(setStatus);
        setStatus(created.status);
        setEngine(created);
        sync.registry.syncAll(null).catch(() => {}); // C0 4.4: only instances with a queue, the active one too
        // P-01: a kept copy (trusted device) is refreshed at once on any screen, so data whose sharing was revoked goes.
        // Incremental (it has a cursor): not a full download.
        if (created.status.lastSyncAt !== null) created.sync().catch(() => {});
      })
      .catch(() => {
        if (!cancelled) setData({ key: keyOf(scope), records: [], ops: [], loaded: true, downloaded: false });
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync, scope]);

  useEffect(() => {
    refresh();
  }, [refresh, status?.pending, status?.lastSyncAt]);

  /** Writes the attention list of `s` (outside a React updater); the state only for the active scope. */
  const writeAttention = useCallback(
    async (s, next) => {
      const list = next.slice(-ATTENTION_MAX);
      if (sameScope(s, scope)) setAttention({ key: keyOf(s), list });
      if (sync) await sync.storage.setMeta(s, ATTENTION_META, list).catch(() => {}); // closed scope: nothing to keep
    },
    [sync, scope],
  );

  const activeAttention = () => (attentionRef.current.key === key ? attentionRef.current.list : []);

  handlers.current = {
    async onResults(s, items) {
      // F7b3-04: the server record from the envelope, filed under the server's root
      const current = items
        .map(({ op, result }) => currentOf(op, result))
        .filter(Boolean)
        .map((c) => ({ id: c.entityId, entityType: c.entityType, version: c.version, data: c.data, ...(typeof c.rootId === "string" && c.rootId ? { rootId: c.rootId } : {}) }));
      if (current.length) await sync?.storage.putRecords(s, current).catch(() => {});
      const flagged = items.filter(({ result }) => result.status === "conflict" || result.status === "rejected");
      if (flagged.length) {
        // another instance syncs in the background (C0 4.4): its list lives in its own meta
        const stored = sameScope(s, scope) ? activeAttention() : await sync?.storage.getMeta(s, ATTENTION_META).catch(() => null);
        const ids = new Set(flagged.map(({ op }) => op.opId));
        const base = (Array.isArray(stored) ? stored : []).filter((a) => !ids.has(a.id));
        await writeAttention(s, [...base, ...flagged.map(({ op, result }) => attentionFrom(op, result, now()))]);
      }
      if (sameScope(s, scope)) refresh();
    },
    onChanges(s) {
      if (sameScope(s, scope)) refresh();
    },
    async onAccessRevoked(s, change, dropped) {
      // F7b3-02: in EVERY instance the entries of the lost template go with its data (C-SEC-L1)
      if (!sameScope(s, scope)) {
        const stored = await sync?.storage.getMeta(s, ATTENTION_META).catch(() => null);
        if (Array.isArray(stored) && stored.some(lostWith(change.entityId))) await writeAttention(s, stored.filter((a) => !lostWith(change.entityId)(a)));
        return;
      }
      const template = stateRef.current?.template.get(change.entityId);
      const texts = dropped.filter((op) => op.type === "item.create" || op.type === "run_item.create").map((op) => op.payload?.text).filter(Boolean);
      setAccessLost({ key: keyOf(s), templateId: change.entityId, name: template?.title ?? "", unsaved: dropped.length, texts });
      await writeAttention(s, activeAttention().filter((a) => !lostWith(change.entityId)(a)));
      refresh();
    },
    async onModuleForbidden(s) {
      // C0 4.4: no checklists.view: the local checklist data of that instance goes. What the user typed and the
      // server never took is shown (memory only) so it can be copied.
      const engineOfScope = await sync?.registry.engineFor(s).catch(() => null);
      const texts = (engineOfScope?.queue.all() ?? []).flatMap(typedTexts);
      await sync?.registry.drop(s).catch(() => {});
      await offline.onInstanceForbidden(s.userId, s.instanceId).catch(() => {});
      if (sameScope(s, scope)) setModuleLost({ key: keyOf(s), texts });
    },
  };

  // polling while a checklist screen is open (pauses in the background, like the inbox)
  useEffect(() => {
    if (!engine || pollers === 0) return undefined;
    const tick = () => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") engine.sync().catch(() => {});
    };
    const timer = setInterval(tick, POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener?.("visibilitychange", onVisible);
    // L2 (SR-L40): E7 only triggers the existing sync of THIS scope (debounced, with the engine's own backoff and
    // 429 handling); the feed cursor stays the only way data gets in. A catch-up after a reconnect does the same.
    const live = ({ instanceId } = {}) => {
      if (instanceId !== undefined && instanceId !== engine.scope?.instanceId) return;
      if (typeof document === "undefined" || document.visibilityState !== "hidden") engine.requestSync();
    };
    const offFeed = onLive("checklist", live);
    const offCatchUp = onLive("catch-up", () => live());
    return () => {
      clearInterval(timer);
      document.removeEventListener?.("visibilitychange", onVisible);
      offFeed();
      offCatchUp();
    };
  }, [engine, pollers]);

  const state = useMemo(() => buildState(data.records, data.ops, userId), [data, userId]);
  stateRef.current = state;

  /** Records the change locally (optimistic) and schedules the send. Null = not recorded (no engine of THIS scope). */
  const enqueue = useCallback(
    async (input, { delayMs } = {}) => {
      if (!engine || !sameScope(engine.scope, scope)) return null;
      const op = await engine.enqueue(input);
      // null also means "the change cancelled queued work" (undo of a tick): the view must still follow
      await refresh();
      if (!op) return null;
      engine.requestSync(delayMs);
      return op;
    },
    [engine, scope, refresh],
  );

  /**
   * "Undo" (UX U-7): an op that has not left yet is taken out of the queue (SyncEngine.withdraw). False = it is on
   * the wire or was sent already: the caller then records the inverse op (F7b3-06).
   */
  const takeBack = useCallback(
    async (op) => {
      if (!engine || !op || !sameScope(engine.scope, scope)) return false;
      try {
        const taken = await engine.withdraw(op.opId);
        if (taken) await refresh();
        return taken;
      } catch {
        return false; // the scope was closed under us (sign-out): nothing to take back
      }
    },
    [engine, scope, refresh],
  );

  /** One sync per screen visit, however many widgets of that screen (or StrictMode) ask for it. */
  const visitRef = useRef(null);
  const syncOnVisit = useCallback(() => {
    if (!engine || visitRef.current === engine) return;
    visitRef.current = engine;
    queueMicrotask(() => {
      visitRef.current = null;
      engine.sync().catch(() => {});
    });
  }, [engine]);

  const startPolling = useCallback(() => {
    setPollers((n) => n + 1);
    return () => setPollers((n) => n - 1);
  }, []);

  const dismissAttention = useCallback(
    (id) => {
      if (scope) writeAttention(scope, activeAttention().filter((a) => a.id !== id));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, writeAttention, key],
  );

  const value = useMemo(
    () => ({
      enabled,
      scope,
      ready: Boolean(engine) && data.loaded,
      /** The local copy holds a completed download (now or, on a trusted device, earlier). */
      downloaded: Boolean(engine) && data.downloaded,
      /** The first download is still on its way: "nothing here" would not be true yet. */
      firstLoad: Boolean(engine) && data.loaded && !data.downloaded && data.records.length === 0 && data.ops.length === 0 && (status?.state === "idle" || status?.state === "syncing"),
      /** P-03: nothing was ever downloaded and the sync waits (429, offline, error): an empty view says nothing. */
      loadFailed: Boolean(engine) && data.loaded && !data.downloaded && data.records.length === 0 && data.ops.length === 0 && (status?.state === "retrying" || status?.state === "paused"),
      state,
      ops: data.ops,
      status,
      attention,
      accessLost,
      moduleLost,
      /** False: nothing can be recorded now (no engine of this scope, or the server refused the module). */
      canWrite: () => Boolean(engine && sameScope(engine.scope, scope) && engine.status.state !== "stopped"),
      keepDraftForRelogin: () => {
        if (draftRef.current.value) reloginDraft = { ...draftRef.current };
      },
      canManage: hasPermission("checklists.manage"),
      enqueue,
      takeBack,
      isQueueLimit: (error) => error instanceof QueueLimitError,
      dismissAttention,
      closeAccessLost: () => setAccessLost(null),
      syncNow: () => (engine && sameScope(engine.scope, scope) ? engine.sync() : Promise.resolve("stopped")),
      /** H4-02: is this op still waiting in the queue of the active scope (not confirmed by the server yet)? */
      isQueued: (op) => Boolean(op && engine && sameScope(engine.scope, scope) && engine.queue.all().some((entry) => entry.opId === op.opId)),
      flush: (onProgress) => (sync ? sync.registry.flush(onProgress) : Promise.resolve({ sent: 0, total: 0, failed: 0 })),
      startPolling,
      syncOnVisit,
      readDraft,
      writeDraft,
    }),
    [enabled, scope, engine, data, state, status, attention, accessLost, moduleLost, hasPermission, enqueue, takeBack, dismissAttention, startPolling, syncOnVisit, sync, readDraft, writeDraft],
  );

  return <ChecklistsContext.Provider value={value}>{children}</ChecklistsContext.Provider>;
}

export function useChecklists() {
  const context = useContext(ChecklistsContext);
  if (!context) throw new Error("useChecklists must be used inside ChecklistsProvider");
  return context;
}

/** Outside the provider (tests, shell without the module): null. */
export function useOptionalChecklists() {
  return useContext(ChecklistsContext);
}

/** A checklist screen is open: sync now, then every 60 s while visible. */
export function useChecklistsPolling(active = true) {
  const context = useOptionalChecklists();
  const start = active ? context?.startPolling : undefined;
  const syncOnVisit = context?.syncOnVisit;
  const ready = active && Boolean(context?.ready);
  useEffect(() => {
    if (!start) return undefined;
    return start();
  }, [start]);
  useEffect(() => {
    if (ready) syncOnVisit?.();
    // once per screen visit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
}
