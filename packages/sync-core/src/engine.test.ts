// Uses vitest globals. SyncEngine against the fake server: idempotency, conflicts, network breaks,
// limits, single flight, instance switching (C37), session guard, connectivity as a hint (C41).
import { SyncEngine, type SyncHooks } from "./engine";
import { applySessionEnd, enforceRetention, pendingCount, wipeOtherUsers } from "./lifecycle";
import { MemoryStorage } from "./memoryStorage";
import { DAY_MS, sessionEndAction } from "./policy";
import { SyncRegistry } from "./registry";
import { FakeServer, ManualClock, flush, seededRandom } from "./test/fakes";
import type { ConnectivityPort, Scope } from "./types";

const A1: Scope = { userId: "user-a", instanceId: "inst-1" };
const A2: Scope = { userId: "user-a", instanceId: "inst-2" };
const B1: Scope = { userId: "user-b", instanceId: "inst-1" };

function connectivity() {
  const listeners = new Set<(online: boolean) => void>();
  const port: ConnectivityPort = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { port, emit: (online: boolean) => listeners.forEach((l) => l(online)) };
}

function setup({ scope = A1, hooks = {} as SyncHooks, storage = new MemoryStorage(), server = new FakeServer(), clock = new ManualClock() } = {}) {
  const session = { userId: scope.userId as string | null, currentUserId() { return this.userId; } };
  const net = connectivity();
  const engine = new SyncEngine({ scope, storage, transport: server, session, clock, random: seededRandom(), hooks, connectivity: net.port, jitterRandom: () => 0.5 });
  return { engine, storage, server, clock, session, net };
}

const check = (entityId: string, state = "checked", expected = "unchecked") => ({
  type: "run_item.set_state" as const,
  entityId,
  payload: { state },
  expected: { state: expected },
});

describe("SyncEngine: happy path", () => {
  it("US-11: start offline + 3 ticks arrive in seq order, queue empties, cursor and lastSyncAt are stored", async () => {
    const { engine, server, storage, clock } = setup();
    await engine.init();
    await engine.enqueue({ type: "run.start", entityId: "run-1", payload: { title: "Pakowanie" } });
    for (const id of ["ri-1", "ri-2", "ri-3"]) {
      await engine.enqueue({ type: "run_item.create", entityId: id, payload: { state: "unchecked" }, rootId: "run-1" });
    }
    await engine.sync();
    for (const id of ["ri-1", "ri-2", "ri-3"]) await engine.enqueue(check(id));
    expect(await engine.sync()).toBe("synced");
    expect(server.pushes.flatMap((p) => p.request.ops.map((o) => o.seq))).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(["ri-1", "ri-2", "ri-3"].map((id) => server.records.get(id)?.fields.state)).toEqual(["checked", "checked", "checked"]);
    expect(engine.queue.size).toBe(0);
    expect(await storage.getMeta(A1, "cursor")).toBe(String(server.log.length));
    expect(engine.status).toMatchObject({ state: "idle", pending: 0, lastSyncAt: clock.now() });
    expect((await storage.listRecords(A1)).map((r) => r.id).sort()).toEqual(["ri-1", "ri-2", "ri-3", "run-1"]);
  });

  it("every request carries the scope of its queue and only C0 operation fields", async () => {
    const { engine, server } = setup();
    await engine.init();
    await engine.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "x" }, rootId: "t-1" });
    await engine.sync();
    const [push] = server.pushes;
    expect(push.scope).toEqual(A1);
    expect(push.request.ops[0]).not.toHaveProperty("userId");
    expect(push.request.ops[0]).not.toHaveProperty("rootId");
    expect(push.request.ops[0]).toMatchObject({ instanceId: "inst-1" });
  });
});

