// D2: the sync engine on the desktop = sync-core + the Rust store (over IPC) + the web transport (api.js).
// 429 `sync_in_progress` (C-backend-fix2): the SAME batch (same opIds) leaves again, not before Retry-After.
import { describe, expect, it } from "vitest";
import { SyncEngine } from "@mydashboard/sync-core";
import { ApiError } from "../../api/api.js";
import { createWebTransport } from "../../offline/syncTransport.js";
import { createDesktopStorage } from "./storage.js";
import { fakeRustStore } from "./fakeRustStore.js";

const A1 = { userId: "user-a", instanceId: "inst-1" };

class ManualClock {
  t = 1_000_000;
  timers = [];
  now() {
    return this.t;
  }
  setTimeout(fn, ms) {
    const timer = { at: this.t + ms, fn };
    this.timers.push(timer);
    return timer;
  }
  clearTimeout(timer) {
    this.timers = this.timers.filter((t) => t !== timer);
  }
  async advance(ms) {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (!next || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.fn();
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    }
    this.t = end;
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  }
}

function server() {
  const pushes = [];
  let busy = 1;
  return {
    pushes,
    async checklistsSync(instanceId, request) {
      pushes.push({ instanceId, opIds: request.ops.map((o) => o.opId) });
      if (busy > 0) {
        busy -= 1;
        throw new ApiError({ status: 429, code: "sync_in_progress", message: "busy", retryAfter: 2 });
      }
      return { results: request.ops.map((o) => ({ opId: o.opId, status: "applied" })), changes: [], cursor: "c1", hasMore: false };
    },
    async checklistsChanges() {
      return { changes: [], cursor: "c1", hasMore: false };
    },
  };
}

describe("desktop sync (D2)", () => {
  it("429 sync_in_progress: the same batch leaves again after Retry-After; the queue lives in the Rust store", async () => {
    const rust = fakeRustStore();
    const storage = createDesktopStorage({ invoke: rust.invoke });
    const backend = server();
    const clock = new ManualClock();
    const engine = new SyncEngine({
      scope: A1,
      storage,
      transport: createWebTransport({ client: backend }),
      session: { currentUserId: () => "user-a" },
      clock,
      jitterRandom: () => 0.5,
    });
    await engine.init();
    await engine.enqueue({ type: "item.create", entityId: "i1", payload: { text: "a" } });
    await engine.enqueue({ type: "item.create", entityId: "i2", payload: { text: "b" } });
    expect(await rust.memory.loadOperations(A1)).toHaveLength(2); // persisted through IPC

    expect(await engine.sync()).toBe("retry_scheduled");
    expect(backend.pushes).toHaveLength(1);
    await clock.advance(1_900);
    expect(backend.pushes).toHaveLength(1); // not before Retry-After (2 s)
    await clock.advance(30_000);
    expect(backend.pushes.length).toBeGreaterThanOrEqual(2);
    expect(backend.pushes[1].opIds).toEqual(backend.pushes[0].opIds);
    expect(backend.pushes[1].instanceId).toBe("inst-1");
    expect(engine.queue.size).toBe(0);
    expect(await rust.memory.loadOperations(A1)).toEqual([]);
    engine.dispose?.();
  });
});
