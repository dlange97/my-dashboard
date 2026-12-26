// F7b step 3 (re-review 2026-12-24, G1-G7): each block reproduces a PoC of the review.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ScopeClosedError } from "@mydashboard/sync-core";
import { EncryptedIdbStorage, KEYS_DB } from "../offline/encryptedStorage";
import { SESSION_USER_KEY, WIPE_EPOCH_KEY, WIPE_PENDING_KEY, WIPE_SIGNAL, createOfflineData } from "../offline/offlineData";
import { dynamicStorage } from "../offline/webSync";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { markSignedIn, trustDevice } from "./utils/offlineTrust";

const A1 = { userId: "user-a", instanceId: "i1" };
const A2 = { userId: "user-a", instanceId: "i2" };
const rec = (id, title) => [{ id, entityType: "template", data: { title } }];
const op = (n, scope = A1) => ({ opId: `o${n}`, deviceId: "d", seq: n, instanceId: scope.instanceId, userId: scope.userId, type: "run_item.set_state", entityId: `e${n}`, payload: {}, expected: {}, clientAt: "", attempts: 0, enqueuedAt: Date.now() });

let idb;
beforeEach(() => {
  idb = createFakeIndexedDB();
  localStorage.clear();
  markSignedIn("user-a");
});
const tab = (deps = {}) => createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage, ...deps });
const attempt = (promise) => promise.then(() => "OK", (error) => error?.name ?? String(error));

async function onDisk() {
  const fresh = new EncryptedIdbStorage({ indexedDB: idb, crypto: window.crypto });
  fresh.openSession("user-a");
  const data = [];
  for (const scope of await fresh.listScopes()) data.push({ s: scope.instanceId, recs: (await fresh.listRecords(scope)).map((r) => r.data.title) });
  return { keys: idb.rows(KEYS_DB, "keys").length, data };
}

/** A localStorage that refuses writes once `state.full` is set (QuotaExceededError). */
function quotaLs() {
  const state = { full: false };
  const ls = {
    getItem: (k) => localStorage.getItem(k),
    setItem: (k, v) => {
      if (state.full) throw new DOMException("quota", "QuotaExceededError");
      localStorage.setItem(k, v);
    },
    removeItem: (k) => localStorage.removeItem(k),
    key: (i) => localStorage.key(i),
    get length() {
      return localStorage.length;
    },
  };
  return { ls, state };
}

/** In-process BroadcastChannel bus: every channel hears the others, not itself. */
function bus() {
  const hub = new Set();
  return () => {
    const listeners = new Set();
    const self = {
      postMessage: (data) => hub.forEach((other) => other !== self && other.listeners.forEach((fn) => fn({ data }))),
      addEventListener: (_type, fn) => listeners.add(fn),
      listeners,
    };
    hub.add(self);
    return self;
  };
}