describe("SyncEngine: idempotency and conflicts", () => {
  it("US-10: response lost after the server applied the batch -> resend with the same opIds, nothing applied twice", async () => {
    const { engine, server, clock } = setup();
    await engine.init();
    server.serverEdit("inst-1", "ri-1", { state: "unchecked" });
    await engine.enqueue(check("ri-1"));
    server.loseResponseOnce = true;
    expect(await engine.sync()).toBe("retry_scheduled");
    expect(engine.queue.size).toBe(1);
    expect(engine.queue.all()[0].attempts).toBe(1);
    await clock.advance(2000);
    expect(server.pushes).toHaveLength(2);
    expect(server.pushes[1].request.ops[0].opId).toBe(server.pushes[0].request.ops[0].opId);
    expect(server.pushes[1].request.ops[0]).toEqual(server.pushes[0].request.ops[0]); // byte-identical body
    expect(server.changesFor("ri-1")).toHaveLength(2); // the seed + ONE applied change
    expect(engine.queue.size).toBe(0);
    expect(engine.status.state).toBe("idle");
  });

  it("E1: two people tick the same item -> noop; different decisions -> conflict, server state wins locally", async () => {
    const results: string[] = [];
    const { engine, server, storage } = setup({ hooks: { onResults: (_s, items) => { results.push(...items.map((i) => `${i.op.entityId}:${i.result.status}`)); } } });
    await engine.init();
    server.serverEdit("inst-1", "ri-1", { state: "checked" }); // Ania already checked
    server.serverEdit("inst-1", "ri-2", { state: "skipped" }); // Jan skipped
    await engine.enqueue(check("ri-1"));
    await engine.enqueue(check("ri-2"));
    await engine.sync();
    expect(results).toEqual(["ri-1:noop", "ri-2:conflict"]);
    expect(engine.queue.size).toBe(0); // poison-free: conflicts leave the queue
    const local = await storage.listRecords(A1);
    expect(local.find((r) => r.id === "ri-2")?.data).toEqual({ state: "skipped" });
  });

  it("a result for an op that was not in the batch is ignored; an op without result stays for an idempotent retry", async () => {
    const { engine, server } = setup();
    await engine.init();
    await engine.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "x" } });
    const original = server.push.bind(server);
    server.push = async (scope, request) => {
      const res = await original(scope, request);
      if (res.ok) res.data.results = [{ opId: "foreign", status: "applied" }];
      return res;
    };
    await engine.sync();
    expect(engine.queue.size).toBe(1);
    expect(engine.queue.all()[0].attempts).toBe(1);
  });
});

describe("SyncEngine: network breaks and server limits", () => {
  it("transient errors back off 2 s, 4 s, ... and change nothing locally (C41)", async () => {
    const { engine, server, clock, storage } = setup();
    await engine.init();
    await engine.enqueue(check("ri-1"));
    server.failures.push({ ok: false, kind: "transient" }, { ok: false, kind: "transient" });
    expect(await engine.sync()).toBe("retry_scheduled");
    expect(engine.status).toMatchObject({ state: "retrying", nextRetryAt: clock.now() + 2000 });
    await clock.advance(1999);
    expect(server.pushes).toHaveLength(1);
    await clock.advance(1);
    expect(server.pushes).toHaveLength(2);
    expect(engine.status.nextRetryAt).toBe(clock.now() + 4000);
    expect((await storage.loadOperations(A1))).toHaveLength(1);
    server.serverEdit("inst-1", "ri-1", { state: "unchecked" });
    await clock.advance(4000);
    expect(engine.status.state).toBe("idle");
    expect(engine.queue.size).toBe(0);
  });

  it("connectivity 'online' shortens a network backoff; 'offline' deletes nothing and stops nothing", async () => {
    const { engine, server, net } = setup();
    await engine.init();
    await engine.enqueue(check("ri-1"));
    server.failures.push({ ok: false, kind: "transient" });
    await engine.sync();
    net.emit(false);
    expect(engine.queue.size).toBe(1);
    expect(engine.status).toMatchObject({ state: "retrying", online: false });
    net.emit(true);
    await flush();
    expect(server.pushes).toHaveLength(2);
  });

  it("SR-C16: 429 with Retry-After 30 -> no request for 30 s, not even on an 'online' hint", async () => {
    const { engine, server, clock, net } = setup();
    await engine.init();
    await engine.enqueue(check("ri-1"));
    server.failures.push({ ok: false, kind: "rate_limited", retryAfter: 30 });
    await engine.sync();
    net.emit(true);
    await clock.advance(29_999);
    expect(server.pushes).toHaveLength(1);
    await clock.advance(1);
    expect(server.pushes).toHaveLength(2);
  });

  it("450 ops go out as 200 + 200 + 50", async () => {
    const { engine, server } = setup();
    await engine.init();
    for (let i = 0; i < 450; i += 1) await engine.enqueue({ type: "item.create", entityId: `i-${i}`, payload: { text: `p${i}` } });
    await engine.sync();
    expect(server.pushes.map((p) => p.request.ops.length)).toEqual([200, 200, 50]);
    expect(engine.queue.size).toBe(0);
  });

  it("413/422 of the batch -> split until it fits (same opIds, no loss)", async () => {
    const { engine, server } = setup();
    server.maxBodyOps = 30;
    await engine.init();
    for (let i = 0; i < 100; i += 1) await engine.enqueue({ type: "item.create", entityId: `i-${i}`, payload: { text: "x" } });
    await engine.sync();
    expect(server.pushes.map((p) => p.request.ops.length).slice(0, 4)).toEqual([100, 50, 25, 25]);
    expect(engine.queue.size).toBe(0);
    expect(server.records.size).toBe(100);
  });

  it("single flight: concurrent sync() calls share one request", async () => {
    const { engine, server } = setup();
    await engine.init();
    await engine.enqueue(check("ri-1"));
    server.serverEdit("inst-1", "ri-1", { state: "unchecked" });
    await Promise.all([engine.sync(), engine.sync(), engine.sync()]);
    expect(server.pushes).toHaveLength(1);
  });

  it("resetRequired: push first, then a full resync from an empty cursor replaces the local copy", async () => {
    const resets: Scope[] = [];
    const { engine, server, storage } = setup({ hooks: { onReset: (s) => { resets.push(s); } } });
    await engine.init();
    await storage.putRecords(A1, [{ id: "stale", entityType: "item", data: {} }]);
    await storage.setMeta(A1, "cursor", "999");
    server.pullResetRequiredFor = "999";
    server.serverEdit("inst-1", "ri-1", { state: "checked" });
    await engine.sync();
    expect(resets).toHaveLength(1);
    expect(server.pulls.map((p) => p.cursor)).toEqual(["999", null]);
    expect((await storage.listRecords(A1)).map((r) => r.id)).toEqual(["ri-1"]);
  });
});

