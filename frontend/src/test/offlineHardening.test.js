// F7a-fix (security review 2026-12-24): S01 (data resurrected by a sync running during logout),
// S02 (refresh_missing, wipe-in-progress marker, refreshExpiresAt), S03 (cleanup without the localStorage marker).
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage, ScopeClosedError, SyncEngine, SyncRegistry } from "@mydashboard/sync-core";
import { DATA_DB, EncryptedIdbStorage, KEYS_DB } from "../offline/encryptedStorage";
import {
  DURABLE_MARKER_KEY,
  REFRESH_EXPIRES_KEY,
  SESSION_TTL_KEY,
  WIPE_PENDING_KEY,
  createOfflineData,
} from "../offline/offlineData";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { trustDevice } from "./utils/offlineTrust";

const SENTINEL = "SENTINEL-f7a-fix";
const A1 = { userId: "user-a", instanceId: "inst-1" };
const A2 = { userId: "user-a", instanceId: "inst-2" };
const DAY = 24 * 60 * 60 * 1000;

let idb;
// Key rows of scopes (consent rows of S05 live in the same store and are checked in offlineCrossTab.test.js).
const keyRows = () => idb.rows(KEYS_DB, "keys").filter((row) => row.kind !== "trust");
beforeEach(() => {
  idb = createFakeIndexedDB();
  localStorage.clear();
});

const make = (deps = {}) => createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage, ...deps });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function until(predicate, tries = 200) {
  for (let i = 0; i < tries && !predicate(); i += 1) await tick();
  expect(predicate()).toBe(true);
}

/** Transport whose pull waits for the test; the page carries the sentinel. */
function gatedPull() {
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let pulls = 0;
  return {
    get pulls() {
      return pulls;
    },
    release,
    transport: {
      push: async () => ({ ok: true, data: { results: [], changes: [], hasMore: false } }),
      pull: async () => {
        pulls += 1;
        await gate;
        return { ok: true, data: { changes: [{ kind: "upsert", entityId: "t1", entityType: "template", version: 1, data: { title: SENTINEL } }], hasMore: false, cursor: "c1" } };
      },
    },
  };
}

async function fill(storage, scope) {
  await storage.putRecords(scope, [{ id: `t-${scope.instanceId}`, entityType: "template", data: { title: SENTINEL } }]);
  await storage.putOperations(scope, [
    { opId: `op-${scope.instanceId}`, deviceId: "d", seq: 1, instanceId: scope.instanceId, userId: scope.userId, type: "item.update", entityId: "i", payload: { text: SENTINEL }, expected: {}, clientAt: "2026-12-24T10:00:00.000Z", attempts: 0, enqueuedAt: Date.now() },
  ]);
}

