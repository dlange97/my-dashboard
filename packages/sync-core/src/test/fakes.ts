// Test doubles for sync-core (no DOM): a manual clock, a seeded random source and a fake server
// that implements the C0 contract (idempotency by opId, compare-and-set per field, change log + cursor).
import type {
  Change,
  ChangesPage,
  ClockPort,
  FieldValues,
  Operation,
  OpResult,
  RandomPort,
  Scope,
  SyncRequest,
  SyncResponse,
  TransportFailure,
  TransportPort,
  TransportResult,
} from "../types";

export class ManualClock implements ClockPort {
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private nextId = 1;
  constructor(public time = Date.UTC(2026, 11, 23, 10, 0, 0)) {}
  now() {
    return this.time;
  }
  setTimeout(fn: () => void, ms: number) {
    const id = this.nextId++;
    this.timers.push({ at: this.time + ms, fn, id });
    return id;
  }
  clearTimeout(handle: unknown) {
    this.timers = this.timers.filter((t) => t.id !== handle);
  }
  get pendingTimers() {
    return this.timers.map((t) => t.at - this.time);
  }
  /** Advances time and fires due timers (in order). */
  async advance(ms: number) {
    const target = this.time + ms;
    for (;;) {
      const due = this.timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.timers = this.timers.filter((t) => t !== due);
      this.time = due.at;
      due.fn();
      await flush();
    }
    this.time = target;
    await flush();
  }
}

export async function flush() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

export function seededRandom(seed = 42): RandomPort {
  let state = seed >>> 0;
  return {
    getRandomValues<T extends Uint8Array>(array: T): T {
      for (let i = 0; i < array.length; i += 1) {
        state = (state * 1664525 + 1013904223) >>> 0;
        array[i] = state >>> 24;
      }
      return array;
    },
  };
}

interface ServerRecord {
  entityType: string;
  fields: FieldValues;
  version: number;
  rootId?: string;
  instanceId: string;
}

type PushCall = { scope: Scope; request: SyncRequest };
type PullCall = { scope: Scope; cursor: string | null; limit: number };

/**
 * In-memory server + transport. Every request is recorded (`pushes`, `pulls`) so tests can assert
 * what left the device. `failures` are consumed one per call before the server is reached;
 * `loseResponseOnce` applies the batch and then reports a network error (response lost).
 */
export class FakeServer implements TransportPort {
  records = new Map<string, ServerRecord>();
  processed = new Map<string, { body: string; result: OpResult }>();
  log: { seq: number; instanceId: string; change: Change }[] = [];
  pushes: PushCall[] = [];
  pulls: PullCall[] = [];
  failures: TransportFailure[] = [];
  loseResponseOnce = false;
  pushResetRequired = false;
  pullResetRequiredFor: string | null = null;
  maxBodyOps = Infinity;
  private seq = 0;

  private entityTypeOf(type: string) {
    return type.split(".")[0];
  }

  private record(instanceId: string, kind: Change["kind"], entityType: string, entityId: string, data?: unknown, rootId?: string) {
    this.seq += 1;
    const change: Change = { kind, entityType, entityId };
    if (data !== undefined) change.data = data;
    if (rootId) change.rootId = rootId;
    const rec = this.records.get(entityId);
    if (rec && kind === "upsert") change.version = rec.version;
    this.log.push({ seq: this.seq, instanceId, change });
  }

  /** Change made by "someone else" directly on the server. */
  serverEdit(instanceId: string, entityId: string, fields: FieldValues, entityType = "run_item", rootId?: string) {
    const rec = this.records.get(entityId) ?? { entityType, fields: {}, version: 0, instanceId, rootId };
    rec.fields = { ...rec.fields, ...fields };
    rec.version += 1;
    this.records.set(entityId, rec);
    this.record(instanceId, "upsert", rec.entityType, entityId, { ...rec.fields }, rec.rootId);
  }

  revokeAccess(instanceId: string, templateId: string) {
    this.record(instanceId, "access_revoked", "template", templateId);
  }

  private apply(scope: Scope, op: Operation): OpResult {
    const key = `${scope.userId}|${scope.instanceId}|${op.opId}`;
    const body = JSON.stringify(op);
    const seen = this.processed.get(key);
    if (seen) return seen.body === body ? seen.result : { opId: op.opId, status: "rejected", code: "op_id_reused" };
    const result = this.applyNew(scope, op);
    this.processed.set(key, { body, result });
    return result;
  }

