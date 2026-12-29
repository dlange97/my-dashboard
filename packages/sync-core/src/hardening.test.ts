// Uses vitest globals. F7a-fix (security review 2026-12-24): S01 (no write after the session ended or the
// engine stopped), S02 (refresh_missing per client type and refresh expiry), I3 (clock set back).
import { SyncEngine } from "./engine";
import { MemoryStorage } from "./memoryStorage";
import { CLOCK_SKEW_MS, DAY_MS, keptQueueExpired, localCopyExpired, sessionEndAction } from "./policy";
import { enforceRetention } from "./lifecycle";
import { SyncRegistry } from "./registry";
import { ManualClock, flush, seededRandom } from "./test/fakes";
import { ScopeClosedError, type Scope, type StoragePort, type TransportPort, type TransportResult } from "./types";

const A1: Scope = { userId: "user-a", instanceId: "inst-1" };
const WRITES = ["putOperations", "deleteOperations", "setMeta", "deleteMeta", "putRecords", "deleteRecords", "clearRecords"] as const;

/** MemoryStorage that records every write, so a test can assert "nothing was written after X". */
function recordingStorage() {
  const inner = new MemoryStorage();
  const writes: string[] = [];
  const storage = new Proxy(inner, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        if ((WRITES as readonly string[]).includes(prop as string)) writes.push(String(prop));
        return value.apply(target, args);
      };
    },
  }) as MemoryStorage;
  return { storage, writes };
}

/** Transport whose push/pull wait until the test releases them. */
function gatedTransport() {
  let releasePush: (r: TransportResult<never>) => void = () => {};
  let releasePull: (r: unknown) => void = () => {};
  const calls = { push: 0, pull: 0 };
  const transport: TransportPort = {
    push: () => {
      calls.push += 1;
      return new Promise((resolve) => {
        releasePush = resolve as never;
      });
    },
    pull: () => {
      calls.pull += 1;
      return new Promise((resolve) => {
        releasePull = resolve as never;
      });
    },
  };
  return { transport, calls, releasePush: (r: unknown) => releasePush(r as never), releasePull: (r: unknown) => releasePull(r) };
}

const page = (title: string) => ({
  ok: true,
  data: { changes: [{ kind: "upsert", entityId: "t1", entityType: "template", version: 1, data: { title } }], cursor: "c1", hasMore: false },
});

function setup(storage: StoragePort, transport: TransportPort, clock = new ManualClock()) {
  const session = { userId: "user-a" as string | null, currentUserId() { return this.userId; } };
  const engine = new SyncEngine({ scope: A1, storage, transport, session, clock, random: seededRandom(), jitterRandom: () => 0.5 });
  return { engine, session, clock };
}