describe("G1: the channel wipe signal makes the receiving tab stale", () => {
  it("PoC N-A: A (quota) gets 403 for i1; B holds i1 in memory and cannot move it to disk afterwards", async () => {
    const mk = bus();
    const q = quotaLs();
    const a = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage: q.ls, channel: mk() });
    await a.onSignedIn("user-a");
    const b = tab({ channel: mk() });
    await b.onSignedIn("user-a");
    await b.storageFor("user-a").putRecords(A1, rec("r1", "SENT-i1-forbidden"));
    await b.storageFor("user-a").putOperations(A1, [op(1)]);
    expect(b.pendingInMemory("user-a")).toBe(1);
    q.state.full = true;
    await a.onInstanceForbidden("user-a", "i1");
    await vi.waitFor(() => expect(b.pendingInMemory("user-a")).toBe(0)); // memory of B cleared
    expect(await b.enableTrustedDevice("user-a")).toBe(false);
    expect(await onDisk()).toEqual({ keys: 0, data: [] });
    expect(idb.rawText()).not.toContain("SENT-i1-forbidden");
  });

  it("a forged signal costs a sign-in in that tab, nothing more: durable data stays", async () => {
    const listeners = new Set();
    const channel = { postMessage() {}, addEventListener: (_t, fn) => listeners.add(fn) };
    const offline = await trustDevice(tab({ channel }), "user-a");
    await offline.storageFor("user-a").putRecords(A1, rec("keep", "kept"));
    listeners.forEach((fn) => fn({ data: { type: WIPE_SIGNAL } }));
    await vi.waitFor(async () => expect(await attempt(offline.storageFor("user-a").putRecords(A1, rec("x", "y")))).toBe("ScopeClosedError"));
    expect(await offline.enableTrustedDevice("user-a")).toBe(false);
    await offline.onSignedIn("user-a"); // the next sign-in (reload) works again
    expect(offline.isTrustedDevice("user-a")).toBe(true);
    expect((await offline.storageFor("user-a").listRecords(A1)).map((r) => r.data.title)).toEqual(["kept"]);
  });

  it("other message types are ignored", async () => {
    const listeners = new Set();
    const channel = { postMessage() {}, addEventListener: (_t, fn) => listeners.add(fn) };
    const offline = tab({ channel });
    await offline.onSignedIn("user-a");
    await offline.storageFor("user-a").putOperations(A1, [op(1)]);
    listeners.forEach((fn) => fn({ data: { type: "something-else" } }));
    await new Promise((r) => setTimeout(r, 10));
    expect(offline.pendingInMemory("user-a")).toBe(1);
    expect(await offline.enableTrustedDevice("user-a")).toBe(true);
  });
});

describe("G2: sessionStillValid compares the signed-in user, not only the marker", () => {
  it("PoC N-B: dashboard_user of another user refuses the opt-in", async () => {
    const offline = tab();
    await offline.onSignedIn("user-a");
    localStorage.setItem(SESSION_USER_KEY, JSON.stringify({ id: "user-b" }));
    expect(await offline.enableTrustedDevice("user-a")).toBe(false);
    expect(idb.databaseNames()).toEqual([]);
  });

  it("an unreadable marker refuses too; the right one allows", async () => {
    const offline = tab();
    await offline.onSignedIn("user-a");
    localStorage.setItem(SESSION_USER_KEY, "{not json");
    expect(await offline.enableTrustedDevice("user-a")).toBe(false);
    localStorage.setItem(SESSION_USER_KEY, JSON.stringify({ id: "user-a", email: "a@example.test" }));
    expect(await offline.enableTrustedDevice("user-a")).toBe(true);
  });
});

describe("G3: a late engine write during an unfinished wipe is refused, not swallowed", () => {
  it("PoC DYN: the dynamic port answers ScopeClosedError while a 403 wipe of a trusted user runs", async () => {
    const a = await trustDevice(tab(), "user-a");
    const durable = a.storageFor("user-a");
    await durable.putRecords(A1, rec("old", "old"));
    const port = dynamicStorage(() => a.storageFor("user-a"));
    const orig = durable.wipeScope.bind(durable);
    let entered;
    const inside = new Promise((r) => (entered = r));
    let release;
    const gate = new Promise((r) => (release = r));
    durable.wipeScope = async (scope) => {
      await orig(scope);
      entered();
      await gate;
    };
    const wiping = a.onInstanceForbidden("user-a", "i1");
    await inside;
    expect(await attempt(port.putRecords(A1, rec("late", "SENT-dyn-late")))).toBe("ScopeClosedError");
    expect(await attempt(port.putOperations(A2, [op(2, A2)]))).toBe("ScopeClosedError");
    expect(await port.listRecords(A1)).toEqual([]);
    expect(await port.loadOperations(A1)).toEqual([]);
    release();
    await wiping;
    expect(a.pendingInMemory("user-a")).toBe(0);
    expect(idb.rawText()).not.toContain("SENT-dyn-late");
  });

  it("a user without the opt-in keeps writing to memory during a wipe (no durable side to protect)", async () => {
    const offline = tab();
    await offline.onSignedIn("user-a");
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify([{ kind: "scope", userId: "user-a", instanceId: "i9" }]));
    expect(await attempt(offline.storageFor("user-a").putRecords(A1, rec("m", "m")))).toBe("OK");
  });
});

