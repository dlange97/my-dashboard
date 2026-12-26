// Checklists (C-mobile): the sync layer of the signed-in user and the local-first view of the active instance.
// Port of frontend/src/checklists/ChecklistsContext.jsx with the F7a-F7b6 review fixes:
//
// - One registry per signed-in user (createMobileSync): engines per (user, instance), C37.
// - The view = server records of the active scope + its queue replayed on top (model.buildState).
// - Results: conflicts and rejections become minimal "needs attention" entries (F7b3-02), kept per scope in the
//   encrypted store's meta (max 50, 30 days); `current` records are filed under the SERVER root (F7b3-04).
// - access_revoked: the attention entries of that template go in EVERY instance; the active one opens the dialog.
// - F7b3-01 (C37): everything held here (engine, data, attention, access lost) is tagged with its scope and only
//   used while that scope is the active one. Right after an instance switch the view is empty and writes are refused.
// - Triggers (polling every 60 s while a checklist screen is open, app back to the foreground, network back) never
//   bypass a scheduled retry: a 429 Retry-After (sync_in_progress) is always respected.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import {
  QueueLimitError,
  scopeKey,
  type Change,
  type EnqueueInput,
  type FlushProgress,
  type FlushResult,
  type LocalRecord,
  type OpResult,
  type QueuedOperation,
  type ResultItem,
  type Scope,
  type StoragePort,
  type SyncEngine,
  type SyncHooks,
  type SyncRegistry,
  type SyncStatus,
} from "@mydashboard/sync-core";
import { useAuth } from "../context/AuthContext";
import { sessionUserId } from "../api/session";
import { subscribeLive } from "../live/liveBus";
import { LIVE } from "../live/invalidate";
import { ATTENTION_META_KEY, createMobileSync, offlineStore, type MobileSyncOptions } from "./sync/offlineStore";
import { isOnline } from "./sync/ports";
import { buildState, type ChecklistState } from "./model";
import type { AttentionEntry } from "./attentionText";

export const POLL_MS = 60_000;
export const ATTENTION_MAX = 50;
const ATTENTION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** UX U-7: "Finish" / "Abandon" / "Delete" wait this long in the queue so "Undo" can take them back unsent. */
export const UNDO_MS = 8000;

interface SyncHandle {
  registry: SyncRegistry;
  storage: StoragePort;
  dispose: () => Promise<void>;
}

export type SyncFactory = (options: Pick<MobileSyncOptions, "userId" | "currentUserId" | "tokenUserId" | "hooks">) => SyncHandle;

export interface AccessLost {
  key: string;
  templateId: string;
  name: string;
  unsaved: number;
  texts: string[];
}

const entityTypeOf = (opType: string) => String(opType).split(".")[0];
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const keyOf = (scope: Scope | null) => (scope ? scopeKey(scope) : null);
const sameScope = (a: Scope | null | undefined, b: Scope | null | undefined) => Boolean(a && b && a.userId === b.userId && a.instanceId === b.instanceId);
interface DataState {
  key: string | null;
  records: LocalRecord[];
  ops: QueuedOperation[];
  loaded: boolean;
}
const EMPTY_DATA: DataState = Object.freeze({ key: null, records: [], ops: [], loaded: false });

/** The user's own unsent value of an op, for "Your version: …" (UX 2.3). */
function mineOf(op: QueuedOperation): string | null {
  const p = isObject(op.payload) ? op.payload : {};
  const value = p.text ?? p.title ?? p.state ?? p.note ?? null;
  return typeof value === "string" ? value : null;
}

export interface CurrentEnvelope {
  entityType: string;
  entityId: string;
  version?: number;
  data: Record<string, unknown>;
  rootId?: string;
}

/**
 * F7b3-04: `current` is the server envelope {entityType, entityId, version, data, rootId}. Accepted only for the
 * op's own entity and type; the root is the SERVER's, never the client op's.
 */
export function currentOf(op: Pick<QueuedOperation, "entityId" | "type">, result: Pick<OpResult, "current"> | null | undefined): CurrentEnvelope | null {
  const current = result?.current;
  if (!isObject(current) || !isObject(current.data)) return null;
  if (current.entityId !== op.entityId || current.entityType !== entityTypeOf(op.type)) return null;
  return current as unknown as CurrentEnvelope;
}

/** F7b3-02: only what the text needs (attentionText); no copy of the server record. */
export function attentionFrom(op: QueuedOperation, result: OpResult, now: number): AttentionEntry {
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
    currentState: typeof state === "string" ? state : null,
    currentStatus: typeof status === "string" ? status : null,
    at: now,
  };
}

