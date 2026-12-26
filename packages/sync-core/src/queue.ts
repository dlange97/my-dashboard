import type { ClockPort, EnqueueInput, FieldValues, QueuedOperation, RandomPort, Scope, StoragePort } from "./types";
import { uuidv7 } from "./uuid";

/** C0 2.8: pending operations per (user, instance). Above it the UI blocks further offline changes. */
export const MAX_QUEUE_SIZE = 5000;
export const QUEUE_NEAR_LIMIT = 4500;

const META_DEVICE_ID = "deviceId";
const META_SEQ = "seq";

export class QueueLimitError extends Error {
  readonly code = "queue_limit";
  constructor() {
    super(`Offline queue limit (${MAX_QUEUE_SIZE}) reached`);
    this.name = "QueueLimitError";
  }
}

const isCreate = (type: string) => type.endsWith(".create") || type === "run.start";
const isDelete = (type: string) => type.endsWith(".delete");
const isMove = (type: string) => type.endsWith(".move");

function sameKeys(a: FieldValues, b: FieldValues): boolean {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Durable, seq-ordered operation queue of ONE scope. Coalescing (C0 4.2 point 8) only touches ops
 * that were never handed to the transport (`attempts === 0`): a sent op keeps its exact content,
 * because the same opId with another body is `op_id_reused` on the server.
 */
export class OperationQueue {
  private ops: QueuedOperation[] = [];
  private deviceId = "";
  private seq = 0;
  private loaded = false;
  private reloading: Promise<void> | null = null;
  /**
   * H5-01: one step at a time. enqueue, remove, removeWhere, markAttempted, load and reload run one after the other,
   * so a reload can never read the store halfway through an enqueue and swap in a copy without its op.
   *
   * Lock order (no deadlock): scope lock (LockPort, cycle or withdraw) -> queue mutex -> storage. The mutex is
   * innermost: a step only awaits the storage, never the scope lock, the engine or another queue step, and the
   * engine never holds it while it waits for the scope lock or for `withdrawing`.
   */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    readonly scope: Scope,
    private readonly storage: StoragePort,
    private readonly clock: ClockPort,
    private readonly random: RandomPort,
  ) {}

  private exclusive<T>(step: () => Promise<T>): Promise<T> {
    const run = this.tail.then(step);
    this.tail = run.catch(() => undefined); // a failed step does not block the next ones
    return run;
  }

  load(): Promise<void> {
    return this.exclusive(() => this.loadNow());
  }

  private async loadNow(): Promise<void> {
    if (this.loaded) return;
    const stored = await this.storage.loadOperations(this.scope);
    // Defence in depth: never adopt ops of another scope, whatever the storage returned.
    this.ops = stored
      .filter((op) => op.userId === this.scope.userId && op.instanceId === this.scope.instanceId)
      .sort((a, b) => a.seq - b.seq);
    this.deviceId = (await this.storage.getMeta<string>(this.scope, META_DEVICE_ID)) ?? "";
    if (!this.deviceId) {
      this.deviceId = uuidv7(this.clock.now(), this.random);
      await this.storage.setMeta(this.scope, META_DEVICE_ID, this.deviceId);
    }
    const storedSeq = (await this.storage.getMeta<number>(this.scope, META_SEQ)) ?? 0;
    this.seq = Math.max(storedSeq, ...this.ops.map((op) => op.seq), 0);
    this.loaded = true;
  }

  /**
   * Re-reads the durable queue (another tab may have sent or changed it). The new copy replaces the old one only
   * when the whole read succeeded: a failed read keeps the queue usable (H4-04). It runs in the queue mutex (H5-01).
   */
  async reload(): Promise<void> {
    if (this.reloading) return this.reloading;
    const run = this.exclusive(async () => {
      const fresh = new OperationQueue(this.scope, this.storage, this.clock, this.random);
      await fresh.loadNow();
      this.ops = fresh.ops;
      this.deviceId = fresh.deviceId;
      this.seq = fresh.seq;
      this.loaded = true;
    });
    this.reloading = run;
    try {
      await run;
    } finally {
      this.reloading = null;
    }
  }

  get size(): number {
    return this.ops.length;
  }

  get device(): string {
    return this.deviceId;
  }

  /** Snapshot in seq order. */
  all(): QueuedOperation[] {
    return [...this.ops];
  }

  oldestEnqueuedAt(): number | null {
    return this.ops.length ? Math.min(...this.ops.map((op) => op.enqueuedAt)) : null;
  }

  /**
   * Adds a change. Returns the op that now carries it (new or coalesced) or null when the change
   * cancelled pending work (revert to the pre-queue value, create + delete before sending).
   */
  enqueue(input: EnqueueInput): Promise<QueuedOperation | null> {
    return this.exclusive(() => this.enqueueNow(input));
  }

  private async enqueueNow(input: EnqueueInput): Promise<QueuedOperation | null> {
    this.assertLoaded();
    const payload = input.payload ?? {};
    const pendingOnEntity = this.ops.filter((op) => op.attempts === 0 && op.entityId === input.entityId);

    if (isDelete(input.type)) {
      const createdLocally = pendingOnEntity.some((op) => isCreate(op.type));
      // Pending work on the entity (and, for a local create, on its children) is moot.
      const drop = this.ops.filter(
        (op) =>
          op.attempts === 0 &&
          (op.entityId === input.entityId || (createdLocally && op.rootId === input.entityId)),
      );
      await this.removeOps(drop.map((op) => op.opId));
      if (createdLocally) return null; // E8: the server never hears about it
      return this.append(input.type, input.entityId, payload, undefined, input.rootId);
    }

    if (isMove(input.type)) {
      const previous = pendingOnEntity.find((op) => op.type === input.type);
      if (previous) {
        previous.payload = { ...payload };
        previous.clientAt = new Date(this.clock.now()).toISOString();
        await this.storage.putOperations(this.scope, [previous]);
        return previous;
      }
      return this.append(input.type, input.entityId, payload, undefined, input.rootId);
    }

    if (!isCreate(input.type) && input.expected) {
      // Same fields of the same record, not sent yet: one op with the ORIGINAL expected.
      const previous = [...pendingOnEntity].reverse().find((op) => op.type === input.type && op.expected && sameKeys(op.payload, payload));
      if (previous) {
        if (deepEqual(payload, previous.expected)) {
          await this.removeOps([previous.opId]); // back to what the server has: nothing to send
          return null;
        }
        previous.payload = { ...payload };
        previous.clientAt = new Date(this.clock.now()).toISOString();
        await this.storage.putOperations(this.scope, [previous]);
        return previous;
      }
      if (deepEqual(payload, input.expected)) return null; // no-op change
    }

    // An update of a record created in this queue folds into its create.
    if (!isCreate(input.type) && input.type.endsWith(".update")) {
      const create = pendingOnEntity.find((op) => isCreate(op.type));
      if (create) {
        create.payload = { ...create.payload, ...payload };
        await this.storage.putOperations(this.scope, [create]);
        return create;
      }
    }

    return this.append(input.type, input.entityId, payload, input.expected, input.rootId);
  }

  /** Persists attempts > 0 BEFORE the request leaves: after a crash the op is treated as possibly applied. */
  markAttempted(opIds: string[]): Promise<void> {
    // The counter goes up at once (an enqueue waiting for the mutex must not coalesce into an op of the batch that
    // is leaving); only the write waits for its turn.
    const set = new Set(opIds);
    const touched = this.ops.filter((op) => set.has(op.opId));
    touched.forEach((op) => {
      op.attempts += 1;
    });
    return this.exclusive(async () => {
      if (touched.length) await this.storage.putOperations(this.scope, touched);
    });
  }

  /**
   * "Undo" in ONE mutex step (H5-01): re-read the store (another tab may have sent it), then remove the op only if
   * it was never attempted. No enqueue can coalesce into it between the check and the removal.
   */
  withdrawUnsent(opId: string): Promise<boolean> {
    return this.exclusive(async () => {
      const fresh = new OperationQueue(this.scope, this.storage, this.clock, this.random);
      await fresh.loadNow();
      this.ops = fresh.ops;
      this.deviceId = fresh.deviceId;
      this.seq = fresh.seq;
      this.loaded = true;
      const op = this.ops.find((entry) => entry.opId === opId);
      if (!op || op.attempts > 0) return false;
      await this.removeOps([opId]);
      return true;
    });
  }

  remove(opIds: string[]): Promise<void> {
    return this.exclusive(() => this.removeOps(opIds));
  }

  removeWhere(predicate: (op: QueuedOperation) => boolean): Promise<QueuedOperation[]> {
    return this.exclusive(async () => {
      const removed = this.ops.filter(predicate);
      await this.removeOps(removed.map((op) => op.opId));
      return removed;
    });
  }

  /** Forget the in-memory state (after a wipe of the scope). */
  reset(): void {
    this.ops = [];
    this.loaded = false;
    this.deviceId = "";
    this.seq = 0;
  }

  private async append(
    type: QueuedOperation["type"],
    entityId: string,
    payload: FieldValues,
    expected: FieldValues | undefined,
    rootId: string | undefined,
  ): Promise<QueuedOperation> {
    if (this.ops.length >= MAX_QUEUE_SIZE) throw new QueueLimitError();
    this.seq += 1;
    const now = this.clock.now();
    const op: QueuedOperation = {
      opId: uuidv7(now, this.random),
      deviceId: this.deviceId,
      seq: this.seq,
      instanceId: this.scope.instanceId,
      userId: this.scope.userId,
      type,
      entityId,
      payload: { ...payload },
      clientAt: new Date(now).toISOString(),
      attempts: 0,
      enqueuedAt: now,
    };
    if (expected !== undefined) op.expected = { ...expected };
    if (rootId !== undefined) op.rootId = rootId;
    // seq first: a crash between the two writes skips a number, never reuses one.
    await this.storage.setMeta(this.scope, META_SEQ, this.seq);
    await this.storage.putOperations(this.scope, [op]);
    this.ops.push(op);
    return op;
  }

  private async removeOps(opIds: string[]): Promise<void> {
    if (!opIds.length) return;
    const set = new Set(opIds);
    this.ops = this.ops.filter((op) => !set.has(op.opId));
    await this.storage.deleteOperations(this.scope, opIds);
  }

  private assertLoaded(): void {
    if (!this.loaded) throw new Error("OperationQueue.load() must run first");
  }
}