describe("G5: an overflowing epoch closes only the sessions older than the dropped wipes", () => {
  const uuid = (i) => `0193f2a4-7c1e-7b3a-9f00-${String(i).padStart(12, "0")}`;

  it("PoC DOS: 80 distinct 403s keep the wiping tab's other instances writable", async () => {
    let clock = Date.now();
    const a = await trustDevice(tab({ now: () => clock }), "user-a");
    const store = a.storageFor("user-a");
    for (let n = 0; n < 80; n += 1) {
      clock += 1;
      await a.onInstanceForbidden("user-a", uuid(n));
      expect(await attempt(store.putRecords(A2, rec(`p${n}`, "probe")))).toBe("OK");
    }
    expect(localStorage.getItem(WIPE_EPOCH_KEY).length).toBeLessThanOrEqual(4096);
    // the wiped scopes stay closed in this tab even after their epoch entries were dropped
    expect(await attempt(store.putRecords({ userId: "user-a", instanceId: uuid(0) }, rec("z", "z")))).toBe("ScopeClosedError");
    expect(a.isTrustedDevice("user-a")).toBe(true);
  });

  it("a session opened before the dropped wipes closes (fail closed); one opened after them stays open", async () => {
    let clock = Date.now();
    const old = await trustDevice(tab({ now: () => clock }), "user-a");
    const oldStore = old.storageFor("user-a");
    const wiper = tab({ now: () => clock });
    await wiper.onSignedIn("user-a");
    for (let n = 0; n < 30; n += 1) {
      clock += 1;
      await wiper.onInstanceForbidden("user-a", uuid(n)); // the oldest entries, dropped first
    }
    clock += 1;
    const fresh = tab({ now: () => clock });
    await fresh.onSignedIn("user-a"); // opened after them
    const freshStore = fresh.storageFor("user-a");
    for (let n = 30; n < 70; n += 1) {
      clock += 1;
      await wiper.onInstanceForbidden("user-a", uuid(n));
    }
    expect(await attempt(oldStore.putRecords(A2, rec("o", "o")))).toBe("ScopeClosedError");
    expect(await attempt(freshStore.putRecords(A2, rec("f", "f")))).toBe("OK");
    expect(await attempt(freshStore.putRecords({ userId: "user-a", instanceId: uuid(69) }, rec("g", "g")))).toBe("ScopeClosedError");
  });
});

describe("G7: the desktop client (token) never uses IndexedDB", () => {
  it("clientType token: no opt-in, no database, memory only", async () => {
    const offline = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage, clientType: "token" });
    await offline.onSignedIn("user-a");
    expect(offline.durableSupported).toBe(false);
    expect(await offline.enableTrustedDevice("user-a")).toBe(false);
    await offline.storageFor("user-a").putRecords(A1, rec("m", "m"));
    expect(idb.databaseNames()).toEqual([]);
  });

  it("clientType token: refresh_missing always wipes, also within the last hour of the cookie", async () => {
    const at = Date.now();
    const web = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage, now: () => at });
    await trustDevice(web, "user-a");
    web.noteSession({ refreshExpiresAt: new Date(at + 60_000).toISOString() });
    expect((await web.onSessionEnded("user-a", "refresh_missing")).action).toBe("keep_queue");

    localStorage.clear();
    markSignedIn("user-a");
    const desktop = createOfflineData({ indexedDB: undefined, crypto: window.crypto, localStorage, clientType: "token", now: () => at });
    await desktop.onSignedIn("user-a");
    desktop.noteSession({ refreshExpiresAt: new Date(at + 60_000).toISOString() });
    expect((await desktop.onSessionEnded("user-a", "refresh_missing")).action).toBe("wipe_all");
  });

  it("an unknown client type is refused (fail closed at construction)", () => {
    expect(() => createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage, clientType: "kiosk" })).toThrow();
  });
});

it("ScopeClosedError is the sync-core class (sanity)", () => {
  expect(new ScopeClosedError()).toBeInstanceOf(Error);
});
