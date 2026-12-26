// Uses vitest globals. F7b krok 5 (re-review F7b4): withdraw across tabs (H4-01), state after failed cycles (H4-04),
// a feed page that does not move the cursor and the page cap together with `deferred` (H4-03).
import { DEFERRED_RETRY_MS, SYNC_DEBOUNCE_MS, SyncEngine } from "./engine";
import { MemoryStorage } from "./memoryStorage";
import { FakeServer, ManualClock, flush, seededRandom } from "./test/fakes";
import type { ChangesPage, LockPort, Scope, SyncRequest, SyncResponse, TransportPort, TransportResult } from "./types";

const S: Scope = { userId: "user-a", instanceId: "inst-1" };
const create = (id: string) => ({ type: "item.create" as const, entityId: id, payload: { text: id } });

function engineOn(storage: MemoryStorage, transport: TransportPort, extra: { lock?: LockPort; clock?: ManualClock } = {}) {
  return new SyncEngine({
    scope: S,
    storage,
    transport,
    session: { currentUserId: () => "user-a" },
    clock: extra.clock ?? new ManualClock(),
    random: seededRandom(),
    jitterRandom: () => 0.5,
    lock: extra.lock,
  });
}

describe("H4-01: withdraw across tabs (shared durable queue)", () => {
  it("F7B4_WITHDRAW_A: tab A cannot take back an op that tab B is sending", async () => {
    const storage = new MemoryStorage(); // stands for the encrypted store shared by two tabs
    const server = new FakeServer();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let entered: () => void = () => {};
    const inPush = new Promise<void>((r) => (entered = r));
    const slow: TransportPort = {
      push: async (scope, request) => {
        entered();
        await gate;
        return server.push(scope, request);
      },
      pull: (scope, cursor, limit) => server.pull(scope, cursor, limit),
    };
    const a = engineOn(storage, server);
    const b = engineOn(storage, slow);
    await a.init();
    await b.init();
    const op = await a.enqueue(create("01a2a9f8-0000-7000-8000-000000000001"));
    const syncing = b.sync(); // B loads the queue from the store and sends A's op
    await inPush;
    const withdrawn = await a.withdraw(op!.opId);
    release();
    await syncing;
    expect(withdrawn).toBe(false); // was true: "undone" in A, applied on the server
    expect(server.records.has("01a2a9f8-0000-7000-8000-000000000001")).toBe(true);
  });

  it("refuses while another tab holds the scope lock (ifAvailable), without waiting for it", async () => {
    const storage = new MemoryStorage();
    const held = new Set<string>(["mydashboard-sync:user-a|inst-1"]);
    const lock: LockPort = {
      withLock: (name, fn, options) => (options?.ifAvailable && held.has(name) ? fn(false) : fn(true)),
    };
    const a = engineOn(storage, new FakeServer(), { lock });
    await a.init();
    const op = await a.enqueue(create("x"));
    expect(await a.withdraw(op!.opId)).toBe(false);
    expect(a.queue.size).toBe(1);
    held.clear();
    expect(await a.withdraw(op!.opId)).toBe(true);
    expect(a.queue.size).toBe(0);
    expect(await storage.loadOperations(S)).toHaveLength(0);
  });
});

describe("H4-04: a failed cycle leaves no withdraw state behind", () => {
  it("after a transport failure a NEW op can still be taken back", async () => {
    const server = new FakeServer();
    const engine = engineOn(new MemoryStorage(), server);
    await engine.init();
    await engine.enqueue(create("sent"));
    server.failures.push({ ok: false, kind: "transient" });
    expect(await engine.sync()).toBe("retry_scheduled");
    const fresh = await engine.enqueue(create("fresh"));
    expect(await engine.withdraw(fresh!.opId)).toBe(true);
  });

  it("after the queue reload threw a NEW op can still be taken back", async () => {
    const storage = new MemoryStorage();
    const engine = engineOn(storage, new FakeServer());
    await engine.init();
    const real = storage.loadOperations.bind(storage);
    let failOnce = true;
    storage.loadOperations = async (scope) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("disk busy");
      }
      return real(scope);
    };
    expect(await engine.sync()).toBe("retry_scheduled");
    const fresh = await engine.enqueue(create("fresh"));
    expect(await engine.withdraw(fresh!.opId)).toBe(true);
  });
});

class StuckFeed extends FakeServer {
  async pull(scope: Scope, cursor: string | null, limit: number): Promise<TransportResult<ChangesPage>> {
    this.pulls.push({ scope, cursor, limit });
    // a faulty server: a change, hasMore, and the cursor does not move
    return { ok: true, data: { changes: [{ kind: "upsert", entityType: "item", entityId: "e1", data: { text: "x" } }], cursor: cursor ?? "7", hasMore: true } };
  }
}

describe("H4-03: change feed that does not move on", () => {
  it("a non-empty page with hasMore and the same cursor is a transient failure (backoff), not 20 pages", async () => {
    const server = new StuckFeed();
    const engine = engineOn(new MemoryStorage(), server);
    await engine.init();
    expect(await engine.sync()).toBe("retry_scheduled");
    expect(server.pulls.length).toBeLessThanOrEqual(2); // first page may move null -> "7"; the next one is caught
    expect(engine.status.state).toBe("retrying");
  });

  it("the page cap does not shortcut the deferred backoff", async () => {
    const clock = new ManualClock();
    const times: number[] = [];
    let pages = 0;
    const transport: TransportPort = {
      push: async (_scope, request: SyncRequest): Promise<TransportResult<SyncResponse>> => {
        times.push(clock.now());
        return { ok: true, data: { results: [], deferred: request.ops.map((op) => op.opId), changes: [], cursor: String(pages), hasMore: false } };
      },
      pull: async (_scope, cursor) => {
        pages += 1;
        return { ok: true, data: { changes: [{ kind: "upsert", entityType: "item", entityId: `p${pages}`, data: {} }], cursor: String(Number(cursor ?? 0) + 1), hasMore: true } };
      },
    };
    const engine = engineOn(new MemoryStorage(), transport, { clock });
    await engine.init();
    await engine.enqueue(create("x"));
    await engine.sync(); // deferred + more pages than one cycle may read
    await clock.advance(SYNC_DEBOUNCE_MS);
    await flush();
    expect(times).toHaveLength(1); // not after 500 ms
    await clock.advance(DEFERRED_RETRY_MS - SYNC_DEBOUNCE_MS);
    await flush();
    expect(times).toHaveLength(2);
  });
});
