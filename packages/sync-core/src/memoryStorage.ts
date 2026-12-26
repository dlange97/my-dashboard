import type { LocalRecord, QueuedOperation, Scope, StoragePort } from "./types";

export const scopeKey = (scope: Scope): string => `${scope.userId}|${scope.instanceId}`;

interface Bucket {
  scope: Scope;
  ops: Map<string, QueuedOperation>;
  meta: Map<string, unknown>;
  records: Map<string, LocalRecord>;
}

const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/**
 * StoragePort kept in memory only: tests, and the web default without "this is my device"
 * (SR-C33: data lives as long as the tab). Values are copied in and out like a real store.
 */
export class MemoryStorage implements StoragePort {
  private readonly buckets = new Map<string, Bucket>();

  private bucket(scope: Scope): Bucket {
    const key = scopeKey(scope);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { scope: { userId: scope.userId, instanceId: scope.instanceId }, ops: new Map(), meta: new Map(), records: new Map() };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  async loadOperations(scope: Scope) {
    return [...(this.buckets.get(scopeKey(scope))?.ops.values() ?? [])].map(clone);
  }

  async putOperations(scope: Scope, ops: QueuedOperation[]) {
    const bucket = this.bucket(scope);
    ops.forEach((op) => bucket.ops.set(op.opId, clone(op)));
  }

  async deleteOperations(scope: Scope, opIds: string[]) {
    const bucket = this.buckets.get(scopeKey(scope));
    opIds.forEach((id) => bucket?.ops.delete(id));
  }

  async getMeta<T>(scope: Scope, key: string) {
    return clone(this.buckets.get(scopeKey(scope))?.meta.get(key)) as T | undefined;
  }

  async setMeta(scope: Scope, key: string, value: unknown) {
    this.bucket(scope).meta.set(key, clone(value));
  }

  async deleteMeta(scope: Scope, key: string) {
    this.buckets.get(scopeKey(scope))?.meta.delete(key);
  }

  async putRecords(scope: Scope, records: LocalRecord[]) {
    const bucket = this.bucket(scope);
    records.forEach((record) => bucket.records.set(record.id, clone(record)));
  }

  async deleteRecords(scope: Scope, ids: string[]) {
    const bucket = this.buckets.get(scopeKey(scope));
    ids.forEach((id) => bucket?.records.delete(id));
  }

  async listRecords(scope: Scope) {
    return [...(this.buckets.get(scopeKey(scope))?.records.values() ?? [])].map(clone);
  }

  async clearRecords(scope: Scope) {
    this.buckets.get(scopeKey(scope))?.records.clear();
  }

  async wipeScope(scope: Scope) {
    this.buckets.delete(scopeKey(scope));
  }

  async listScopes() {
    return [...this.buckets.values()].map((bucket) => ({ ...bucket.scope }));
  }

  /** O-2: everything of a scope, to move it into a durable store when the user opts in ("this is my device"). */
  exportScope(scope: Scope): { ops: QueuedOperation[]; records: LocalRecord[]; meta: [string, unknown][] } {
    const bucket = this.buckets.get(scopeKey(scope));
    return {
      ops: [...(bucket?.ops.values() ?? [])].map(clone),
      records: [...(bucket?.records.values() ?? [])].map(clone),
      meta: [...(bucket?.meta.entries() ?? [])].map(([key, value]) => [key, clone(value)] as [string, unknown]),
    };
  }

  /** Synchronous count of queued ops of a user (beforeunload cannot wait for a promise). */
  pendingCountSync(userId: string): number {
    let total = 0;
    this.buckets.forEach((bucket) => {
      if (bucket.scope.userId === userId) total += bucket.ops.size;
    });
    return total;
  }

  /** Drops everything (sign-out). */
  async wipeAll() {
    this.buckets.clear();
  }
}
