// F7b step 2 (review 2026-12-24, F1-F3) and O-2: epoch integrity, the maintenance handle, stale opt-in, and the
// queue moving from memory into the encrypted store. Each block reproduces a PoC of the review.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStorage, ScopeClosedError, SyncRegistry } from "@mydashboard/sync-core";
import { DATA_DB, EncryptedIdbStorage, KEYS_DB } from "../offline/encryptedStorage";
import { openDatabase } from "../offline/idb";
import {
  MAX_EPOCH_CHARS,
  SESSION_USER_KEY,
  TRUSTED_DEVICE_PREFIX,
  WIPE_EPOCH_KEY,
  WIPE_PENDING_KEY,
  WIPE_SIGNAL,
  createOfflineData,
} from "../offline/offlineData";
import { dynamicStorage } from "../offline/webSync";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { markSignedIn, trustDevice } from "./utils/offlineTrust";

const SENTINEL = "SENTINEL-f7b-2";
const A1 = { userId: "user-a", instanceId: "i1" };
const A2 = { userId: "user-a", instanceId: "i2" };
const rec = (id, title) => [{ id, entityType: "template", data: { title } }];
const op = (n, scope = A1) => ({ opId: `o${n}`, deviceId: "d", seq: n, instanceId: scope.instanceId, userId: scope.userId, type: "run_item.set_state", entityId: `e${n}`, payload: { t: SENTINEL }, expected: {}, clientAt: "", attempts: 0, enqueuedAt: Date.now() });

let idb;
beforeEach(() => {
  idb = createFakeIndexedDB();
  localStorage.clear();
  markSignedIn("user-a");
});
const tab = (deps = {}) => createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage, ...deps });
const trusted = async (deps) => trustDevice(tab(deps), "user-a");
const attempt = (promise) => promise.then(() => "OK", (error) => error?.name ?? String(error));

/** What a fresh sign-in would find on disk (keys of scopes, readable records). */
async function onDisk() {
  const fresh = new EncryptedIdbStorage({ indexedDB: idb, crypto: window.crypto });
  fresh.openSession("user-a");
  const data = [];
  for (const scope of await fresh.listScopes()) data.push({ s: scope.instanceId, recs: (await fresh.listRecords(scope)).map((r) => r.data.title) });
  return { keys: idb.rows(KEYS_DB, "keys").filter((row) => row.kind !== "trust").length, data };
}

