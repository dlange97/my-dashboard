// Uses vitest globals. F7b krok 4 (review F7b3): backoff of `deferred`, smaller batch after `deferred`,
// page cap of one pull cycle, withdraw of an op that is in a batch on the wire, `current` envelope of the
// server, keep_queue dropping app meta.
import { DEFERRED_MAX_RETRIES, MAX_PULL_PAGES_PER_CYCLE, SyncEngine } from "./engine";
import { applySessionEnd } from "./lifecycle";
import { MemoryStorage } from "./memoryStorage";
import { FakeServer, ManualClock, flush, seededRandom } from "./test/fakes";
import type { ChangesPage, Scope, SyncRequest, SyncResponse, TransportResult } from "./types";

const A1: Scope = { userId: "user-a", instanceId: "inst-1" };

function setup(server: FakeServer = new FakeServer(), clock = new ManualClock()) {
  const storage = new MemoryStorage();
  const results: { status: string; current?: unknown }[] = [];
  const engine = new SyncEngine({
    scope: A1,
    storage,
    transport: server,
    session: { currentUserId: () => "user-a" },
    clock,
    random: seededRandom(),
    jitterRandom: () => 0.5,
    hooks: { onResults: (_s, items) => void results.push(...items.map((i) => i.result)) },
  });
  return { engine, server, clock, storage, results };
}

const create = (id: string) => ({ type: "item.create" as const, entityId: id, payload: { text: id } });

/** Under load: processes only the first op of every push and defers the rest (time budget). */
class SlowServer extends FakeServer {
  slow = true;
  times: number[] = [];
  sizes: number[] = [];
  constructor(private readonly clock: ManualClock) {
    super();
  }
  async push(scope: Scope, request: SyncRequest): Promise<TransportResult<SyncResponse>> {
    this.times.push(this.clock.now());
    this.sizes.push(request.ops.length);
    if (!this.slow || request.ops.length <= 1) return super.push(scope, request);
    const response = await super.push(scope, { ...request, ops: request.ops.slice(0, 1) });
    if (!response.ok) return response;
    return { ok: true, data: { ...response.data, deferred: request.ops.slice(1).map((op) => op.opId) } };
  }
}

describe("F7b3-03: deferred backs off and does not burn the quota", () => {
  it("waits 1, 2, 4, 8… s between rounds the server defers completely", async () => {
    const clock = new ManualClock();
    const server = new SlowServer(clock);
    server.push = async (_scope, request) => {
      server.times.push(clock.now());
      server.sizes.push(request.ops.length);
      return { ok: true, data: { results: [], deferred: request.ops.map((op) => op.opId), changes: [], cursor: "0", hasMore: false } };
    };
    const { engine } = setup(server, clock);
    await engine.init();
    for (const id of ["i1", "i2", "i3"]) await engine.enqueue(create(id));
    await engine.sync();
    for (const ms of [1000, 2000, 4000, 8000]) await clock.advance(ms);
    const gaps = server.times.slice(1).map((t, i) => t - server.times[i]);
    expect(gaps).toEqual([1000, 2000, 4000, 8000]);
    expect(server.sizes).toEqual([3, 1, 1, 1, 1]); // nothing processed: one op per round, not the whole batch
  });

  it("the next batch carries no more than the server processed last time", async () => {
    const clock = new ManualClock();
    const server = new SlowServer(clock);
    const { engine } = setup(server, clock);
    await engine.init();
    for (const id of ["i1", "i2", "i3", "i4", "i5"]) await engine.enqueue(create(id));
    await engine.sync(); // i1 processed, the rest deferred
    await clock.advance(1000);
    expect(server.sizes[0]).toBe(5);
    expect(server.sizes.slice(1).every((n) => n <= 1)).toBe(true);
    expect(engine.queue.size).toBe(0); // one by one, each processed: done in the next cycle
  });

  it("resets after a round without deferred", async () => {
    const clock = new ManualClock();
    const server = new SlowServer(clock);
    const { engine } = setup(server, clock);
    await engine.init();
    for (const id of ["a", "b"]) await engine.enqueue(create(id));
    await engine.sync(); // a applied, b deferred
    await clock.advance(1000); // b applied, no deferred: streak resets
    expect(engine.queue.size).toBe(0);
    for (const id of ["c", "d"]) await engine.enqueue(create(id));
    const before = server.times.length;
    await engine.sync();
    await clock.advance(999);
    expect(server.times.length).toBe(before + 1);
    await clock.advance(1);
    expect(server.times.length).toBe(before + 2); // again after 1 s, not after 4 s
  });

  it("stops retrying by itself after DEFERRED_MAX_RETRIES rounds; the next request continues", async () => {
    const clock = new ManualClock();
    const server = new SlowServer(clock);
    const { engine } = setup(server, clock);
    // every push of 2+ ops defers all but one; with one op left and a server that always defers it:
    server.push = async (scope, request) => {
      server.times.push(clock.now());
      return { ok: true, data: { results: [], deferred: request.ops.map((op) => op.opId), changes: [], cursor: "0", hasMore: false } };
    };
    await engine.init();
    await engine.enqueue(create("x"));
    await engine.sync();
    for (let i = 0; i < DEFERRED_MAX_RETRIES + 5; i += 1) await clock.advance(120_000);
    expect(server.times.length).toBe(DEFERRED_MAX_RETRIES + 1);
    expect(engine.status.reason).toBe("deferred");
    await engine.sync();
    expect(server.times.length).toBe(DEFERRED_MAX_RETRIES + 2);
  });
});