describe("SyncEngine: access, session and versions", () => {
  it("E4: access_revoked drops the template's local data and its queued ops, reports what was lost", async () => {
    const lost: string[] = [];
    const { engine, server, storage } = setup({ hooks: { onAccessRevoked: (_s, change, dropped) => { lost.push(`${change.entityId}:${dropped.length}`); } } });
    await engine.init();
    await storage.putRecords(A1, [
      { id: "t-1", entityType: "template", data: {} },
      { id: "i-1", entityType: "item", data: {}, rootId: "t-1" },
      { id: "t-2", entityType: "template", data: {} },
    ]);
    await engine.enqueue({ type: "item.update", entityId: "i-1", payload: { text: "a" }, expected: { text: "b" }, rootId: "t-1" });
    // The owner stopped sharing while we were offline: the batch gets no result for our op, the change
    // feed of the same response says access_revoked.
    server.push = async () => ({ ok: true, data: { results: [], changes: [{ kind: "access_revoked", entityType: "template", entityId: "t-1" }], cursor: "1", hasMore: false } });
    await engine.sync();
    expect(lost).toEqual(["t-1:1"]);
    expect(engine.queue.size).toBe(0);
    expect((await storage.listRecords(A1)).map((r) => r.id)).toEqual(["t-2"]);
  });

  it("C37: a session of another user aborts BEFORE any request carrying user A's ops", async () => {
    const { engine, server, session } = setup();
    await engine.init();
    await engine.enqueue(check("ri-1"));
    session.userId = "user-b";
    expect(await engine.sync()).toBe("aborted");
    expect(server.pushes).toHaveLength(0);
    expect(engine.queue.size).toBe(1);
  });

  it("C37: user switch in the middle of a multi-batch sync: no further batch leaves", async () => {
    const { engine, server, session } = setup();
    await engine.init();
    for (let i = 0; i < 250; i += 1) await engine.enqueue({ type: "item.create", entityId: `i-${i}`, payload: {} });
    const original = server.push.bind(server);
    server.push = async (scope, request) => {
      const res = await original(scope, request);
      session.userId = "user-b"; // sign-in of B in another tab while the first batch was in flight
      return res;
    };
    expect(await engine.sync()).toBe("aborted");
    expect(server.pushes).toHaveLength(1);
    // S01: nothing is written after the switch, not even the results of the batch in flight; when A signs in
    // again those 200 ops are re-sent and the server answers them idempotently by opId.
    expect(engine.queue.size).toBe(250);
  });

  it("401 after a failed refresh stops the engine and hands the code to the app; the engine deletes nothing", async () => {
    const codes: (string | null)[] = [];
    const { engine, server, storage } = setup({ hooks: { onUnauthorized: (_s, code) => { codes.push(code); } } });
    await engine.init();
    await engine.enqueue(check("ri-1"));
    server.failures.push({ ok: false, kind: "unauthorized", code: "refresh_expired" });
    expect(await engine.sync()).toBe("stopped");
    expect(codes).toEqual(["refresh_expired"]);
    expect(await storage.loadOperations(A1)).toHaveLength(1);
    expect(await engine.sync()).toBe("stopped"); // no request until resume() after sign-in
    expect(server.pushes).toHaveLength(1);
  });

  it("C32: client_outdated pauses sync, keeps the queue; resume() after the update sends it", async () => {
    const outdated: (string | null)[] = [];
    const { engine, server } = setup({ hooks: { onClientOutdated: (_s, v) => { outdated.push(v); } } });
    await engine.init();
    await engine.enqueue(check("ri-1"));
    server.failures.push({ ok: false, kind: "client_outdated", minVersion: "2.0.0" });
    expect(await engine.sync()).toBe("paused");
    expect(outdated).toEqual(["2.0.0"]);
    engine.requestSync(0);
    await flush();
    expect(server.pushes).toHaveLength(1);
    expect(engine.queue.size).toBe(1);
    engine.resume();
    server.serverEdit("inst-1", "ri-1", { state: "unchecked" });
    expect(await engine.sync()).toBe("synced");
  });

  it("403 instance -> hook (the app wipes this scope), engine stopped", async () => {
    let forbidden: Scope | null = null;
    const { engine, server } = setup({ hooks: { onInstanceForbidden: (s) => { forbidden = s; } } });
    await engine.init();
    server.failures.push({ ok: false, kind: "instance_forbidden" });
    expect(await engine.sync()).toBe("stopped");
    expect(forbidden).toEqual(A1);
  });
});