  private applyNew(scope: Scope, op: Operation): OpResult {
    const rec = this.records.get(op.entityId);
    if (rec && rec.instanceId !== scope.instanceId) return { opId: op.opId, status: "rejected", code: "not_found" };
    const entityType = this.entityTypeOf(op.type);
    if (op.type.endsWith(".create") || op.type === "run.start") {
      if (rec) return { opId: op.opId, status: "rejected", code: "conflict_id" };
      this.records.set(op.entityId, { entityType, fields: { ...op.payload }, version: 1, instanceId: scope.instanceId });
      this.record(scope.instanceId, "upsert", entityType, op.entityId, { ...op.payload });
      return { opId: op.opId, status: "applied" };
    }
    if (!rec) return { opId: op.opId, status: "rejected", code: "not_found" };
    if (op.type.endsWith(".delete")) {
      this.records.delete(op.entityId);
      this.record(scope.instanceId, "delete", entityType, op.entityId);
      return { opId: op.opId, status: "applied" };
    }
    if (op.expected) {
      const fields = Object.keys(op.payload);
      const allTarget = fields.every((f) => JSON.stringify(rec.fields[f]) === JSON.stringify(op.payload[f]));
      if (allTarget) return { opId: op.opId, status: "noop" };
      const matches = fields.every((f) => JSON.stringify(rec.fields[f]) === JSON.stringify(op.expected?.[f]));
      // The server envelope (ChangeFeed::current): the record as the feed shows it, with the SERVER rootId.
      if (!matches)
        return { opId: op.opId, status: "conflict", current: { entityType: rec.entityType, entityId: op.entityId, version: rec.version, data: { ...rec.fields }, ...(rec.rootId ? { rootId: rec.rootId } : {}) } };
    }
    rec.fields = { ...rec.fields, ...op.payload };
    rec.version += 1;
    this.record(scope.instanceId, "upsert", rec.entityType, op.entityId, { ...rec.fields }, rec.rootId);
    return { opId: op.opId, status: "applied" };
  }

  private page(scope: Scope, cursor: string | null, limit: number): ChangesPage {
    const from = cursor === null ? 0 : Number(cursor);
    const entries = this.log.filter((e) => e.instanceId === scope.instanceId && e.seq > from);
    const slice = entries.slice(0, limit);
    const last = slice.length ? slice[slice.length - 1].seq : from;
    return { changes: slice.map((e) => e.change), cursor: String(last), hasMore: entries.length > slice.length };
  }

  async push(scope: Scope, request: SyncRequest): Promise<TransportResult<SyncResponse>> {
    this.pushes.push({ scope, request: JSON.parse(JSON.stringify(request)) });
    const failure = this.failures.shift();
    if (failure) return failure;
    if (request.ops.length > this.maxBodyOps) return { ok: false, kind: "too_large" };
    const ops = [...request.ops].sort((a, b) => a.seq - b.seq);
    const results = ops.map((op) => this.apply(scope, op));
    if (this.loseResponseOnce) {
      this.loseResponseOnce = false;
      return { ok: false, kind: "transient" };
    }
    if (this.pushResetRequired) {
      this.pushResetRequired = false;
      return { ok: true, data: { results, changes: [], cursor: null, hasMore: false, resetRequired: true } };
    }
    return { ok: true, data: { results, ...this.page(scope, request.cursor, 500) } };
  }

  async pull(scope: Scope, cursor: string | null, limit: number): Promise<TransportResult<ChangesPage>> {
    this.pulls.push({ scope, cursor, limit });
    const failure = this.failures.shift();
    if (failure) return failure;
    if (this.pullResetRequiredFor !== null && cursor === this.pullResetRequiredFor) {
      this.pullResetRequiredFor = null;
      return { ok: true, data: { changes: [], cursor: null, hasMore: false, resetRequired: true } };
    }
    return { ok: true, data: this.page(scope, cursor, limit) };
  }

  changesFor(entityId: string) {
    return this.log.filter((e) => e.change.entityId === entityId);
  }
}