describe("S01: nothing is written after the session ended or the engine stopped", () => {
  it("a pull answered after sign-out writes nothing (records, cursor)", async () => {
    const { storage, writes } = recordingStorage();
    const gate = gatedTransport();
    const { engine, session } = setup(storage, gate.transport);
    await engine.init();
    const run = engine.sync();
    await flush();
    expect(gate.calls.pull).toBe(1);
    const before = writes.length;
    session.userId = null; // signed out while the request is in flight
    gate.releasePull(page("SENTINEL"));
    expect(await run).toBe("aborted");
    expect(writes.slice(before)).toEqual([]);
    expect(await storage.listRecords(A1)).toEqual([]);
  });

  it("a push answered after dispose() applies no result and stores no cursor", async () => {
    const { storage, writes } = recordingStorage();
    const gate = gatedTransport();
    const { engine } = setup(storage, gate.transport);
    await engine.init();
    await engine.enqueue({ type: "item.update", entityId: "i-1", payload: { text: "x" }, expected: { text: "" } });
    const run = engine.sync();
    await flush();
    expect(gate.calls.push).toBe(1);
    const before = writes.length;
    engine.dispose();
    gate.releasePush({ ok: true, data: { results: [], changes: page("SENTINEL").data.changes, cursor: "c9", hasMore: false } });
    await run;
    expect(writes.slice(before)).toEqual([]);
    expect(await storage.getMeta(A1, "cursor")).toBeUndefined();
    expect(engine.status.state).toBe("stopped");
  });

  it("stop() resolves even while a request hangs (bounded wait) and nothing is written afterwards", async () => {
    const { storage, writes } = recordingStorage();
    const gate = gatedTransport();
    const clock = new ManualClock();
    const { engine } = setup(storage, gate.transport, clock);
    await engine.init();
    const run = engine.sync();
    await flush();
    let stopped = false;
    const stopping = engine.stop().then(() => {
      stopped = true;
    });
    await flush();
    expect(stopped).toBe(false); // waits for the cycle first...
    await clock.advance(5000); // ...but not forever
    await stopping;
    expect(stopped).toBe(true);
    const before = writes.length;
    gate.releasePull(page("SENTINEL"));
    await run;
    expect(writes.slice(before)).toEqual([]);
  });

  it("enqueue after dispose or for another signed-in user writes nothing", async () => {
    const { storage, writes } = recordingStorage();
    const { engine, session } = setup(storage, gatedTransport().transport);
    await engine.init();
    session.userId = "user-b";
    expect(await engine.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "x" } })).toBeNull();
    session.userId = "user-a";
    engine.dispose();
    const before = writes.length;
    expect(await engine.enqueue({ type: "item.create", entityId: "i-2", payload: { text: "x" } })).toBeNull();
    expect(writes.slice(before)).toEqual([]);
  });

  it("init() for a user who is not signed in writes nothing and fails", async () => {
    const { storage, writes } = recordingStorage();
    const { engine, session } = setup(storage, gatedTransport().transport);
    session.userId = "user-b";
    await expect(engine.init()).rejects.toBeInstanceOf(ScopeClosedError);
    expect(writes).toEqual([]);
  });

  it("a storage closed by a wipe (ScopeClosedError) stops the engine instead of retrying", async () => {
    const storage = new MemoryStorage();
    const clock = new ManualClock();
    const transport: TransportPort = {
      push: async () => ({ ok: false, kind: "transient" }),
      pull: async () => page("x") as never,
    };
    const { engine } = setup(storage, transport, clock);
    await engine.init();
    storage.putRecords = async () => {
      throw new ScopeClosedError();
    };
    expect(await engine.sync()).toBe("stopped");
    expect(clock.pendingTimers).toEqual([]);
  });

  it("registry.drop() called from the engine's own hook (403 instance) does not deadlock", async () => {
    const storage = new MemoryStorage();
    const session = { currentUserId: () => "user-a" };
    let registry: SyncRegistry;
    const dropped: string[] = [];
    registry = new SyncRegistry({
      storage,
      session,
      clock: new ManualClock(),
      random: seededRandom(),
      transport: { push: async () => ({ ok: false, kind: "instance_forbidden" }), pull: async () => ({ ok: false, kind: "instance_forbidden" }) },
      hooks: {
        async onInstanceForbidden(scope) {
          await registry.drop(scope);
          dropped.push(scope.instanceId);
        },
      },
    });
    const engine = await registry.engineFor(A1);
    expect(await engine.sync()).toBe("stopped");
    expect(dropped).toEqual(["inst-1"]);
  });

  it("registry.dropAll() waits for running cycles before it resolves", async () => {
    const { storage, writes } = recordingStorage();
    const gate = gatedTransport();
    const registry = new SyncRegistry({ storage, transport: gate.transport, session: { currentUserId: () => "user-a" }, clock: new ManualClock(), random: seededRandom() });
    const engine = await registry.engineFor(A1);
    const run = engine.sync();
    await flush();
    let dropped = false;
    const dropping = registry.dropAll().then(() => {
      dropped = true;
    });
    await flush();
    expect(dropped).toBe(false); // the cycle is still running: the caller must not wipe yet
    gate.releasePull(page("SENTINEL"));
    await dropping;
    const atDrop = writes.length;
    await run;
    expect(writes.filter((w) => w === "putRecords")).toEqual([]);
    expect(writes.length).toBe(atDrop);
  });
});

describe("S02: refresh_missing and the client type", () => {
  const now = Date.UTC(2026, 11, 24, 12);
  const trusted = { persistentAllowed: true, now };

  it.each([
    // code, client, refreshExpiresAt (relative to now), expected
    ["refresh_expired", "web", null, "keep_queue"],
    ["refresh_expired", "token", null, "keep_queue"],
    ["refresh_missing", "web", -1, "keep_queue"], // the cookie really expired
    ["refresh_missing", "web", CLOCK_SKEW_MS - 1, "keep_queue"], // within the clock tolerance
    ["refresh_missing", "web", CLOCK_SKEW_MS + 60_000, "wipe_all"], // cookie gone well before its expiry
    ["refresh_missing", "web", 10 * DAY_MS, "wipe_all"],
    ["refresh_missing", "web", null, "wipe_all"], // expiry unknown (old backend)
    ["refresh_missing", "token", -1, "wipe_all"], // token clients: lost token / mixed transport
    ["refresh_missing", "token", null, "wipe_all"],
    ["refresh_invalid", "web", -1, "wipe_all"],
    ["refresh_revoked", "web", -1, "wipe_all"],
    ["refresh_reused", "token", -1, "wipe_all"],
    ["account_inactive", "web", -1, "wipe_all"],
    ["client_type_mismatch", "web", -1, "wipe_all"],
    ["something_new", "web", -1, "wipe_all"],
    [null, "web", -1, "wipe_all"],
    ["transient", "web", null, "none"],
    ["transient", "token", null, "none"],
  ] as const)("%s / %s / expiry %s -> %s", (code, clientType, expiresIn, expected) => {
    const refreshExpiresAt = expiresIn === null ? null : now + expiresIn;
    expect(sessionEndAction(code, { ...trusted, clientType, refreshExpiresAt })).toBe(expected);
  });

  it("without the opt-in nothing is kept, whatever the code", () => {
    for (const code of ["refresh_expired", "refresh_missing"]) {
      for (const clientType of ["web", "token"] as const) {
        expect(sessionEndAction(code, { persistentAllowed: false, clientType, refreshExpiresAt: now - 1, now })).toBe("wipe_all");
      }
    }
  });
});