const lostWith = (entityId: string) => (entry: AttentionEntry) => entry.rootId === entityId || entry.entityId === entityId;
const validAttention = (stored: unknown, now: number): AttentionEntry[] =>
  (Array.isArray(stored) ? stored : []).filter((a): a is AttentionEntry => isObject(a) && typeof a.id === "string" && now - Number(a.at ?? 0) < ATTENTION_TTL_MS);

/**
 * Sync of the user's scopes that does not cut a scheduled retry short: an engine in "retrying" (backoff, 429
 * Retry-After of sync_in_progress) keeps its timer. Other scopes are sent only when they have a queue (C0 4.4).
 */
export async function politeSyncAll(registry: SyncRegistry, storage: StoragePort, active: Scope): Promise<void> {
  const scopes = (await storage.listScopes()).filter((s) => s.userId === active.userId);
  if (!scopes.some((s) => sameScope(s, active))) scopes.push(active);
  for (const s of scopes) {
    const engine = await registry.engineFor(s);
    if (engine.status.state === "retrying") continue;
    if (sameScope(s, active) || engine.queue.size > 0) await engine.sync().catch(() => undefined);
  }
}

export interface ChecklistsValue {
  enabled: boolean;
  scope: Scope | null;
  ready: boolean;
  state: ChecklistState;
  ops: QueuedOperation[];
  status: SyncStatus | null;
  online: boolean | null;
  attention: AttentionEntry[];
  accessLost: AccessLost | null;
  moduleLost: boolean;
  canManage: boolean;
  enqueue: (input: EnqueueInput, options?: { delayMs?: number }) => Promise<QueuedOperation | null>;
  takeBack: (op: QueuedOperation | null) => Promise<boolean>;
  isQueueLimit: (error: unknown) => boolean;
  dismissAttention: (id: string) => void;
  closeAccessLost: () => void;
  syncNow: () => Promise<void>;
  isQueued: (op: QueuedOperation | null) => boolean;
  flush: (onProgress?: (progress: FlushProgress) => void) => Promise<FlushResult>;
  startPolling: () => () => void;
}

const ChecklistsContext = createContext<ChecklistsValue | null>(null);

