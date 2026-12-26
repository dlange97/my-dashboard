import { Backoff } from "./backoff";
import { planBatch, toWire, type BatchLimits } from "./batch";
import { markScopeCreated } from "./lifecycle";
import { scopeKey } from "./memoryStorage";
import { OperationQueue } from "./queue";
import type {
  Change,
  ChangesPage,
  ClockPort,
  ConnectivityPort,
  EnqueueInput,
  LockPort,
  OpResult,
  QueuedOperation,
  RandomPort,
  Scope,
  SessionPort,
  StoragePort,
  TransportFailure,
  TransportPort,
} from "./types";
import { ScopeClosedError } from "./types";
import { defaultRandom } from "./uuid";

export const PULL_PAGE_LIMIT = 500;
/** UX 2.2: changes leave after a short debounce, so quick taps travel together. */
export const SYNC_DEBOUNCE_MS = 500;
/** stop(): how long a running cycle may still finish its storage writes before stop() gives up waiting. */
export const STOP_WAIT_MS = 2000;
/** C-backend: ops the server listed in `deferred` (time budget) leave again after this delay. */
export const DEFERRED_RETRY_MS = 1000;
/**
 * F7b3-03: consecutive rounds with `deferred` wait longer and longer (1 s doubling up to 60 s, with jitter): a server
 * under load is not hammered, and the retried ops (they count against the user's quota again) do not burn it.
 */
export const DEFERRED_STEPS_MS = [DEFERRED_RETRY_MS, 2000, 4000, 8000, 16000, 32000, 60000];
/** F7b3-03: after this many automatic deferred rounds in a row the engine waits for the next request (poll, action). */
export const DEFERRED_MAX_RETRIES = 20;
/** F7b3-07: pages read by one pull cycle at most; the rest comes in the next cycle (a faulty feed cannot spin). */
export const MAX_PULL_PAGES_PER_CYCLE = 20;

const META_CURSOR = "cursor";
const META_RESET = "resetRequired";
const META_LAST_SYNC = "lastSyncAt";

export type SyncState = "idle" | "syncing" | "retrying" | "paused" | "stopped";
export type PauseReason = "client_outdated" | "unauthorized" | "instance_forbidden" | "module_forbidden";
/** Not a pause: the server keeps deferring and the automatic retries stopped (F7b3-03); the next request continues. */
export type WaitReason = "deferred";
export type SyncOutcome = "synced" | "retry_scheduled" | "paused" | "stopped" | "aborted";

export interface SyncStatus {
  state: SyncState;
  pending: number;
  nextRetryAt: number | null;
  lastSyncAt: number | null;
  reason: PauseReason | WaitReason | null;
  /** Connectivity hint for the UI only (C41). null = unknown. */
  online: boolean | null;
}

export interface ResultItem {
  op: QueuedOperation;
  result: OpResult;
}

export interface SyncHooks {
  /** Every result of a sent op (applied, noop, conflict, rejected) plus local rejections (`too_large`). */
  onResults?(scope: Scope, items: ResultItem[]): void | Promise<void>;
  onChanges?(scope: Scope, changes: Change[]): void | Promise<void>;
  /** Template no longer accessible: its local data and queued ops are already gone. */
  onAccessRevoked?(scope: Scope, change: Change, droppedOps: QueuedOperation[]): void | Promise<void>;
  /** Full resync started (resetRequired): the local copy was cleared. */
  onReset?(scope: Scope): void | Promise<void>;
  /** The app applies the forced-logout policy (sessionEndAction); the engine deletes nothing. */
  onUnauthorized?(scope: Scope, code: string | null): void | Promise<void>;
  /** 403 instance: the app wipes this scope (C35c, C36). */
  onInstanceForbidden?(scope: Scope): void | Promise<void>;
  onModuleForbidden?(scope: Scope): void | Promise<void>;
  onClientOutdated?(scope: Scope, minVersion: string | null): void | Promise<void>;
}

