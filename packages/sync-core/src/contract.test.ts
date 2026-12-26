// Uses vitest globals. Contract details of the dashboard backend (C-backend, C-backend-fix) that the engine
// must handle: `deferred` operations (server time budget), empty pages with `hasMore`, catch-up (same cursor),
// 429 with Retry-After, dependency_failed, unknown `limit` values.
import { SyncEngine } from "./engine";
import { MemoryStorage } from "./memoryStorage";
import { FakeServer, ManualClock, flush, seededRandom } from "./test/fakes";
import type { ChangesPage, Scope, SyncRequest, SyncResponse, TransportResult } from "./types";

const A1: Scope = { userId: "user-a", instanceId: "inst-1" };

function setup(server: FakeServer = new FakeServer()) {
  const clock = new ManualClock();
  const storage = new MemoryStorage();
  const session = { currentUserId: () => "user-a" };
  const results: { code?: string; status: string }[] = [];
  const engine = new SyncEngine({
    scope: A1,
    storage,
    transport: server,
    session,
    clock,
    random: seededRandom(),
    jitterRandom: () => 0.5,
    hooks: { onResults: (_s, items) => void results.push(...items.map((i) => i.result)) },
  });
  return { engine, server, clock, storage, results };
}

const create = (id: string) => ({ type: "item.create" as const, entityId: id, payload: { text: id } });

/** Answers the first push with only part of the results and `deferred` for the rest (time budget). */
class DeferringServer extends FakeServer {
  deferOnce = 0;
  deferredIds: string[] = [];
  async push(scope: Scope, request: SyncRequest): Promise<TransportResult<SyncResponse>> {
    if (this.deferOnce > 0) {
      const keep = request.ops.slice(0, request.ops.length - this.deferOnce);
      const deferred = request.ops.slice(keep.length).map((op) => op.opId);
      this.deferOnce = 0;
      this.deferredIds = deferred;
      const response = await super.push(scope, { ...request, ops: keep });
      if (response.ok) return { ok: true, data: { ...response.data, deferred } };
      return response;
    }
    return super.push(scope, request);
  }
}

describe("deferred operations (server time budget)", () => {
  it("stay queued, unchanged, and leave again soon without waiting for the next poll", async () => {
    const server = new DeferringServer();
    const { engine, clock } = setup(server);
    await engine.init();
    for (const id of ["i1", "i2", "i3"]) await engine.enqueue(create(id));
    server.deferOnce = 2;
    expect(await engine.sync()).toBe("synced");
    expect(engine.queue.all().map((op) => op.entityId)).toEqual(["i2", "i3"]);
    const queued = engine.queue.all().map((op) => `${op.opId}:${op.seq}`);
    expect(queued.map((k) => k.split(":")[0])).toEqual(server.deferredIds);
    await clock.advance(1500);
    await flush();
    expect(engine.queue.size).toBe(0);
    // F7b3-03: the server processed 1 op of the batch, so the retry sends at most 1 op per batch
    expect(server.pushes).toHaveLength(3);
    expect(server.pushes.slice(1).flatMap((p) => p.request.ops.map((op) => `${op.opId}:${op.seq}`))).toEqual(queued); // same opId and seq: idempotent retry
  });
});

/** Pull pages under our control. */
class ScriptedPulls extends FakeServer {
  script: ChangesPage[] = [];
  async pull(scope: Scope, cursor: string | null, limit: number): Promise<TransportResult<ChangesPage>> {
    this.pulls.push({ scope, cursor, limit });
    const page = this.script.shift();
    return page ? { ok: true, data: page } : super.pull(scope, cursor, limit);
  }
}

describe("change feed pages", () => {
  it("an empty page with hasMore and a cursor that moved on is followed (C-SEC-02 scan budget)", async () => {
    const server = new ScriptedPulls();
    const { engine, storage } = setup(server);
    await engine.init();
    server.script = [
      { changes: [], cursor: "c1", hasMore: true },
      { changes: [], cursor: "c2", hasMore: true },
      { changes: [{ kind: "upsert", entityType: "template", entityId: "t1", data: { title: "T" }, version: 1 }], cursor: "c3", hasMore: false },
    ];
    expect(await engine.sync()).toBe("synced");
    expect(server.pulls.map((p) => p.cursor)).toEqual([null, "c1", "c2"]);
    expect(await storage.getMeta(A1, "cursor")).toBe("c3");
    expect((await storage.listRecords(A1)).map((r) => r.id)).toEqual(["t1"]);
  });

  it("an empty page with hasMore and the SAME cursor does not spin: the engine backs off", async () => {
    const server = new ScriptedPulls();
    const { engine, clock } = setup(server);
    await engine.init();
    server.script = Array.from({ length: 50 }, () => ({ changes: [], cursor: "c1", hasMore: true }));
    server.script.unshift({ changes: [], cursor: "c1", hasMore: true });
    expect(await engine.sync()).toBe("retry_scheduled");
    expect(server.pulls.length).toBeLessThanOrEqual(3);
    expect(engine.status.state).toBe("retrying");
    expect(clock.pendingTimers.length).toBe(1);
  });

  it("catch-up: sync applies the ops and returns the same cursor with hasMore; the pull continues later", async () => {
    class CatchUp extends FakeServer {
      async push(scope: Scope, request: SyncRequest): Promise<TransportResult<SyncResponse>> {
        const response = await super.push(scope, request);
        if (!response.ok) return response;
        return { ok: true, data: { ...response.data, changes: [], cursor: request.cursor, hasMore: true } };
      }
    }
    const server = new CatchUp();
    const { engine } = setup(server);
    await engine.init();
    await engine.enqueue(create("i1"));
    server.failures = [];
    expect(await engine.sync()).toBe("synced");
    expect(engine.queue.size).toBe(0);
    expect(server.pulls.length).toBeGreaterThan(0); // the changes come from /changes
  });
});

describe("rate limit and results", () => {
  it("429 waits at least Retry-After before the next attempt", async () => {
    const { engine, server, clock } = setup();
    await engine.init();
    await engine.enqueue(create("i1"));
    server.failures = [{ ok: false, kind: "rate_limited", retryAfter: 42 }];
    expect(await engine.sync()).toBe("retry_scheduled");
    expect(clock.pendingTimers[0]).toBeGreaterThanOrEqual(42_000);
    await clock.advance(41_000);
    expect(server.pushes).toHaveLength(1);
    await clock.advance(1_500);
    await flush();
    expect(engine.queue.size).toBe(0);
  });

  it("dependency_failed and an unknown limit are reported and leave the queue (no poison op)", async () => {
    class Rejecting extends FakeServer {
      async push(scope: Scope, request: SyncRequest): Promise<TransportResult<SyncResponse>> {
        const [first, second] = request.ops;
        return {
          ok: true,
          data: {
            results: [
              { opId: first.opId, status: "rejected", code: "limit_exceeded", limit: "somethingNew" } as never,
              { opId: second.opId, status: "rejected", code: "dependency_failed" },
            ],
            changes: [],
            cursor: "c9",
            hasMore: false,
          },
        };
      }
    }
    const { engine, results } = setup(new Rejecting());
    await engine.init();
    await engine.enqueue({ type: "run.start", entityId: "r1", payload: { templateId: "t1" } });
    await engine.enqueue({ type: "run_item.set_state", entityId: "ri1", payload: { state: "checked" }, expected: { state: "unchecked" }, rootId: "r1" });
    expect(await engine.sync()).toBe("synced");
    expect(engine.queue.size).toBe(0);
    expect(results.map((r) => r.code)).toEqual(["limit_exceeded", "dependency_failed"]);
  });
});