export function ChecklistsProvider({
  children,
  factory = (options) => createMobileSync({ ...options, store: offlineStore() }),
  now = () => Date.now(),
}: {
  children: ReactNode;
  factory?: SyncFactory;
  now?: () => number;
}) {
  const { user, token, hasPermission } = useAuth();
  // CM-03: the scope's user comes from the access token; a cached profile of someone else opens nothing.
  const tokenUser = useMemo(() => (token ? sessionUserId() : null), [token]);
  const userId = user?.id && user.id === tokenUser ? user.id : null;
  const instanceId = user?.instanceId ?? null;
  const enabled = Boolean(userId && instanceId && hasPermission("checklists.view"));
  const scope = useMemo<Scope | null>(() => (enabled ? Object.freeze({ userId: userId as string, instanceId: instanceId as string }) : null), [enabled, userId, instanceId]);
  const key = keyOf(scope);

  const [sync, setSync] = useState<SyncHandle | null>(null);
  const [engineState, setEngine] = useState<SyncEngine | null>(null);
  const [dataState, setData] = useState<DataState>(EMPTY_DATA);
  const [statusState, setStatus] = useState<SyncStatus | null>(null);
  const [attentionState, setAttention] = useState<{ key: string | null; list: AttentionEntry[] }>({ key: null, list: [] });
  const [accessLostState, setAccessLost] = useState<AccessLost | null>(null);
  const [moduleLostKey, setModuleLostKey] = useState<string | null>(null);
  const [pollers, setPollers] = useState(0);
  const [online, setOnline] = useState<boolean | null>(null);
  const handlers = useRef<SyncHooks>({});
  const stateRef = useRef<ChecklistState | null>(null);
  const userRef = useRef(userId);
  userRef.current = userId;
  const attentionRef = useRef(attentionState);
  attentionRef.current = attentionState;

  // F7b3-01: only what belongs to the active scope counts (also in the render right after a switch).
  const engine = engineState && sameScope(engineState.scope, scope) ? engineState : null;
  const data = dataState.key === key ? dataState : EMPTY_DATA;
  const status = engine ? statusState : null;
  const attention = useMemo(() => (attentionState.key === key ? attentionState.list : []), [attentionState, key]);
  const accessLost = accessLostState && accessLostState.key === key ? accessLostState : null;
  const moduleLost = Boolean(key && moduleLostKey === key);

  // registry per signed-in user
  useEffect(() => {
    if (!enabled || !userId) return undefined;
    const created = factory({
      userId,
      currentUserId: () => userRef.current,
      tokenUserId: sessionUserId,
      hooks: {
        onResults: (s, items) => handlers.current.onResults?.(s, items),
        onChanges: (s, changes) => handlers.current.onChanges?.(s, changes),
        onReset: (s) => handlers.current.onChanges?.(s, []),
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
      const records = await sync.storage.listRecords(engine.scope);
      setData({ key: forKey, records, ops: engine.queue.all(), loaded: true });
    } catch {
      setData((current) => (current.key === forKey ? { ...current, loaded: true } : current)); // closed store (wipe in progress)
    }
  }, [sync, engine, scope]);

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
    sync.registry
      .engineFor(scope)
      .then(async (created) => {
        if (cancelled) return;
        const stored = await sync.storage.getMeta(scope, ATTENTION_META_KEY).catch(() => null);
        if (cancelled) return;
        setAttention({ key: keyOf(scope), list: validAttention(stored, now()) });
        unsubscribe = created.subscribe(setStatus);
        setStatus(created.status);
        setEngine(created);
        politeSyncAll(sync.registry, sync.storage, scope).catch(() => {});
      })
      .catch(() => {
        if (!cancelled) setData({ key: keyOf(scope), records: [], ops: [], loaded: true });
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
    async (s: Scope, next: AttentionEntry[]) => {
      const list = next.slice(-ATTENTION_MAX);
      if (sameScope(s, scope)) setAttention({ key: keyOf(s), list });
      if (sync) await sync.storage.setMeta(s, ATTENTION_META_KEY, list).catch(() => {}); // closed scope: nothing to keep
    },
    [sync, scope],
  );

  const activeAttention = () => (attentionRef.current.key === key ? attentionRef.current.list : []);

  handlers.current = {
    async onResults(s: Scope, items: ResultItem[]) {
      // F7b3-04: the server record from the envelope, filed under the server's root
      const current = items
        .map(({ op, result }) => currentOf(op, result))
        .filter((c): c is CurrentEnvelope => c !== null)
        .map((c) => ({ id: c.entityId, entityType: c.entityType, version: c.version, data: c.data, ...(typeof c.rootId === "string" && c.rootId ? { rootId: c.rootId } : {}) }));
      if (current.length) await sync?.storage.putRecords(s, current).catch(() => {});
      const flagged = items.filter(({ result }) => result.status === "conflict" || result.status === "rejected");
      if (flagged.length) {
        // another instance syncs in the background (C0 4.4): its list lives in its own meta
        const stored = sameScope(s, scope) ? activeAttention() : validAttention(await sync?.storage.getMeta(s, ATTENTION_META_KEY).catch(() => null), now());
        const ids = new Set(flagged.map(({ op }) => op.opId));
        const base = stored.filter((a) => !ids.has(a.id));
        await writeAttention(s, [...base, ...flagged.map(({ op, result }) => attentionFrom(op, result, now()))]);
      }
      if (sameScope(s, scope)) refresh();
    },
    onChanges(s: Scope, _changes: Change[]) {
      if (sameScope(s, scope)) refresh();
    },
    async onAccessRevoked(s: Scope, change: Change, dropped: QueuedOperation[]) {
      // F7b3-02: in EVERY instance the entries of the lost template go with its data (C-SEC-L1)
      if (!sameScope(s, scope)) {
        const stored = validAttention(await sync?.storage.getMeta(s, ATTENTION_META_KEY).catch(() => null), now());
        if (stored.some(lostWith(change.entityId))) await writeAttention(s, stored.filter((a) => !lostWith(change.entityId)(a)));
        return;
      }
      const template = stateRef.current?.template.get(change.entityId);
      const texts = dropped
        .filter((op) => op.type === "item.create" || op.type === "run_item.create")
        .map((op) => (isObject(op.payload) ? op.payload.text : null))
        .filter((text): text is string => typeof text === "string" && text.length > 0);
      setAccessLost({ key: keyOf(s) as string, templateId: change.entityId, name: template?.title ?? "", unsaved: dropped.length, texts });
      await writeAttention(s, activeAttention().filter((a) => !lostWith(change.entityId)(a)));
      refresh();
    },
    async onModuleForbidden(s: Scope) {
      // C0 4.4: no checklists.view: the local checklist data of that instance goes, the feature hides.
      await sync?.registry.drop(s).catch(() => {});
      await offlineStore()
        .onScopeForbidden(s)
        .catch(() => {});
      if (sameScope(s, scope)) {
        setModuleLostKey(keyOf(s));
        setData({ key: keyOf(s), records: [], ops: [], loaded: true });
        setAttention({ key: keyOf(s), list: [] });
      }
    },
  };

  const politeSync = useCallback(() => {
    if (sync && scope && engine) politeSyncAll(sync.registry, sync.storage, scope).catch(() => {});
  }, [sync, scope, engine]);

  // C41: network back / app in the foreground -> one polite sync (never cuts a Retry-After short)
  useEffect(() => {
    if (!engine) return undefined;
    let last: boolean | null = null;
    const offNet = NetInfo.addEventListener((netState) => {
      const now = isOnline(netState);
      setOnline(now);
      if (now && last === false) politeSync();
      last = now;
    });
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") politeSync();
    });
    return () => {
      offNet();
      appState.remove();
    };
  }, [engine, politeSync]);

  // polling while a checklist screen is open and the app is in the foreground
  useEffect(() => {
    if (!engine || pollers === 0) return undefined;
    const timer = setInterval(() => {
      if (AppState.currentState === "active") politeSync();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [engine, pollers, politeSync]);

  // live bus (L0): a pushed checklist change asks the sync engine to pull (never cuts a Retry-After short)
  useEffect(() => {
    if (!engine) return undefined;
    return subscribeLive([LIVE.checklists], politeSync);
  }, [engine, politeSync]);

  const state = useMemo(() => buildState(data.records, data.ops, userId), [data, userId]);
  stateRef.current = state;

  /** Records the change locally (optimistic) and schedules the send. Null = not recorded (no engine of THIS scope). */
  const enqueue = useCallback(
    async (input: EnqueueInput, { delayMs }: { delayMs?: number } = {}) => {
      if (!engine || !sameScope(engine.scope, scope)) return null;
      const op = await engine.enqueue(input);
      if (!op) return null;
      await refresh();
      engine.requestSync(delayMs);
      return op;
    },
    [engine, scope, refresh],
  );

  /**
   * "Undo" (UX U-7): an op that has not left yet is taken out of the queue (SyncEngine.withdraw, under the lock).
   * False = it is on the wire or was sent already: the caller then records the inverse op (F7b3-06).
   */
  const takeBack = useCallback(
    async (op: QueuedOperation | null) => {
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

  const startPolling = useCallback(() => {
    setPollers((n) => n + 1);
    return () => setPollers((n) => n - 1);
  }, []);

  const dismissAttention = useCallback(
    (id: string) => {
      if (scope) writeAttention(scope, activeAttention().filter((a) => a.id !== id));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, writeAttention, key],
  );

  const canManage = hasPermission("checklists.manage");

  const value = useMemo<ChecklistsValue>(
    () => ({
      enabled,
      scope,
      ready: Boolean(engine) && data.loaded,
      state,
      ops: data.ops,
      status,
      online: status?.online ?? online,
      attention,
      accessLost,
      moduleLost,
      canManage,
      enqueue,
      takeBack,
      isQueueLimit: (error: unknown) => error instanceof QueueLimitError,
      dismissAttention,
      closeAccessLost: () => setAccessLost(null),
      syncNow: async () => {
        if (sync && scope && engine && sameScope(engine.scope, scope)) await politeSyncAll(sync.registry, sync.storage, scope);
      },
      /** H4-02: is this op still waiting in the queue of the active scope (not confirmed by the server yet)? */
      isQueued: (op: QueuedOperation | null) => Boolean(op && engine && sameScope(engine.scope, scope) && engine.queue.all().some((entry) => entry.opId === op.opId)),
      flush: (onProgress?: (progress: FlushProgress) => void) => (sync ? sync.registry.flush(onProgress) : Promise.resolve({ sent: 0, total: 0, failed: 0 })),
      startPolling,
    }),
    [enabled, scope, engine, data, state, status, online, attention, accessLost, moduleLost, canManage, enqueue, takeBack, dismissAttention, startPolling, sync],
  );

  return <ChecklistsContext.Provider value={value}>{children}</ChecklistsContext.Provider>;
}

export function useChecklists(): ChecklistsValue {
  const context = useContext(ChecklistsContext);
  if (!context) throw new Error("useChecklists must be used inside ChecklistsProvider");
  return context;
}

/** Outside the provider (tests, shell without the module): null. */
export function useOptionalChecklists(): ChecklistsValue | null {
  return useContext(ChecklistsContext);
}

/** A checklist screen is open: sync now, then every 60 s while the app is in the foreground. */
export function useChecklistsPolling(): void {
  const context = useOptionalChecklists();
  const start = context?.startPolling;
  const syncNow = context?.syncNow;
  const ready = Boolean(context?.ready);
  useEffect(() => {
    if (!start) return undefined;
    return start();
  }, [start]);
  useEffect(() => {
    if (ready) syncNow?.().catch(() => {});
    // once per screen visit
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
}