describe("S01: a sync running during sign-out cannot bring the data back", () => {
  it("PoC of the review: pull in flight, logout, response; nothing of A stays, also after B signs in", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    const net = gatedPull();
    // The session still says "user-a" when the response arrives (AuthContext clears it after the wipe started):
    // the store itself must refuse the write.
    const signedIn = "user-a";
    const engine = new SyncEngine({ scope: A1, storage, transport: net.transport, session: { currentUserId: () => signedIn } });
    await engine.init();
    const run = engine.sync();
    await until(() => net.pulls === 1);
    await offline.onLogout();
    expect(idb.databaseNames()).toEqual([]);
    net.release();
    await run;
    expect(idb.databaseNames()).toEqual([]);
    expect(idb.rawText()).not.toContain(SENTINEL);
    await offline.onSignedIn("user-b");
    expect(idb.databaseNames()).toEqual([]);
    engine.dispose();
  });

  it("logout stops the attached engines BEFORE the wipe (and waits for their cycle)", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    const net = gatedPull();
    const registry = new SyncRegistry({ storage: offline.storageFor("user-a"), transport: net.transport, session: { currentUserId: () => "user-a" } });
    const events = [];
    const detach = offline.attachSync({
      stopAll: async () => {
        events.push("stopAll");
        await registry.dropAll();
      },
      stopScope: (scope) => registry.drop(scope),
    });
    const engine = await registry.engineFor(A1);
    const run = engine.sync();
    await until(() => net.pulls === 1);
    const loggingOut = offline.onLogout().then(() => events.push("wiped"));
    await tick();
    net.release();
    await loggingOut;
    await run;
    expect(events).toEqual(["stopAll", "wiped"]);
    expect(engine.status.state).toBe("stopped");
    expect(idb.databaseNames()).toEqual([]);
    detach();
  });

  it("after a wipe the store refuses to create a key or write until a new session opens the scope", async () => {
    const store = new EncryptedIdbStorage({ indexedDB: idb, crypto: window.crypto });
    await fill(store, A1);
    await store.wipeAll();
    await expect(store.putRecords(A1, [{ id: "x", entityType: "template", data: { title: SENTINEL } }])).rejects.toBeInstanceOf(ScopeClosedError);
    await expect(store.key(A1, true)).rejects.toBeInstanceOf(ScopeClosedError);
    expect(await store.listRecords(A1)).toEqual([]);
    expect(await store.listScopes()).toEqual([]);
    expect(idb.databaseNames()).toEqual([]); // reads after the wipe do not recreate the databases
    store.openSession("user-a");
    await store.putRecords(A1, [{ id: "y", entityType: "template", data: { title: "new session" } }]);
    expect((await store.listRecords(A1)).map((r) => r.id)).toEqual(["y"]);
  });

  it("a write that started before wipeScope (key already fetched) is dropped, not committed after it", async () => {
    const store = new EncryptedIdbStorage({ indexedDB: idb, crypto: window.crypto });
    await fill(store, A1);
    const writing = store.putRecords(A1, [{ id: "late", entityType: "template", data: { title: SENTINEL } }]);
    const wiping = store.wipeScope(A1);
    await expect(writing).rejects.toBeInstanceOf(ScopeClosedError);
    await wiping;
    expect(idb.rows(DATA_DB, "records")).toHaveLength(0);
    expect(keyRows()).toHaveLength(0);
  });

  it("onSessionEnded(refresh_revoked) with two instances: engines stop first, nothing comes back", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    const nets = [gatedPull(), gatedPull()];
    const engines = [A1, A2].map((scope, i) => new SyncEngine({ scope, storage, transport: nets[i].transport, session: { currentUserId: () => "user-a" } }));
    for (const engine of engines) await engine.init();
    await fill(storage, A1);
    await fill(storage, A2);
    const detach = offline.attachSync({ stopAll: async () => Promise.all(engines.map((e) => e.stop())), stopScope: async () => {} });
    const runs = engines.map((e) => e.sync());
    await until(() => nets.every((n) => n.pulls === 1));
    const ending = offline.onSessionEnded("user-a", "refresh_revoked");
    await tick();
    nets.forEach((n) => n.release());
    const report = await ending;
    await Promise.all(runs);
    expect(report.action).toBe("wipe_all");
    expect(keyRows()).toHaveLength(0);
    expect(idb.rows(DATA_DB, "records")).toHaveLength(0);
    expect(idb.rawText()).not.toContain(SENTINEL);
    detach();
  });

  it("403 instance: the engine of that scope is dropped BEFORE the scope is wiped", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    await fill(storage, A1);
    const events = [];
    const detach = offline.attachSync({
      stopAll: async () => {},
      stopScope: async (scope) => {
        events.push(`stop:${scope.instanceId}:${keyRows().length}`);
      },
    });
    await offline.onInstanceForbidden("user-a", "inst-1");
    expect(events).toEqual(["stop:inst-1:1"]); // the key still existed when the engine was stopped
    expect(keyRows()).toHaveLength(0);
    detach();
  });
});

describe("S03: cleanup does not depend on the localStorage marker", () => {
  it("databases without the marker: logout deletes them", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    localStorage.removeItem(DURABLE_MARKER_KEY); // cleared by DevTools, an extension or XSS
    await make().onLogout();
    expect(idb.databaseNames()).toEqual([]);
  });

  it("databases without the marker: another user signing in removes the data of A", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    localStorage.removeItem(DURABLE_MARKER_KEY);
    await make().onSignedIn("user-b");
    expect(idb.rawText()).not.toContain(SENTINEL);
    expect(keyRows()).toHaveLength(0);
  });

  it("without indexedDB.databases() logout deletes the known database names, without creating any", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    localStorage.removeItem(DURABLE_MARKER_KEY);
    const legacy = { open: idb.open.bind(idb), deleteDatabase: idb.deleteDatabase.bind(idb) }; // no databases()
    await make({ indexedDB: legacy }).onLogout();
    expect(idb.databaseNames()).toEqual([]);
  });

  it("no opt-in and no databases: sign-in and logout still create nothing", async () => {
    const offline = make();
    await offline.onSignedIn("user-a");
    await offline.onLogout();
    expect(idb.databaseNames()).toEqual([]);
  });
});

