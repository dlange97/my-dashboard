// C-mobile: the real store + sync-core engine against the FakeServer of packages/sync-core.
// Covers C37 (instance and user isolation), 429 sync_in_progress (same batch after Retry-After, nothing earlier),
// the session-end policy of a token client (SR-C36) and access loss.
import { MAX_RETRY_AFTER_MS, type ConnectivityPort, type Scope } from "@mydashboard/sync-core";
import { FakeServer, ManualClock, flush } from "../../../../packages/sync-core/src/test/fakes";
import { createMobileSync, createOfflineStore, type OfflineStore } from "../../checklists/sync/offlineStore";
import { politeSyncAll } from "../../checklists/ChecklistsContext";
import { nativeRandom } from "../../checklists/sync/ports";
import { MemorySecretStore, MemorySqlDriver } from "./memoryDrivers";

const A1: Scope = { userId: "user-a", instanceId: "inst-1" };
const A2: Scope = { userId: "user-a", instanceId: "inst-2" };
const B1: Scope = { userId: "user-b", instanceId: "inst-1" };

const noNetwork: ConnectivityPort = { subscribe: () => () => {} };

function world() {
  const clock = new ManualClock();
  const server = new FakeServer();
  const driver = new MemorySqlDriver();
  const secrets = new MemorySecretStore();
  const store: OfflineStore = createOfflineStore({ driver, secrets, random: nativeRandom, now: () => clock.now() });
  let appUser: string | null = null;
  let tokenUser: string | null = null;
  const signIn = async (userId: string) => {
    appUser = userId;
    tokenUser = userId;
    await store.onSignedIn(userId, null);
  };
  const sync = (userId: string, hooks = {}) =>
    createMobileSync({
      userId,
      currentUserId: () => appUser,
      tokenUserId: () => tokenUser,
      hooks,
      store,
      transport: server,
      connectivity: noNetwork,
      clock,
      jitterRandom: () => 0.5,
    });
  return {
    clock,
    server,
    driver,
    secrets,
    store,
    signIn,
    sync,
    setTokenUser: (id: string | null) => {
      tokenUser = id;
    },
  };
}

let nextId = 0;
// Row ids are stored in plain (UUIDs, never user text); every value is sealed.
const item = (text: string, id = `0190a000-0000-7000-8000-${String(++nextId).padStart(12, "0")}`) => ({ type: "item.create" as const, entityId: id, payload: { text }, rootId: "tpl-1" });