describe("F1: the wipe epoch fails closed", () => {
  it("F1A: an epoch forged to MAX_SAFE_INTEGER before sign-in opens no durable session; nothing survives A's wipe", async () => {
    localStorage.setItem(WIPE_EPOCH_KEY, JSON.stringify({ c: Number.MAX_SAFE_INTEGER, all: 0, scopes: {} }));
    const tabA = await trusted();
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    const storeB = tabB.storageFor("user-a");
    await tabA.onSessionEnded("user-a", "refresh_revoked");
    expect(await attempt(storeB.putRecords(A2, rec("x", SENTINEL)))).toBe("ScopeClosedError");
    expect(await onDisk()).toEqual({ keys: 0, data: [] });
  });

  it("F1R: the epoch key removed after the wipe keeps tab B closed (c < at)", async () => {
    const tabA = await trusted();
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    const storeB = tabB.storageFor("user-a");
    await tabA.onSessionEnded("user-a", "refresh_revoked");
    localStorage.removeItem(WIPE_EPOCH_KEY);
    expect(await attempt(storeB.putRecords(A2, rec("x", SENTINEL)))).toBe("ScopeClosedError");
    expect(await onDisk()).toEqual({ keys: 0, data: [] });
  });

  it("removing the key while B is open closes B, and a later sign-in elsewhere does not re-open it", async () => {
    const tabA = await trusted();
    const storeA = tabA.storageFor("user-a");
    await storeA.putRecords(A1, rec("a", "before"));
    localStorage.removeItem(WIPE_EPOCH_KEY);
    expect(await attempt(storeA.putRecords(A1, rec("b", SENTINEL)))).toBe("ScopeClosedError");
    await tab().onSignedIn("user-a"); // writes a fresh epoch
    expect(await attempt(storeA.putRecords(A1, rec("c", SENTINEL)))).toBe("ScopeClosedError");
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("F1Q: localStorage refuses the writes: fallback signal to other tabs, local escalation to deleting everything", async () => {
    await trusted();
    let full = false;
    const ls = {
      getItem: (k) => localStorage.getItem(k),
      setItem: (k, v) => {
        if (full) throw new DOMException("quota", "QuotaExceededError");
        localStorage.setItem(k, v);
      },
      removeItem: (k) => localStorage.removeItem(k),
      key: (i) => localStorage.key(i),
      get length() {
        return localStorage.length;
      },
    };
    const hub = new Set();
    const channel = () => {
      const listeners = new Set();
      const self = {
        postMessage: (data) => hub.forEach((other) => other !== self && other.listeners.forEach((fn) => fn({ data }))),
        addEventListener: (_type, fn) => listeners.add(fn),
        listeners,
      };
      hub.add(self);
      return self;
    };
    const tabA = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage: ls, channel: channel() });
    await tabA.onSignedIn("user-a");
    const tabB = tab({ channel: channel() });
    await tabB.onSignedIn("user-a");
    const stopB = vi.fn(async () => {});
    tabB.attachSync({ stopAll: stopB, stopScope: async () => {} });
    const storeB = tabB.storageFor("user-a");
    full = true;
    await tabA.onInstanceForbidden("user-a", "i9"); // even a scope wipe escalates when the signals fail
    await vi.waitFor(() => expect(stopB).toHaveBeenCalled());
    expect(await attempt(storeB.putRecords(A2, rec("x", SENTINEL)))).toBe("ScopeClosedError");
    expect(idb.databaseNames()).toEqual([]);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("F1H: an epoch above 4 KB is read as STRICT without parsing (fast) and closes the session", async () => {
    const offline = await trusted();
    const store = offline.storageFor("user-a");
    const scopes = {};
    for (let i = 0; i < 40000; i += 1) scopes[`u${i}|i`] = 1;
    const raw = JSON.stringify({ c: 1, all: 0, scopes });
    expect(raw.length).toBeGreaterThan(MAX_EPOCH_CHARS);
    localStorage.setItem(WIPE_EPOCH_KEY, raw);
    const parse = vi.spyOn(JSON, "parse");
    const started = performance.now();
    expect(await attempt(store.putRecords(A1, rec("x", "big")))).toBe("ScopeClosedError");
    expect(performance.now() - started).toBeLessThan(100);
    expect(parse.mock.calls.some(([text]) => text === raw)).toBe(false);
    parse.mockRestore();
  });

  it("an epoch from the far future (clock or forgery) is STRICT; a new sign-in replaces it", async () => {
    const offline = await trusted();
    localStorage.setItem(WIPE_EPOCH_KEY, JSON.stringify({ c: Date.now() + 10 * 86400000, all: 0, scopes: {} }));
    expect(await attempt(offline.storageFor("user-a").putRecords(A1, rec("x", "y")))).toBe("ScopeClosedError");
    const next = tab();
    await next.onSignedIn("user-a");
    expect(JSON.parse(localStorage.getItem(WIPE_EPOCH_KEY)).c).toBeLessThanOrEqual(Date.now());
  });

  it("idb: the browser closing a connection (site data cleared) closes the session like versionchange", async () => {
    const onClose = vi.fn();
    const db = await openDatabase(idb, "mydashboard-offline-test", 1, () => {}, onClose);
    db.onclose();
    expect(onClose).toHaveBeenCalledTimes(1);
    const store = (await trusted()).storageFor("user-a");
    store.onVersionChange();
    expect(await attempt(store.putRecords(A1, rec("x", "y")))).toBe("ScopeClosedError");
  });
});

describe("F2: maintenance gives the wipe code a handle, not a master key", () => {
  async function duringWipe(offline, start) {
    const store = offline.storageFor("user-a");
    const original = store.wipeScope.bind(store);
    let entered;
    const inside = new Promise((resolve) => (entered = resolve));
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    store.wipeScope = async (scope) => {
      await original(scope);
      entered();
      await gate;
    };
    const wiping = start();
    await inside;
    return { store, release, wiping };
  }

  it("F2: a write into the 403 scope during its wipe is refused and nothing comes back at the next sign-in", async () => {
    const offline = await trusted();
    await offline.storageFor("user-a").putRecords(A1, rec("old", `${SENTINEL}-old`));
    const { store, release, wiping } = await duringWipe(offline, () => offline.onInstanceForbidden("user-a", "i1"));
    const during = await attempt(store.putRecords(A1, rec("late", SENTINEL)));
    release();
    await wiping;
    expect(during).toBe("ScopeClosedError");
    expect(idb.rows(KEYS_DB, "keys").some((row) => row.instanceId === "i1")).toBe(false);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("F2B: during a user's wipe_all a write for another user is refused (no key created)", async () => {
    const offline = await trusted();
    await offline.storageFor("user-a").putRecords(A1, rec("old", "old"));
    const { store, release, wiping } = await duringWipe(offline, () => offline.onSessionEnded("user-a", "refresh_revoked"));
    const during = await attempt(store.putRecords({ userId: "user-b", instanceId: "i9" }, rec("x", SENTINEL)));
    release();
    await wiping;
    expect(during).toBe("ScopeClosedError");
    expect(idb.rows(KEYS_DB, "keys").map((row) => row.scope)).not.toContain("user-b|i9");
  });

  it("the handle cannot write records or operations, cannot create a key, and dies after maintenance", async () => {
    const offline = await trusted();
    const store = offline.storageFor("user-a");
    await store.putRecords(A1, rec("r", "keep"));
    let leaked;
    await store.maintenance(async (handle) => {
      leaked = handle;
      expect(await attempt(handle.putRecords(A1, rec("x", SENTINEL)))).toBe("ScopeClosedError");
      expect(await attempt(handle.putOperations(A1, [op(1)]))).toBe("ScopeClosedError");
      expect(await attempt(handle.setMeta(A2, "queueKeptSince", 1))).toBe("ScopeClosedError"); // A2 has no key
      await handle.setMeta(A1, "queueKeptSince", 1); // keep_queue on a keyed scope: allowed
      expect(await handle.listRecords(A1)).toHaveLength(1);
    });
    expect(await attempt(leaked.setMeta(A1, "queueKeptSince", 2))).toBe("ScopeClosedError");
    expect(await leaked.listScopes()).toEqual(await store.listScopes()); // a dead handle sees only the session's view
    expect(idb.rows(KEYS_DB, "keys").map((row) => row.scope)).not.toContain("user-a|i2");
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("keep_queue (refresh_expired) still records queueKeptSince through the handle", async () => {
    const offline = await trusted();
    await offline.storageFor("user-a").putOperations(A1, [op(1)]);
    await offline.onSessionEnded("user-a", "refresh_expired");
    const fresh = new EncryptedIdbStorage({ indexedDB: idb, crypto: window.crypto });
    fresh.openSession("user-a");
    expect(typeof (await fresh.getMeta(A1, "queueKeptSince"))).toBe("number");
    expect(await fresh.loadOperations(A1)).toHaveLength(1);
  });
});

describe("F3: a stale tab cannot turn the opt-in back on", () => {
  it("PoC: after A's forced logout, B's enableTrustedDevice is refused: no flag, no consent, no key", async () => {
    const tabA = await trusted();
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    await tabA.onSessionEnded("user-a", "refresh_revoked");
    expect(await tabB.enableTrustedDevice("user-a")).toBe(false);
    expect(await attempt(tabB.storageFor("user-a").putRecords(A2, rec("x", SENTINEL)))).toBe("OK"); // memory only
    expect(localStorage.getItem(TRUSTED_DEVICE_PREFIX + "user-a")).toBeNull();
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("refused without the shared session marker, for another user, before sign-in and with a wipe unfinished", async () => {
    const offline = tab();
    expect(await offline.enableTrustedDevice("user-a")).toBe(false); // not signed in in this tab
    await offline.onSignedIn("user-a");
    expect(await offline.enableTrustedDevice("user-b")).toBe(false);
    localStorage.removeItem(SESSION_USER_KEY);
    expect(await offline.enableTrustedDevice("user-a")).toBe(false);
    markSignedIn("user-a");
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify([{ kind: "scope", userId: "user-a", instanceId: "i1" }]));
    expect(await offline.enableTrustedDevice("user-a")).toBe(false);
    localStorage.removeItem(WIPE_PENDING_KEY);
    expect(await offline.enableTrustedDevice("user-a")).toBe(true);
  });

  it("a 403 of one of the user's scopes after this tab's sign-in makes the tab stale too", async () => {
    const tabA = tab();
    await tabA.onSignedIn("user-a");
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    await tabA.onInstanceForbidden("user-a", "i1");
    expect(await tabB.enableTrustedDevice("user-a")).toBe(false);
  });

  it("setTrustedDevice is gone (I-2): the UI path is the only one", () => {
    expect(tab().setTrustedDevice).toBeUndefined();
  });
});

describe("O-2: turning the opt-in on moves the tab's queue into the encrypted store", () => {
  async function memoryQueue(offline) {
    const memory = offline.storageFor("user-a");
    expect(memory).toBeInstanceOf(MemoryStorage);
    await memory.putOperations(A1, [op(1), op(2)]);
    await memory.putRecords(A1, rec("r1", "copy"));
    await memory.setMeta(A1, "cursor", "c7");
    return memory;
  }

  it("ops, copy and meta move; memory is cleared only afterwards; engines were stopped first", async () => {
    const offline = tab();
    await offline.onSignedIn("user-a");
    const memory = await memoryQueue(offline);
    const order = [];
    offline.attachSync({ stopAll: async () => order.push(`stop:${(await memory.loadOperations(A1)).length}`), stopScope: async () => {} });
    expect(await offline.enableTrustedDevice("user-a")).toBe(true);
    expect(order).toEqual(["stop:2"]);
    const durable = offline.storageFor("user-a");
    expect(durable).toBeInstanceOf(EncryptedIdbStorage);
    expect((await durable.loadOperations(A1)).map((o) => o.opId).sort()).toEqual(["o1", "o2"]);
    expect((await durable.listRecords(A1)).map((r) => r.id)).toEqual(["r1"]);
    expect(await durable.getMeta(A1, "cursor")).toBe("c7");
    expect(await memory.loadOperations(A1)).toEqual([]);
    expect(idb.rawText()).not.toContain(SENTINEL); // encrypted
  });

  it("a failure while moving rolls the durable side back and keeps the queue in memory", async () => {
    const offline = tab();
    await offline.onSignedIn("user-a");
    const memory = await memoryQueue(offline);
    const spy = vi.spyOn(EncryptedIdbStorage.prototype, "importScope").mockRejectedValueOnce(new DOMException("quota", "QuotaExceededError"));
    await expect(offline.enableTrustedDevice("user-a")).rejects.toThrow("quota");
    spy.mockRestore();
    expect(await memory.loadOperations(A1)).toHaveLength(2);
    expect(offline.isTrustedDevice("user-a")).toBe(false);
    expect(localStorage.getItem(TRUSTED_DEVICE_PREFIX + "user-a")).toBeNull();
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
  });

  it("a registry with the dynamic port continues on the durable store after the opt-in (no lost ops)", async () => {
    const offline = tab();
    await offline.onSignedIn("user-a");
    const pushed = [];
    const registry = new SyncRegistry({
      storage: dynamicStorage(() => offline.storageFor("user-a")),
      transport: {
        push: async (_scope, body) => {
          body.ops.forEach((o) => pushed.push(o.opId));
          return { ok: true, data: { results: body.ops.map((o) => ({ opId: o.opId, status: "applied" })), changes: [], hasMore: false, cursor: "c" } };
        },
        pull: async () => ({ ok: true, data: { changes: [], hasMore: false, cursor: "c" } }),
      },
      session: { currentUserId: () => "user-a" },
    });
    offline.attachSync({ stopAll: () => registry.dropAll(), stopScope: (s) => registry.drop(s), flush: (p) => registry.flush(p) });
    const engine = await registry.engineFor(A1);
    await engine.enqueue({ type: "run_item.set_state", entityId: "e1", payload: { state: "checked" } });
    expect(offline.pendingInMemory("user-a")).toBe(1);
    expect(await offline.enableTrustedDevice("user-a")).toBe(true);
    expect(offline.pendingInMemory("user-a")).toBe(0);
    expect(await offline.pendingChanges("user-a")).toBe(1);
    const progress = [];
    expect(offline.canFlush()).toBe(true);
    expect(await offline.flushPending((p) => progress.push(p))).toEqual({ sent: 1, total: 1, failed: 0 });
    expect(pushed).toHaveLength(1);
    expect(progress.at(-1)).toEqual({ sent: 1, total: 1 });
  });
});

describe("other tab signals", () => {
  it("a WIPE_SIGNAL on the channel closes the tab and stops its engines", async () => {
    const listeners = new Set();
    const channel = { postMessage() {}, addEventListener: (_t, fn) => listeners.add(fn) };
    const offline = await trusted({ channel });
    const stopAll = vi.fn(async () => {});
    offline.attachSync({ stopAll, stopScope: async () => {} });
    listeners.forEach((fn) => fn({ data: { type: WIPE_SIGNAL } }));
    await vi.waitFor(() => expect(stopAll).toHaveBeenCalled());
    expect(await attempt(offline.storageFor("user-a").putRecords(A1, rec("x", "y")))).toBe("ScopeClosedError");
  });

  it("trustedFlagPending: the flag set by another tab is visible but not trusted until a reload", async () => {
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    await trusted(); // tab A turns it on
    expect(tabB.trustedFlagPending("user-a")).toBe(true);
    expect(tabB.isTrustedDevice("user-a")).toBe(false);
  });
});