describe("I3: a clock set back does not stretch a kept queue", () => {
  it("now more than CLOCK_SKEW_MS before the oldest op expires the queue", () => {
    const oldest = Date.UTC(2026, 11, 1);
    expect(keptQueueExpired(oldest, oldest - CLOCK_SKEW_MS + 1)).toBe(false);
    expect(keptQueueExpired(oldest, oldest - CLOCK_SKEW_MS - 1)).toBe(true);
    expect(keptQueueExpired(oldest, oldest - 40 * DAY_MS)).toBe(true);
  });
});

// F7b step 1 (re-review 2026-12-24): N2 (clock stopped or set back inside the window), N7 (init re-opens nothing).
describe("N2: a kept queue expires with a stopped or set-back clock (high-water mark)", () => {
  const oldest = Date.UTC(2026, 0, 1);

  it("now before the highest time ever seen counts from that time", () => {
    expect(keptQueueExpired(oldest, oldest + 29 * DAY_MS)).toBe(false);
    expect(keptQueueExpired(oldest, oldest + 29 * DAY_MS, undefined, { highWater: oldest + 40 * DAY_MS })).toBe(true);
  });

  it("the window starts at the EARLIER of the oldest op and queueKeptSince", () => {
    // oldest op stamped with a clock set forward: queueKeptSince (earlier) wins
    expect(keptQueueExpired(oldest + 20 * DAY_MS, oldest + 31 * DAY_MS, undefined, { keptSince: oldest })).toBe(true);
    expect(keptQueueExpired(oldest + 20 * DAY_MS, oldest + 31 * DAY_MS)).toBe(false);
  });

  it("enforceRetention stores the high-water mark and wipes once the clock is set back after day 30", async () => {
    const storage = new MemoryStorage();
    const scope = A1;
    await storage.putOperations(scope, [
      { opId: "o1", deviceId: "d", seq: 1, instanceId: scope.instanceId, userId: scope.userId, type: "item.update", entityId: "i", payload: {}, expected: {}, clientAt: "", attempts: 0, enqueuedAt: oldest },
    ]);
    await storage.setMeta(scope, "queueKeptSince", oldest);
    expect((await enforceRetention(storage, oldest + 29 * DAY_MS)).wiped).toEqual([]);
    expect(await storage.getMeta(scope, "clockHighWater")).toBe(oldest + 29 * DAY_MS);
    // clock set back to day 2: the window still counts from day 29, so day 2 + 1 more day of "device time" is not
    // enough to reset it
    expect((await enforceRetention(storage, oldest + 2 * DAY_MS)).wiped).toEqual([]);
    expect(await storage.getMeta(scope, "clockHighWater")).toBe(oldest + 29 * DAY_MS); // never goes down
    // a later time seen once (e.g. at day 40) is remembered: setting the clock back afterwards does not help
    await storage.setMeta(scope, "clockHighWater", oldest + 40 * DAY_MS);
    const report = await enforceRetention(storage, oldest + 10 * DAY_MS);
    expect(report.wiped).toEqual([scope]);
  });

  it("the local copy validity (C38) also uses the high-water mark", () => {
    const created = oldest;
    expect(localCopyExpired({ createdAt: created }, created + 10 * DAY_MS)).toBe(false);
    expect(localCopyExpired({ createdAt: created, highWater: created + 31 * DAY_MS }, created + 10 * DAY_MS)).toBe(true);
  });
});

describe("N7: SyncEngine.init() never re-opens a scope", () => {
  it("init does not call storage.openScope (only the platform opens a session at sign-in)", async () => {
    const storage = new MemoryStorage() as MemoryStorage & { openScope?: (s: Scope) => void };
    let opened = 0;
    storage.openScope = () => {
      opened += 1;
    };
    const { engine } = setup(storage, gatedTransport().transport);
    await engine.init();
    expect(opened).toBe(0);
  });
});