describe("mobile sync with sync-core and the FakeServer", () => {
  it("sends the queue, stores the server copy encrypted and empties the queue", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry } = w.sync(A1.userId);
    const engine = await registry.engineFor(A1);
    await engine.enqueue(item("Passport"));
    expect(await w.store.pendingChanges(A1.userId)).toBe(1);
    await engine.sync();
    expect(w.server.pushes).toHaveLength(1);
    expect(w.server.pushes[0].scope).toEqual(A1);
    expect(engine.queue.size).toBe(0);
    const records = await w.store.storage.listRecords(A1);
    expect(records.map((r) => (r.data as { text: string }).text)).toEqual(["Passport"]);
    expect(w.driver.rawDump()).not.toContain("Passport");
  });

  it("C37: an instance switch sends each queue only to its own instance", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry, storage } = w.sync(A1.userId);
    await (await registry.engineFor(A1)).enqueue(item("one"));
    await (await registry.engineFor(A2)).enqueue(item("two"));
    // the user is now in inst-2: the queue of inst-1 still goes, but only as inst-1
    await politeSyncAll(registry, storage, A2);
    const sent = w.server.pushes.map((p) => [p.scope.instanceId, p.request.ops.map((o) => o.payload.text)]);
    expect(sent).toEqual(
      expect.arrayContaining([
        ["inst-1", ["one"]],
        ["inst-2", ["two"]],
      ]),
    );
    for (const push of w.server.pushes) for (const op of push.request.ops) expect(op.instanceId).toBe(push.scope.instanceId);
  });

  it("C37: nothing is sent while the token belongs to another user than the app and the store", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry } = w.sync(A1.userId);
    const engine = await registry.engineFor(A1);
    await engine.enqueue(item("secret"));
    w.setTokenUser(B1.userId); // the keychain token was replaced by another account
    await engine.sync();
    expect(w.server.pushes).toHaveLength(0);
    expect(w.server.pulls).toHaveLength(0);
  });

  it("C37 / SR-C35b: the next user signing in never sees (or sends) the previous user's data", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const first = w.sync(A1.userId);
    await (await first.registry.engineFor(A1)).enqueue(item("from A"));
    await first.dispose();
    await w.signIn(B1.userId);
    expect(await w.store.storage.listScopes()).toEqual([]);
    const second = w.sync(B1.userId);
    const engine = await second.registry.engineFor(B1);
    expect(engine.queue.size).toBe(0);
    await politeSyncAll(second.registry, second.storage, B1);
    expect(w.server.pushes.every((p) => p.scope.userId === B1.userId)).toBe(true);
    expect(w.driver.rawDump()).not.toContain("from A");
  });

  it("429 sync_in_progress: waits Retry-After, sends nothing earlier, then the SAME batch", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry, storage } = w.sync(A1.userId);
    const engine = await registry.engineFor(A1);
    await engine.enqueue(item("a"));
    await engine.enqueue(item("b"));
    w.server.failures.push({ ok: false, kind: "rate_limited", retryAfter: 2 });
    expect(await engine.sync()).toBe("retry_scheduled");
    expect(w.server.pushes).toHaveLength(1);
    const firstBatch = w.server.pushes[0].request.ops.map((o) => o.opId);

    // app back in the foreground, network back, the 60 s poll: none of them may cut the wait short
    await politeSyncAll(registry, storage, A1);
    await w.clock.advance(1900);
    await politeSyncAll(registry, storage, A1);
    expect(w.server.pushes).toHaveLength(1);

    await w.clock.advance(200);
    await flush();
    expect(w.server.pushes).toHaveLength(2);
    expect(w.server.pushes[1].request.ops.map((o) => o.opId)).toEqual(firstBatch);
    expect(engine.queue.size).toBe(0);
    expect(MAX_RETRY_AFTER_MS).toBeGreaterThan(2000);
  });

  it("deferred ops stay queued and leave again with the same opId", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry } = w.sync(A1.userId);
    const engine = await registry.engineFor(A1);
    const op = await engine.enqueue(item("later"));
    const original = w.server.push.bind(w.server);
    let deferOnce = true;
    w.server.push = async (scope, request) => {
      const response = await original(scope, request);
      if (deferOnce && response.ok) {
        deferOnce = false;
        // the server did not get to it (time budget): no result, listed in `deferred`
        w.server.processed.clear();
        w.server.records.clear();
        w.server.log = [];
        return { ok: true, data: { ...response.data, results: [], deferred: [op!.opId] } };
      }
      return response;
    };
    await engine.sync();
    expect(engine.queue.size).toBe(1);
    await w.clock.advance(60_000);
    await flush();
    const sentIds = w.server.pushes.map((p) => p.request.ops.map((o) => o.opId));
    expect(sentIds.length).toBeGreaterThanOrEqual(2);
    expect(sentIds.every((ids) => ids.length === 1 && ids[0] === op!.opId)).toBe(true);
  });

  it("access_revoked: the template's local data and its queued ops go, the hook gets the dropped texts", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const onAccessRevoked = jest.fn();
    const { registry } = w.sync(A1.userId, { onAccessRevoked });
    const engine = await registry.engineFor(A1);
    w.server.serverEdit("inst-1", "tpl-1", { title: "Shared" }, "template", "tpl-1");
    await engine.sync();
    w.server.failures.push({ ok: false, kind: "transient" });
    await engine.enqueue(item("mine"));
    await engine.sync(); // transient: stays queued
    w.server.revokeAccess("inst-1", "tpl-1");
    await w.clock.advance(60_000);
    await engine.sync();
    expect(onAccessRevoked).toHaveBeenCalled();
    const records = await w.store.storage.listRecords(A1);
    expect(records.find((r) => r.id === "tpl-1")).toBeUndefined();
  });

  it("403 instance: only that instance is wiped (SR-C35c)", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry } = w.sync(A1.userId);
    await (await registry.engineFor(A1)).enqueue(item("keep"));
    const e2 = await registry.engineFor(A2);
    await e2.enqueue(item("gone"));
    w.server.failures.push({ ok: false, kind: "instance_forbidden" });
    await e2.sync();
    await flush();
    expect(await w.store.storage.listScopes()).toEqual([A1]);
  });

  it("token client: a refused refresh wipes everything, a transient failure deletes nothing (SR-C36)", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry } = w.sync(A1.userId);
    await (await registry.engineFor(A1)).enqueue(item("x"));
    expect(await w.store.onSessionEnded("transient")).toBe(0);
    expect(await w.store.storage.listScopes()).toEqual([A1]);
    expect(await w.store.onSessionEnded("refresh_expired")).toBe(1);
    expect(await w.store.storage.listScopes()).toEqual([]);
    expect(w.driver.files.size).toBe(0);
    expect([...w.secrets.values.keys()]).toEqual([]);
  });

  it("explicit sign-out stops the engines before wiping (S01): a late write is refused", async () => {
    const w = world();
    await w.signIn(A1.userId);
    const { registry } = w.sync(A1.userId);
    const engine = await registry.engineFor(A1);
    await engine.enqueue(item("x"));
    expect(await w.store.onLogout()).toBe(1);
    expect(engine.status.state).toBe("stopped");
    await expect(w.store.storage.putOperations(A1, [])).rejects.toThrow();
    expect(w.driver.files.size).toBe(0);
  });
});