describe("SyncRegistry: one queue per (user, instance), C37 / C0 4.4", () => {
  it("E11: switching the instance keeps the old queue and syncs it in ITS instance only", async () => {
    const storage = new MemoryStorage();
    const server = new FakeServer();
    const session = { currentUserId: () => "user-a" };
    const registry = new SyncRegistry({ storage, transport: server, session, clock: new ManualClock(), random: seededRandom(), jitterRandom: () => 0.5 });
    const e1 = await registry.engineFor(A1);
    await e1.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "inst 1" } });
    const e2 = await registry.engineFor(A2); // user switched to instance 2
    await e2.enqueue({ type: "item.create", entityId: "i-2", payload: { text: "inst 2" } });
    expect(await pendingCount(storage, "user-a")).toBe(2);

    await registry.syncAll(A2);
    const sent = server.pushes.map((p) => `${p.scope.instanceId}:${p.request.ops.map((o) => `${o.instanceId}/${o.entityId}`).join(",")}`);
    expect(sent.sort()).toEqual(["inst-1:inst-1/i-1", "inst-2:inst-2/i-2"]);
  });

  it("never syncs queues of another user present on the device", async () => {
    const storage = new MemoryStorage();
    const server = new FakeServer();
    const registry = new SyncRegistry({ storage, transport: server, session: { currentUserId: () => "user-a" }, clock: new ManualClock(), random: seededRandom() });
    const foreign = new SyncEngine({ scope: B1, storage, transport: server, session: { currentUserId: () => "user-b" }, random: seededRandom() });
    await foreign.init();
    await foreign.enqueue({ type: "item.create", entityId: "b-1", payload: {} });
    await registry.syncAll(A1);
    expect(server.pushes.flatMap((p) => p.request.ops)).toHaveLength(0);
    expect(server.pulls.every((p) => p.scope.userId === "user-a")).toBe(true);
  });
});

describe("logout policy end to end (SR-C36, C38)", () => {
  async function seeded() {
    const storage = new MemoryStorage();
    const { engine } = setup({ storage });
    await engine.init();
    await storage.putRecords(A1, [{ id: "t-1", entityType: "template", data: { title: "Pakowanie" } }]);
    await engine.enqueue(check("ri-1"));
    const other = setup({ scope: A2, storage });
    await other.engine.init();
    await other.engine.enqueue(check("ri-9"));
    return storage;
  }

  it("refresh_expired on a trusted device: copies go, encrypted queues of both instances stay", async () => {
    const storage = await seeded();
    await applySessionEnd(storage, "user-a", sessionEndAction("refresh_expired", { persistentAllowed: true, clientType: "web" }), Date.now());
    expect(await storage.listRecords(A1)).toHaveLength(0);
    expect(await pendingCount(storage, "user-a")).toBe(2);
  });

  it.each(["refresh_revoked", "refresh_reused", "account_inactive", "client_type_mismatch", "unknown_code"])("%s wipes everything at once, only the count remains", async (code) => {
    const storage = await seeded();
    const report = await applySessionEnd(storage, "user-a", sessionEndAction(code, { persistentAllowed: true, clientType: "web" }), Date.now());
    expect(report.lostChanges).toBe(2);
    expect(await storage.listScopes()).toHaveLength(0);
  });

  it("a kept queue is deleted 30 days after its oldest op; a copy without sync expires on day 31", async () => {
    const storage = await seeded();
    const start = (await storage.loadOperations(A1))[0].enqueuedAt;
    await applySessionEnd(storage, "user-a", "keep_queue", start);
    expect((await enforceRetention(storage, start + 30 * DAY_MS)).wiped).toHaveLength(0);
    const report = await enforceRetention(storage, start + 30 * DAY_MS + 1);
    expect(report.lostChanges).toBe(2);
    expect(await storage.listScopes()).toHaveLength(0);
  });

  it("another user signing in: data of the previous user is gone before anything renders", async () => {
    const storage = await seeded();
    await wipeOtherUsers(storage, "user-b");
    expect(await pendingCount(storage, "user-a")).toBe(0);
    expect(await storage.listScopes()).toHaveLength(0);
  });
});
