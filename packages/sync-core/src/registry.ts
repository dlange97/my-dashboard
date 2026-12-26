import { SyncEngine, type SyncEngineOptions, type SyncOutcome } from "./engine";
import { scopeKey } from "./memoryStorage";
import type { Scope } from "./types";

export type EngineFactoryOptions = Omit<SyncEngineOptions, "scope">;

/**
 * One engine per (user, instance) (C37, C0 4.4): switching the instance neither sends nor deletes
 * the queue of another instance; `syncAll` sends every queue of the signed-in user in its own scope.
 */
export class SyncRegistry {
  private readonly engines = new Map<string, Promise<SyncEngine>>();

  constructor(private readonly options: EngineFactoryOptions) {}

  engineFor(scope: Scope): Promise<SyncEngine> {
    const key = scopeKey(scope);
    let engine = this.engines.get(key);
    if (!engine) {
      const created = new SyncEngine({ ...this.options, scope });
      engine = created.init().then(() => created);
      engine.catch(() => this.engines.delete(key));
      this.engines.set(key, engine);
    }
    return engine;
  }

  /** Syncs the active scope and every other scope of the SAME verified user with pending ops. */
  async syncAll(active: Scope | null): Promise<Map<string, SyncOutcome>> {
    const userId = this.options.session.currentUserId();
    const outcomes = new Map<string, SyncOutcome>();
    if (!userId) return outcomes;
    const scopes = (await this.options.storage.listScopes()).filter((scope) => scope.userId === userId);
    if (active && active.userId === userId && !scopes.some((s) => scopeKey(s) === scopeKey(active))) scopes.push(active);
    for (const scope of scopes) {
      const engine = await this.engineFor(scope);
      const isActive = active !== null && scopeKey(scope) === scopeKey(active);
      if (isActive || engine.queue.size > 0) outcomes.set(scopeKey(scope), await engine.sync());
    }
    return outcomes;
  }

  /**
   * O-6: sends every queue of the signed-in user and reports the progress (`sent` of `total` ops that left the
   * queue: applied, conflicts and rejections count as sent). Used by "Send and turn off" (U3) and the sign-out
   * dialog (U2 2.5). `failed` = ops still queued afterwards (network, pause, stop).
   */
  async flush(onProgress?: (progress: FlushProgress) => void): Promise<FlushResult> {
    const userId = this.options.session.currentUserId();
    if (!userId) return { sent: 0, total: 0, failed: 0 };
    const scopes = (await this.options.storage.listScopes()).filter((scope) => scope.userId === userId);
    const engines: SyncEngine[] = [];
    for (const scope of scopes) {
      const engine = await this.engineFor(scope);
      if (engine.queue.size > 0) engines.push(engine);
    }
    const start = new Map(engines.map((engine) => [engine, engine.queue.size]));
    const total = [...start.values()].reduce((a, b) => a + b, 0);
    const remaining = () => engines.reduce((sum, engine) => sum + Math.min(engine.queue.size, start.get(engine) ?? 0), 0);
    let lastSent = -1;
    const report = () => {
      const sent = total - remaining();
      if (sent !== lastSent) {
        lastSent = sent;
        onProgress?.({ sent, total });
      }
    };
    report();
    const unsubscribe = engines.map((engine) => engine.subscribe(report));
    try {
      for (const engine of engines) {
        await engine.sync();
        report();
      }
    } finally {
      unsubscribe.forEach((off) => off());
    }
    const failed = remaining();
    return { sent: total - failed, total, failed };
  }

  /** Stops and forgets the engine of a scope. Call it BEFORE wiping the scope (S01): it waits for a running cycle. */
  async drop(scope: Scope): Promise<void> {
    const key = scopeKey(scope);
    const engine = this.engines.get(key);
    this.engines.delete(key);
    if (engine) await (await engine.catch(() => null))?.stop();
  }

  /** Stops every engine (sign-out, forced logout) and waits for running cycles, before the store is wiped. */
  async dropAll(): Promise<void> {
    const all = [...this.engines.values()];
    this.engines.clear();
    await Promise.all(all.map(async (engine) => (await engine.catch(() => null))?.stop()));
  }
}

export interface FlushProgress {
  sent: number;
  total: number;
}

export interface FlushResult extends FlushProgress {
  failed: number;
}