export interface SyncEngineOptions {
  scope: Scope;
  storage: StoragePort;
  transport: TransportPort;
  session: SessionPort;
  clock?: ClockPort;
  random?: RandomPort;
  lock?: LockPort;
  connectivity?: ConnectivityPort;
  hooks?: SyncHooks;
  limits?: BatchLimits;
  pullLimit?: number;
  /** Jitter source of the backoff (tests: () => 0.5 for exact delays). */
  jitterRandom?: () => number;
}

export const systemClock: ClockPort = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const noLock: LockPort = { withLock: (_name, fn) => fn() };

/** S01: the session ended or the engine was stopped while a cycle was waiting: nothing more may be written. */
class EngineStopped extends Error {}

type CycleResult = SyncOutcome | TransportFailure;

/**
 * Sync of ONE (user, instance) scope: push queued ops in batches, then pull changes from the
 * cursor. Single flight per engine and (through LockPort) per scope across tabs/windows.
 */
export class SyncEngine {
  readonly scope: Scope;
  readonly queue: OperationQueue;
  private readonly storage: StoragePort;
  private readonly transport: TransportPort;
  private readonly session: SessionPort;
  private readonly clock: ClockPort;
  private readonly lock: LockPort;
  private readonly hooks: SyncHooks;
  private readonly limits: BatchLimits;
  private readonly pullLimit: number;
  private readonly backoff: Backoff;
  private readonly deferredBackoff: Backoff;
  /** F7b3-03: after `deferred`, the next batches carry at most what the server processed last time. */
  private deferredCap: number | null = null;
  /** F7b3-06: ops of the batch on the wire (withdraw refuses them) and the queue reload window of a cycle. */
  private readonly sending = new Set<string>();
  private reloadingQueue = false;
  private withdrawing: Promise<boolean> | null = null;
  private inFlight: Promise<SyncOutcome> | null = null;
  /** The storage section of the running cycle (S01): stop() waits for it, hooks run after it. */
  private writing: Promise<unknown> | null = null;
  private disposed = false;
  private again = false;
  private timer: unknown = null;
  private retryNotBefore = 0;
  private maxOpsOverride: number | null = null;
  private unsubscribeConnectivity: (() => void) | null = null;
  private readonly listeners = new Set<(status: SyncStatus) => void>();
  private current: SyncStatus = { state: "idle", pending: 0, nextRetryAt: null, lastSyncAt: null, reason: null, online: null };

  constructor(options: SyncEngineOptions) {
    this.scope = Object.freeze({ userId: options.scope.userId, instanceId: options.scope.instanceId });
    this.storage = options.storage;
    this.transport = options.transport;
    this.session = options.session;
    this.clock = options.clock ?? systemClock;
    this.lock = options.lock ?? noLock;
    this.hooks = options.hooks ?? {};
    this.limits = options.limits ?? {};
    this.pullLimit = options.pullLimit ?? PULL_PAGE_LIMIT;
    this.backoff = new Backoff(options.jitterRandom);
    this.deferredBackoff = new Backoff(options.jitterRandom, DEFERRED_STEPS_MS);
    this.queue = new OperationQueue(this.scope, this.storage, this.clock, options.random ?? defaultRandom());
    if (options.connectivity) {
      this.unsubscribeConnectivity = options.connectivity.subscribe((online) => this.onConnectivity(online));
    }
  }

  /**
   * Only for the signed-in user (S01). Loads the durable queue. It never re-opens a wiped scope (N7): a storage
   * that closes scopes re-opens them only when the platform starts a new session (sign-in).
   */
  async init(): Promise<void> {
    if (!this.alive()) throw new ScopeClosedError("The engine's user is not signed in");
    await this.queue.load();
    if (!this.alive()) throw new ScopeClosedError("Signed out during start-up");
    await markScopeCreated(this.storage, this.scope, this.clock.now());
    const lastSyncAt = (await this.storage.getMeta<number>(this.scope, META_LAST_SYNC)) ?? null;
    this.update({ pending: this.queue.size, lastSyncAt });
  }

  get status(): SyncStatus {
    return { ...this.current };
  }

