import { keptQueueExpired, localCopyExpired, type SessionEndAction } from "./policy";
import type { Scope, StoragePort } from "./types";

const META_CURSOR = "cursor";
const META_LAST_SYNC = "lastSyncAt";
const META_CREATED = "createdAt";
const META_KEPT_SINCE = "queueKeptSince";
/** N2: highest device time ever recorded for the scope (never decreases). */
const META_HIGH_WATER = "clockHighWater";

export interface LifecycleReport {
  /** Scopes whose data was removed completely. */
  wiped: Scope[];
  /** Pending changes that were lost (shown as a number only, never their content). */
  lostChanges: number;
}

async function countOps(storage: StoragePort, scope: Scope): Promise<number> {
  return (await storage.loadOperations(scope)).length;
}

/** First write into a scope: the reference point of SR-C38 for a copy that never synced. */
export async function markScopeCreated(storage: StoragePort, scope: Scope, now: number): Promise<void> {
  if ((await storage.getMeta<number>(scope, META_CREATED)) === undefined) await storage.setMeta(scope, META_CREATED, now);
}

/**
 * Executes the forced-logout decision (SR-C36) for every scope of `userId`:
 * - keep_queue: the copy of data goes, the encrypted queue stays (30 days from its oldest op);
 * - wipe_all: everything of the user goes (key first, in the storage implementation).
 */
export interface SessionEndCleanup {
  /**
   * F7b3-02: meta keys of the app (not of sync-core) that hold a copy of server data, e.g. the "needs attention"
   * list. keep_queue removes them with the records: only the queue and its bookkeeping stay. A generic allowlist
   * would need a listMeta() port; the explicit list is the smaller change.
   */
  dropMeta?: readonly string[];
}

export async function applySessionEnd(
  storage: StoragePort,
  userId: string,
  action: SessionEndAction,
  now: number,
  options: SessionEndCleanup = {},
): Promise<LifecycleReport> {
  const report: LifecycleReport = { wiped: [], lostChanges: 0 };
  if (action === "none") return report;
  const scopes = (await storage.listScopes()).filter((scope) => scope.userId === userId);
  for (const scope of scopes) {
    if (action === "keep_queue") {
      await storage.clearRecords(scope);
      await storage.deleteMeta(scope, META_CURSOR);
      await storage.deleteMeta(scope, META_LAST_SYNC);
      for (const key of options.dropMeta ?? []) await storage.deleteMeta(scope, key);
      await storage.setMeta(scope, META_KEPT_SINCE, now);
    } else {
      report.lostChanges += await countOps(storage, scope);
      await storage.wipeScope(scope);
      report.wiped.push(scope);
    }
  }
  return report;
}

/** 403 instance / module access lost (C35c): only this scope goes. */
export async function wipeScopeNow(storage: StoragePort, scope: Scope): Promise<LifecycleReport> {
  const lostChanges = await countOps(storage, scope);
  await storage.wipeScope(scope);
  return { wiped: [scope], lostChanges };
}

/** C0 4.7 / SR-C35b: another user signs in on this device: every scope of other users goes before the first render. */
export async function wipeOtherUsers(storage: StoragePort, userId: string): Promise<LifecycleReport> {
  const report: LifecycleReport = { wiped: [], lostChanges: 0 };
  for (const scope of await storage.listScopes()) {
    if (scope.userId === userId) continue;
    report.lostChanges += await countOps(storage, scope);
    await storage.wipeScope(scope);
    report.wiped.push(scope);
  }
  return report;
}

/** Sign-out of everybody (explicit logout, trusted device switched off). */
export async function wipeEverything(storage: StoragePort): Promise<LifecycleReport> {
  const report: LifecycleReport = { wiped: [], lostChanges: 0 };
  for (const scope of await storage.listScopes()) {
    report.lostChanges += await countOps(storage, scope);
    await storage.wipeScope(scope);
    report.wiped.push(scope);
  }
  return report;
}

/**
 * Periodic / start-up housekeeping:
 * - SR-C36: a queue kept after expiry older than 30 days (from its oldest op) is deleted with its scope;
 * - SR-C38: a local copy without a successful sync for longer than min(30 days, session TTL) is deleted
 *   (records only; the queue follows SR-C36). Returns `blocked` scopes: offline start needs a sign-in.
 */
export async function enforceRetention(
  storage: StoragePort,
  now: number,
  sessionTtlMs?: number | null,
): Promise<LifecycleReport & { blocked: Scope[] }> {
  const report: LifecycleReport & { blocked: Scope[] } = { wiped: [], lostChanges: 0, blocked: [] };
  for (const scope of await storage.listScopes()) {
    // N2: the highest device time ever seen for the scope; a clock set back later does not move "now" back.
    const storedHighWater = (await storage.getMeta<number>(scope, META_HIGH_WATER)) ?? null;
    const highWater = typeof storedHighWater === "number" && Number.isFinite(storedHighWater) ? Math.max(storedHighWater, now) : now;
    if (highWater !== storedHighWater) await storage.setMeta(scope, META_HIGH_WATER, highWater);
    const keptSince = (await storage.getMeta<number>(scope, META_KEPT_SINCE)) ?? null;
    const ops = await storage.loadOperations(scope);
    const oldest = ops.length ? Math.min(...ops.map((op) => op.enqueuedAt)) : null;
    if (keptQueueExpired(oldest, now, undefined, { highWater, keptSince })) {
      report.lostChanges += ops.length;
      await storage.wipeScope(scope);
      report.wiped.push(scope);
      continue;
    }
    const lastSyncAt = (await storage.getMeta<number>(scope, META_LAST_SYNC)) ?? null;
    const createdAt = (await storage.getMeta<number>(scope, META_CREATED)) ?? null;
    if (localCopyExpired({ lastSyncAt, createdAt, sessionTtlMs, highWater }, now)) {
      await storage.clearRecords(scope);
      await storage.deleteMeta(scope, META_CURSOR);
      report.blocked.push(scope);
      if (!ops.length) {
        await storage.wipeScope(scope);
        report.wiped.push(scope);
      }
    }
  }
  return report;
}

/** "N changes waiting for sign-in": a number only, and only for the given user (SR-C36). */
export async function pendingCount(storage: StoragePort, userId: string): Promise<number> {
  let total = 0;
  for (const scope of await storage.listScopes()) {
    if (scope.userId === userId) total += await countOps(storage, scope);
  }
  return total;
}