class EndlessFeed extends FakeServer {
  pages = 0;
  async pull(scope: Scope, cursor: string | null, limit: number): Promise<TransportResult<ChangesPage>> {
    this.pulls.push({ scope, cursor, limit });
    this.pages += 1;
    const next = String(Number(cursor ?? 0) + 1);
    return { ok: true, data: { changes: [{ kind: "upsert", entityType: "item", entityId: `e${next}`, data: { text: next } }], cursor: next, hasMore: this.pages < 45 } };
  }
}

describe("F7b3-07: one pull cycle reads a bounded number of pages", () => {
  it("stops after MAX_PULL_PAGES_PER_CYCLE pages and continues in the next cycle", async () => {
    const server = new EndlessFeed();
    const { engine, clock } = setup(server);
    await engine.init();
    expect(await engine.sync()).toBe("synced");
    expect(server.pulls).toHaveLength(MAX_PULL_PAGES_PER_CYCLE);
    await clock.advance(5000);
    expect(server.pulls.length).toBeGreaterThan(MAX_PULL_PAGES_PER_CYCLE);
    await clock.advance(5000);
    await clock.advance(5000);
    expect(server.pages).toBe(45); // the whole feed, in several cycles
  });
});

describe("F7b3-06: withdraw (Undo) only takes back an op that is not on the wire", () => {
  it("true before the batch leaves, false while it is in flight (and it is sent)", async () => {
    const server = new FakeServer();
    const { engine } = setup(server);
    await engine.init();
    const early = await engine.enqueue(create("early"));
    expect(await engine.withdraw(early!.opId)).toBe(true);
    expect(engine.queue.size).toBe(0);

    const op = await engine.enqueue(create("late"));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const realPush = server.push.bind(server);
    server.push = async (scope, request) => {
      await gate;
      return realPush(scope, request);
    };
    const running = engine.sync();
    await flush();
    expect(await engine.withdraw(op!.opId)).toBe(false);
    release();
    await running;
    expect(server.records.has("late")).toBe(true);
  });
});

describe("F7b3-04: `current` is the server envelope", () => {
  it("FakeServer answers a conflict with {entityType, entityId, version, data, rootId}", async () => {
    const server = new FakeServer();
    server.serverEdit("inst-1", "ri1", { state: "unchecked", runId: "r1" }, "run_item", "t1");
    const { engine, results } = setup(server);
    await engine.init();
    await engine.sync();
    server.serverEdit("inst-1", "ri1", { state: "skipped" });
    await engine.enqueue({ type: "run_item.set_state", entityId: "ri1", payload: { state: "checked" }, expected: { state: "unchecked" }, rootId: "t1" });
    await engine.sync();
    const conflict = results.find((r) => r.status === "conflict");
    expect(conflict?.current).toEqual({ entityType: "run_item", entityId: "ri1", version: 2, data: { state: "skipped", runId: "r1" }, rootId: "t1" });
  });
});

describe("F7b3-02: keep_queue also drops app meta of the scope", () => {
  it("removes the listed meta, keeps the queue", async () => {
    const storage = new MemoryStorage();
    await storage.putOperations(A1, [{ opId: "o1", seq: 1, deviceId: "d", type: "item.create", entityId: "i1", payload: {}, attempts: 0, clientAt: "x", createdAt: 1 } as never]);
    await storage.setMeta(A1, "attention", [{ id: "o0", mine: "secret" }]);
    await applySessionEnd(storage, "user-a", "keep_queue", 10, { dropMeta: ["attention"] });
    expect(await storage.getMeta(A1, "attention")).toBeUndefined();
    expect(await storage.loadOperations(A1)).toHaveLength(1);
  });
});