  subscribe(listener: (status: SyncStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Records a local change; the caller applies it optimistically to its view. */
  async enqueue(input: EnqueueInput): Promise<QueuedOperation | null> {
    // S01: after sign-out (or for another signed-in user) a late UI action must not write into the store.
    if (!this.alive()) return null;
    const op = await this.queue.enqueue(input);
    this.update({ pending: this.queue.size });
    return op;
  }

  /**
   * "Undo" (F7b3-06): takes an op out of the queue only while it has not left. False when it is in the batch on
   * the wire, was attempted already, or the cycle is reloading the queue: the caller then sends the inverse op.
   *
   * H4-01: another tab with the same durable queue may be sending it. So it runs under the scope lock of the cycle
   * (ifAvailable: a busy lock = another tab is syncing = refuse, never wait), re-reads the queue from the store and
   * only then checks `attempts`. A cycle of this engine waits for it (`withdrawing`).
   */
  async withdraw(opId: string): Promise<boolean> {
    if (!this.alive() || this.inFlight || this.withdrawing || this.reloadingQueue || this.sending.has(opId)) return false;
    const run = this.lock.withLock(
      this.lockName(),
      async (acquired) => {
        if (acquired === false || !this.alive() || this.inFlight) return false;
        // re-read + check + remove in one queue step (H5-01); lock order: scope lock -> queue mutex -> storage
        const taken = await this.queue.withdrawUnsent(opId);
        this.update({ pending: this.queue.size });
        return taken;
      },
      { ifAvailable: true },
    );
    this.withdrawing = run.catch(() => false);
    try {
      return await run;
    } catch {
      return false; // storage closed (sign-out) or unreadable: nothing taken back
    } finally {
      this.withdrawing = null;
    }
  }

  private lockName(): string {
    return `mydashboard-sync:${scopeKey(this.scope)}`;
  }

  /** Sync after the debounce (UX 2.2), unless a backoff or a pause is in effect. */
  requestSync(delayMs = SYNC_DEBOUNCE_MS): void {
    if (this.current.state === "stopped" || this.current.state === "paused") return;
    if (this.current.state === "retrying") return; // the scheduled retry will pick it up
    this.schedule(delayMs, false);
  }

  /** Single flight: concurrent callers share one run; a call during a run triggers one more pass. */
  sync(): Promise<SyncOutcome> {
    if (this.inFlight) {
      this.again = true;
      return this.inFlight;
    }
    this.inFlight = this.runLoop().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /** After the app was updated (client_outdated) or the user signed in again. */
  resume(): void {
    if (this.disposed) return;
    if (this.current.state !== "paused" && this.current.state !== "stopped") return;
    this.update({ state: "idle", reason: null });
  }

  /**
   * dispose() and then wait (at most STOP_WAIT_MS) until a running cycle left its storage section. A cycle
   * that is still waiting for the network after that can no longer write: every step after an await checks
   * `disposed` first. Call it BEFORE wiping the storage (S01).
   */
  async stop(): Promise<void> {
    this.dispose();
    const writing = this.writing;
    if (!writing) return;
    let timer: unknown = null;
    const timeout = new Promise<void>((resolve) => {
      timer = this.clock.setTimeout(resolve, STOP_WAIT_MS);
    });
    await Promise.race([writing, timeout]);
    this.clock.clearTimeout(timer);
  }

  /** Stops timers and listeners; the queue stays in storage. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.unsubscribeConnectivity?.();
    this.unsubscribeConnectivity = null;
    this.update({ state: "stopped" });
    this.listeners.clear();
  }

  // ── internals ──────────────────────────────────────────────────────

  private async runLoop(): Promise<SyncOutcome> {
    let outcome: SyncOutcome;
    do {
      this.again = false;
      outcome = await this.runOnce();
    } while (this.again && outcome === "synced");
    return outcome;
  }

  private async runOnce(): Promise<SyncOutcome> {
    if (this.disposed || this.current.state === "stopped") return "stopped";
    if (this.current.state === "paused") return "paused";
    this.clearTimer();
    this.update({ state: "syncing", nextRetryAt: null });
    let result: CycleResult;
    const writing = this.lock.withLock(this.lockName(), () => this.cycle());
    this.writing = writing.catch(() => undefined);
    try {
      result = await writing;
    } catch (error) {
      if (error instanceof EngineStopped) return this.abort();
      if (error instanceof ScopeClosedError || (error as Error)?.name === "ScopeClosedError") {
        // The scope was wiped under us (S01): never retry into it.
        this.dispose();
        return "stopped";
      }
      // Storage or programming error: keep the queue, retry later.
      result = { ok: false, kind: "transient" };
    } finally {
      this.writing = null;
      this.sending.clear();
      this.reloadingQueue = false;
    }
    // Hooks of a failure run OUTSIDE the storage section, so a hook may stop/drop this engine (no deadlock).
    return typeof result === "string" ? result : this.fail(result);
  }

  private sessionMatches(): boolean {
    return this.session.currentUserId() === this.scope.userId;
  }

  private alive(): boolean {
    return !this.disposed && this.sessionMatches();
  }

  /** S01: after every await of the cycle, before the next write. */
  private check(): void {
    if (!this.alive()) throw new EngineStopped();
  }

  private async cycle(): Promise<CycleResult> {
    this.check();
    // An "Undo" of this tab that is re-reading the queue finishes first (it may remove an op of this batch).
    if (this.withdrawing) await this.withdrawing;
    this.check();
    // Another tab/window may have changed the durable queue while we waited for the lock. reload() swaps the copy
    // only after a complete read (H4-04: a failed read leaves a usable queue, enqueue keeps working).
    this.reloadingQueue = true;
    try {
      await this.queue.reload();
    } finally {
      this.reloadingQueue = false;
    }
    this.check();
    let cursor = (await this.storage.getMeta<string | null>(this.scope, META_CURSOR)) ?? null;
    let resetRequired = (await this.storage.getMeta<boolean>(this.scope, META_RESET)) === true;
    this.check();

    // ── push ── (each op leaves at most once per cycle: an op the server did not answer waits for the next cycle)
    const sentThisCycle = new Set<string>();
    let deferred = false;
    this.maxOpsOverride = this.deferredCap;
    for (;;) {
      const unsent = this.queue.all().filter((op) => !sentThisCycle.has(op.opId));
      if (!unsent.length) break;
      const limits = this.maxOpsOverride ? { ...this.limits, maxOps: this.maxOpsOverride } : this.limits;
      const { batch, oversized } = planBatch(unsent, cursor, limits);
      if (oversized.length) {
        await this.queue.remove(oversized.map((op) => op.opId));
        this.check();
        await this.hooks.onResults?.(this.scope, oversized.map((op) => ({ op, result: { opId: op.opId, status: "rejected", code: "too_large" } })));
        this.check();
        continue;
      }
      if (!batch.length) break;
      batch.forEach((op) => this.sending.add(op.opId));
      await this.queue.markAttempted(batch.map((op) => op.opId));
      this.check();
      const response = await this.transport.push(this.scope, { cursor, ops: batch.map(toWire) });
      this.check();
      if (!response.ok) {
        if (response.kind === "too_large") {
          if (batch.length > 1) {
            this.maxOpsOverride = Math.max(1, Math.floor(batch.length / 2));
            continue;
          }
          await this.queue.remove([batch[0].opId]);
          this.check();
          await this.hooks.onResults?.(this.scope, [{ op: batch[0], result: { opId: batch[0].opId, status: "rejected", code: "too_large" } }]);
          this.check();
          continue;
        }
        return response;
      }
      // the reduced size stays for the rest of this cycle (reset when the next cycle starts)
      batch.forEach((op) => sentThisCycle.add(op.opId));
      // `deferred`: not processed (server time budget); they stay queued unchanged (idempotent by opId).
      const deferredNow = Array.isArray(response.data.deferred) && response.data.deferred.length > 0;
      if (deferredNow) {
        deferred = true;
        this.deferredCap = Math.max(1, Array.isArray(response.data.results) ? response.data.results.length : 1);
      }
      await this.applyResults(batch, response.data.results ?? []);
      if (response.data.resetRequired) {
        resetRequired = true;
        await this.storage.setMeta(this.scope, META_RESET, true);
        this.check();
      } else {
        cursor = await this.applyPage(response.data, cursor);
      }
      this.update({ pending: this.queue.size });
      this.sending.clear();
      if (deferredNow) break; // the server is busy: no more batches in this cycle
    }

    // ── pull ──
    if (resetRequired) cursor = await this.startReset();
    let pages = 0;
    let morePages = false;
    for (;;) {
      this.check();
      const response = await this.transport.pull(this.scope, cursor, this.pullLimit);
      this.check();
      if (!response.ok) return response;
      if (response.data.resetRequired) {
        if (cursor === null) return { ok: false, kind: "transient" }; // server loop guard
        cursor = await this.startReset();
        continue;
      }
      // A page may be empty and still move the cursor on (scan budget, C-SEC-02). Any page with hasMore that does
      // NOT move it, empty or not (H4-03), would spin on a faulty server: back off.
      if (response.data.hasMore && (response.data.cursor ?? cursor) === cursor) return { ok: false, kind: "transient" };
      cursor = await this.applyPage(response.data, cursor);
      if (!response.data.hasMore) break;
      pages += 1;
      if (pages >= MAX_PULL_PAGES_PER_CYCLE) {
        morePages = true;
        break;
      }
    }

    if (morePages) {
      // F7b3-07: the rest of the feed in the next cycle; a reset in progress stays marked until it completes.
      this.backoff.reset();
      this.retryNotBefore = 0;
      this.update({ state: "idle", pending: this.queue.size, nextRetryAt: null, reason: null });
      // H4-03: with ops deferred in this cycle the deferred backoff still applies (never sooner than the debounce)
      this.scheduleNext(deferred, SYNC_DEBOUNCE_MS);
      return "synced";
    }

    await this.storage.deleteMeta(this.scope, META_RESET);
    this.check();
    const now = this.clock.now();
    await this.storage.setMeta(this.scope, META_LAST_SYNC, now);
    this.check();
    this.backoff.reset();
    this.retryNotBefore = 0;
    this.update({ state: "idle", pending: this.queue.size, lastSyncAt: now, nextRetryAt: null, reason: null });
    this.scheduleNext(deferred, null);
    return "synced";
  }

  /**
   * After a cycle: ops deferred by the server come back after the deferred backoff (F7b3-03), at most
   * DEFERRED_MAX_RETRIES rounds in a row. `minMs` = the cycle wants another run anyway (more feed pages).
   */
  private scheduleNext(deferred: boolean, minMs: number | null): void {
    if (deferred && this.queue.size) {
      if (this.deferredBackoff.attempts >= DEFERRED_MAX_RETRIES) {
        this.update({ reason: "deferred" });
        // the rest of the feed still comes, at the slowest deferred pace
        if (minMs !== null) this.schedule(Math.max(minMs, DEFERRED_STEPS_MS[DEFERRED_STEPS_MS.length - 1]), false);
        return;
      }
      this.schedule(Math.max(minMs ?? 0, this.deferredBackoff.next()), false);
      return;
    }
    if (!deferred) {
      this.deferredBackoff.reset();
      this.deferredCap = null;
    }
    if (minMs !== null) this.schedule(minMs, false);
  }

  private async startReset(): Promise<null> {
    this.check();
    await this.storage.setMeta(this.scope, META_RESET, true);
    this.check();
    await this.storage.clearRecords(this.scope);
    this.check();
    await this.storage.setMeta(this.scope, META_CURSOR, null);
    this.check();
    await this.hooks.onReset?.(this.scope);
    this.check();
    return null;
  }

  private async applyResults(batch: QueuedOperation[], results: OpResult[]): Promise<void> {
    const byId = new Map(batch.map((op) => [op.opId, op]));
    const items: ResultItem[] = [];
    for (const result of results) {
      const op = byId.get(result?.opId);
      if (!op) continue; // never act on results for ops we did not send in this batch
      items.push({ op, result });
    }
    // Ops without a result stay queued (already attempted): the retry is idempotent by opId.
    this.check();
    await this.queue.remove(items.map((item) => item.op.opId));
    this.check();
    if (items.length) await this.hooks.onResults?.(this.scope, items);
    this.check();
  }

  private async applyPage(page: ChangesPage, previousCursor: string | null): Promise<string | null> {
    const changes = Array.isArray(page.changes) ? page.changes : [];
    const upserts = changes.filter((c) => c.kind === "upsert");
    const deletes = changes.filter((c) => c.kind === "delete");
    this.check();
    if (upserts.length) {
      await this.storage.putRecords(
        this.scope,
        upserts.map((c) => ({ id: c.entityId, entityType: c.entityType, version: c.version, data: c.data, ...(c.rootId ? { rootId: c.rootId } : {}) })),
      );
      this.check();
    }
    if (deletes.length) {
      await this.storage.deleteRecords(this.scope, deletes.map((c) => c.entityId));
      this.check();
    }
    for (const change of changes.filter((c) => c.kind === "access_revoked")) {
      const lost = change.entityId;
      const records = await this.storage.listRecords(this.scope);
      this.check();
      await this.storage.deleteRecords(this.scope, records.filter((r) => r.id === lost || r.rootId === lost).map((r) => r.id));
      this.check();
      const dropped = await this.queue.removeWhere((op) => op.entityId === lost || op.rootId === lost);
      this.check();
      this.update({ pending: this.queue.size });
      await this.hooks.onAccessRevoked?.(this.scope, change, dropped);
      this.check();
    }
    if (changes.length) {
      await this.hooks.onChanges?.(this.scope, changes);
      this.check();
    }
    const cursor = page.cursor ?? previousCursor;
    await this.storage.setMeta(this.scope, META_CURSOR, cursor);
    this.check();
    return cursor;
  }

  private abort(): SyncOutcome {
    if (!this.disposed) this.update({ state: "idle" });
    return "aborted";
  }

  private async fail(failure: TransportFailure): Promise<SyncOutcome> {
    if (this.disposed) return "stopped";
    switch (failure.kind) {
      case "transient":
      case "too_large": {
        this.schedule(this.backoff.next(), true);
        return "retry_scheduled";
      }
      case "rate_limited": {
        const delay = this.backoff.next(failure.retryAfter ?? null);
        this.retryNotBefore = this.clock.now() + delay;
        this.schedule(delay, true);
        return "retry_scheduled";
      }
      case "scope_changed":
        return this.abort();
      case "client_outdated":
        this.update({ state: "paused", reason: "client_outdated" });
        await this.hooks.onClientOutdated?.(this.scope, failure.minVersion ?? null);
        return "paused";
      case "unauthorized":
        this.update({ state: "stopped", reason: "unauthorized" });
        await this.hooks.onUnauthorized?.(this.scope, failure.code ?? null);
        return "stopped";
      case "instance_forbidden":
        this.update({ state: "stopped", reason: "instance_forbidden" });
        await this.hooks.onInstanceForbidden?.(this.scope);
        return "stopped";
      case "module_forbidden":
        this.update({ state: "stopped", reason: "module_forbidden" });
        await this.hooks.onModuleForbidden?.(this.scope);
        return "stopped";
      default:
        this.schedule(this.backoff.next(), true);
        return "retry_scheduled";
    }
  }

  private schedule(delayMs: number, isRetry: boolean): void {
    if (this.disposed) return;
    this.clearTimer();
    const at = this.clock.now() + delayMs;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      void this.sync();
    }, delayMs);
    if (isRetry) this.update({ state: "retrying", nextRetryAt: at });
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** C41: the hint may shorten a network backoff, never a server-imposed wait, never deletes anything. */
  private onConnectivity(online: boolean): void {
    this.update({ online });
    if (!online || this.current.state !== "retrying") return;
    if (this.clock.now() < this.retryNotBefore) return;
    this.clearTimer();
    void this.sync();
  }

  private update(patch: Partial<SyncStatus>): void {
    this.current = { ...this.current, ...patch };
    const snapshot = this.status;
    this.listeners.forEach((listener) => {
      try {
        listener(snapshot);
      } catch {
        // a faulty listener must not break the sync
      }
    });
  }
}