describe("S02: refresh_missing, refreshExpiresAt and the wipe-in-progress marker", () => {
  it("refresh_missing BEFORE the known cookie expiry wipes everything", async () => {
    const now = Date.UTC(2026, 11, 24, 12);
    const offline = make({ now: () => now });
    await trustDevice(offline, "user-a");
    offline.noteSession({ refreshExpiresAt: new Date(now + 10 * DAY).toISOString() });
    await fill(offline.storageFor("user-a"), A1);
    const report = await offline.onSessionEnded("user-a", "refresh_missing");
    expect(report.action).toBe("wipe_all");
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
  });

  it("refresh_missing AT the known expiry keeps the encrypted queue (natural cookie expiry)", async () => {
    let now = Date.UTC(2026, 11, 24, 12);
    const offline = make({ now: () => now });
    await trustDevice(offline, "user-a");
    offline.noteSession({ refreshExpiresAt: new Date(now + 10 * DAY).toISOString() });
    await fill(offline.storageFor("user-a"), A1);
    now += 10 * DAY;
    const report = await offline.onSessionEnded("user-a", "refresh_missing");
    expect(report.action).toBe("keep_queue");
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(1);
    expect(idb.rows(DATA_DB, "records")).toHaveLength(0);
  });

  it("refresh_missing with an unknown expiry (field missing in the response) wipes", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    offline.noteSession({});
    await fill(offline.storageFor("user-a"), A1);
    expect((await offline.onSessionEnded("user-a", "refresh_missing")).action).toBe("wipe_all");
  });

  it("noteSession stores the expiry and min(30 days, TTL) (C38); garbage clears both", () => {
    const now = Date.UTC(2026, 11, 24, 12);
    const offline = make({ now: () => now });
    offline.noteSession({ refreshExpiresAt: new Date(now + 7 * DAY).toISOString() });
    expect(Number(localStorage.getItem(REFRESH_EXPIRES_KEY))).toBe(now + 7 * DAY);
    expect(Number(localStorage.getItem(SESSION_TTL_KEY))).toBe(7 * DAY);
    offline.noteSession({ refreshExpiresAt: new Date(now + 90 * DAY).toISOString() });
    expect(Number(localStorage.getItem(SESSION_TTL_KEY))).toBe(30 * DAY);
    offline.noteSession({ refreshExpiresAt: "not a date" });
    expect(localStorage.getItem(REFRESH_EXPIRES_KEY)).toBeNull();
    expect(localStorage.getItem(SESSION_TTL_KEY)).toBeNull();
  });

  it("the TTL from the session shortens the local validity (C38)", async () => {
    let now = Date.UTC(2026, 11, 24, 12);
    const offline = make({ now: () => now });
    await trustDevice(offline, "user-a");
    offline.noteSession({ refreshExpiresAt: new Date(now + 2 * DAY).toISOString() });
    const storage = offline.storageFor("user-a");
    const engine = new SyncEngine({ scope: A1, storage, transport: gatedPull().transport, session: { currentUserId: () => "user-a" }, clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {} } });
    await engine.init();
    await storage.putRecords(A1, [{ id: "t", entityType: "template", data: { title: SENTINEL } }]);
    engine.dispose();
    now += 3 * DAY;
    const report = await offline.onSignedIn("user-a");
    expect(report.blocked ?? []).toEqual([A1]);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("the wipe-in-progress marker is written synchronously, before any await", () => {
    const offline = make();
    localStorage.setItem(DURABLE_MARKER_KEY, "1");
    const pending = offline.onLogout();
    expect(localStorage.getItem(WIPE_PENDING_KEY)).not.toBeNull();
    return pending.then(() => expect(localStorage.getItem(WIPE_PENDING_KEY)).toBeNull());
  });

  it("an interrupted wipe (tab closed) is finished at the next start, before the store is used", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    // The tab died right after the security 401: only the marker was written.
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify([{ kind: "user", userId: "user-a", action: "wipe_all" }]));
    const restarted = make();
    expect(restarted.storageFor("user-a")).toBeInstanceOf(MemoryStorage); // nothing durable while a wipe is pending
    await restarted.completePendingWipe();
    expect(localStorage.getItem(WIPE_PENDING_KEY)).toBeNull();
    expect(keyRows()).toHaveLength(0);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("restart after an interrupted security wipe, then refresh_missing: still a wipe, not keep_queue", async () => {
    const now = Date.UTC(2026, 11, 24, 12);
    const offline = make({ now: () => now });
    await trustDevice(offline, "user-a");
    offline.noteSession({ refreshExpiresAt: new Date(now).toISOString() });
    await fill(offline.storageFor("user-a"), A1);
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify([{ kind: "user", userId: "user-a", action: "wipe_all" }]));
    const restarted = make({ now: () => now });
    const report = await restarted.onSessionEnded("user-a", "refresh_missing");
    expect(report.action).toBe("wipe_all");
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
  });

  it("a corrupted marker is treated as 'wipe everything'", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    localStorage.setItem(WIPE_PENDING_KEY, "{broken");
    await make().completePendingWipe();
    expect(idb.databaseNames()).toEqual([]);
    expect(localStorage.getItem(WIPE_PENDING_KEY)).toBeNull();
  });
});
