// F7b step 1 (re-review of F7a-fix, 2026-12-24): N1 (wipe in another tab), N3 (marker size), N6 (versionchange),
// N7 (no re-open of a 403-wiped scope), S05 (opt-in only through the UI path).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStorage, ScopeClosedError, SyncRegistry } from "@mydashboard/sync-core";
import { DATA_DB, EncryptedIdbStorage, KEYS_DB } from "../offline/encryptedStorage";
import { TRUSTED_DEVICE_PREFIX, WIPE_EPOCH_KEY, WIPE_PENDING_KEY, createOfflineData } from "../offline/offlineData";
import { webSession } from "../offline/webSync";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { trustDevice } from "./utils/offlineTrust";

const SENTINEL = "SENTINEL-f7b-n1";
const A1 = { userId: "user-a", instanceId: "i1" };
const A2 = { userId: "user-a", instanceId: "i2" };
const page = { changes: [{ kind: "upsert", entityId: "t1", entityType: "template", version: 1, data: { title: SENTINEL } }], hasMore: false, cursor: "c1" };
const transport = (pull = async () => ({ ok: true, data: page })) => ({
  push: async () => ({ ok: true, data: { results: [], changes: [], hasMore: false } }),
  pull,
});

let idb;
beforeEach(() => {
  idb = createFakeIndexedDB();
  localStorage.clear();
});
const tab = () => createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage });
const freshStore = () => new EncryptedIdbStorage({ indexedDB: idb, crypto: window.crypto });

async function trustedTab(userId = "user-a") {
  const offline = tab();
  await trustDevice(offline, userId);
  return offline;
}

describe("N1: a wipe in tab A closes the store of tab B", () => {
  it("PoC: B opens an engine for a scope it never saw, after A's forced-logout wipe: nothing readable on disk", async () => {
    const tabA = await trustedTab();
    await tabA.storageFor("user-a").putRecords(A1, [{ id: "old", entityType: "template", data: { title: `${SENTINEL}-old` } }]);
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    const registryB = new SyncRegistry({ storage: tabB.storageFor("user-a"), transport: transport(), session: { currentUserId: () => "user-a" } });
    tabB.attachSync({ stopAll: () => registryB.dropAll(), stopScope: (s) => registryB.drop(s) });

    expect((await tabA.onSessionEnded("user-a", "refresh_revoked")).action).toBe("wipe_all");
    // B has not seen the broadcast nor the storage event yet
    const engine = await registryB.engineFor(A2).catch(() => null);
    if (engine) await engine.sync();

    const fresh = freshStore();
    fresh.openSession("user-a");
    expect(await fresh.listScopes()).toEqual([]);
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("the shared wipe epoch makes B's writes and key creation fail at once (no event needed)", async () => {
    const tabA = await trustedTab();
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    const storeB = tabB.storageFor("user-a");
    await storeB.putRecords(A1, [{ id: "b", entityType: "template", data: { title: "before" } }]);
    await tabA.onSessionEnded("user-a", "refresh_reused");
    await expect(storeB.putRecords(A2, [{ id: "x", entityType: "template", data: { title: SENTINEL } }])).rejects.toBeInstanceOf(ScopeClosedError);
    await expect(storeB.key(A2, true)).rejects.toBeInstanceOf(ScopeClosedError);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("a storage event on the epoch or on the wipe marker stops B's engines and closes its store", async () => {
    await trustedTab();
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    const stopAll = vi.fn(async () => {});
    tabB.attachSync({ stopAll, stopScope: async () => {} });
    const storeB = tabB.storageFor("user-a");
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify([{ kind: "all" }]));
    await tabB.handleStorageEvent({ key: WIPE_PENDING_KEY, newValue: localStorage.getItem(WIPE_PENDING_KEY) });
    expect(stopAll).toHaveBeenCalled();
    await expect(storeB.putRecords(A1, [{ id: "x", entityType: "template", data: {} }])).rejects.toBeInstanceOf(ScopeClosedError);
    stopAll.mockClear();
    await tabB.handleStorageEvent({ key: "unrelated", newValue: "1" });
    expect(stopAll).not.toHaveBeenCalled();
  });

  it("the web SessionPort answers null as soon as dashboard_user is gone (before any broadcast)", () => {
    const session = webSession(() => "user-a");
    expect(session.currentUserId()).toBeNull();
    localStorage.setItem("dashboard_user", JSON.stringify({ id: "user-a" }));
    expect(session.currentUserId()).toBe("user-a");
    localStorage.removeItem("dashboard_user"); // tab A: clearLocalSession, synchronously
    expect(session.currentUserId()).toBeNull();
  });

  it("a new sign-in opens a new session: writes work again", async () => {
    const tabA = await trustedTab();
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    await tabA.onSessionEnded("user-a", "refresh_revoked");
    await tabB.onSignedIn("user-a"); // a new sign-in of this tab
    expect(await tabB.enableTrustedDevice("user-a")).toBe(true);
    await tabB.onSignedIn("user-a");
    await tabB.storageFor("user-a").putRecords(A1, [{ id: "n", entityType: "template", data: { title: "new session" } }]);
    expect((await tabB.storageFor("user-a").listRecords(A1)).map((r) => r.id)).toEqual(["n"]);
  });
});

describe("N6: versionchange from another tab closes the store on purpose", () => {
  it("after A's logout B's writes fail with ScopeClosedError and never re-create the databases", async () => {
    const tabA = await trustedTab();
    const tabB = tab();
    await tabB.onSignedIn("user-a");
    const storeB = tabB.storageFor("user-a");
    await storeB.putRecords(A1, [{ id: "x", entityType: "template", data: { title: "b" } }]);
    await tabA.onLogout();
    expect(idb.databaseNames()).toEqual([]);
    await expect(storeB.putRecords(A1, [{ id: "y", entityType: "template", data: { title: SENTINEL } }])).rejects.toBeInstanceOf(ScopeClosedError);
    expect(await storeB.listRecords(A1)).toEqual([]);
    expect(idb.databaseNames()).toEqual([]);
  });
});

describe("N7: a scope wiped after 403 stays closed until the next sign-in", () => {
  it("engineFor() for that scope cannot create a key again", async () => {
    const offline = await trustedTab();
    const storage = offline.storageFor("user-a");
    const registry = new SyncRegistry({ storage, transport: transport(), session: { currentUserId: () => "user-a" } });
    offline.attachSync({ stopAll: () => registry.dropAll(), stopScope: (s) => registry.drop(s) });
    await (await registry.engineFor(A1)).sync();
    expect(idb.rows(KEYS_DB, "keys").filter((k) => k.instanceId === "i1")).toHaveLength(1);
    await offline.onInstanceForbidden("user-a", "i1");
    const again = await registry.engineFor(A1).catch(() => null);
    if (again) await again.sync();
    expect(idb.rows(KEYS_DB, "keys").filter((k) => k.instanceId === "i1")).toHaveLength(0);
    expect(idb.rawText()).not.toContain(SENTINEL);
    // other instances of the same user keep working
    await storage.putRecords(A2, [{ id: "ok", entityType: "template", data: { title: "i2" } }]);
    expect(await storage.listRecords(A2)).toHaveLength(1);
  });
});

describe("N3: the wipe marker is bounded", () => {
  it("10 000 queued tasks: one wipe of everything, fast, marker cleared", async () => {
    await trustedTab();
    const list = Array.from({ length: 10000 }, (_, i) => ({ kind: "scope", userId: "u", instanceId: `i${i}` }));
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify(list));
    const offline = tab();
    const started = performance.now();
    await offline.completePendingWipe();
    expect(performance.now() - started).toBeLessThan(500);
    expect(localStorage.getItem(WIPE_PENDING_KEY)).toBeNull();
    expect(idb.databaseNames()).toEqual([]);
  });

  it("duplicates are merged and more than 32 tasks collapse into one 'all'", async () => {
    const offline = await trustedTab();
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify([{ kind: "scope", userId: "user-a", instanceId: "i1" }, { kind: "scope", userId: "user-a", instanceId: "i1" }]));
    // reading the marker through a new wipe: duplicates go, the new task is appended
    const pending = offline.onInstanceForbidden("user-a", "i2");
    const during = JSON.parse(localStorage.getItem(WIPE_PENDING_KEY));
    expect(during).toEqual([
      { kind: "scope", userId: "user-a", instanceId: "i1" },
      { kind: "scope", userId: "user-a", instanceId: "i2" },
    ]);
    await pending;
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify(Array.from({ length: 33 }, (_, i) => ({ kind: "scope", userId: "u", instanceId: `x${i}` }))));
    const next = offline.onInstanceForbidden("user-a", "i3");
    expect(JSON.parse(localStorage.getItem(WIPE_PENDING_KEY))).toEqual([{ kind: "all" }]);
    await next;
  });

  it("a marker over 4 KB is read as 'wipe everything'", async () => {
    await trustedTab();
    localStorage.setItem(WIPE_PENDING_KEY, JSON.stringify([{ kind: "scope", userId: "u".repeat(5000), instanceId: "i" }]));
    await tab().completePendingWipe();
    expect(idb.databaseNames()).toEqual([]);
  });
});

describe("S05: 'this is my device' only through the UI path", () => {
  it("a flag written into localStorage without the UI is ignored and removed at sign-in", async () => {
    localStorage.setItem(`${TRUSTED_DEVICE_PREFIX}user-a`, "1");
    const offline = tab();
    await offline.onSignedIn("user-a");
    expect(localStorage.getItem(`${TRUSTED_DEVICE_PREFIX}user-a`)).toBeNull();
    expect(offline.storageFor("user-a")).toBeInstanceOf(MemoryStorage);
    expect(offline.isTrustedDevice("user-a")).toBe(false);
    expect(idb.databaseNames()).toEqual([]);
  });

  it("enableTrustedDevice records the consent next to the keys: the flag survives a restart", async () => {
    await trustedTab();
    const restarted = tab();
    await restarted.onSignedIn("user-a");
    expect(restarted.isTrustedDevice("user-a")).toBe(true);
    expect(restarted.storageFor("user-a")).toBeInstanceOf(EncryptedIdbStorage);
  });

  it("the flag removed outside the UI (consent record still there): durable data is shredded at sign-in", async () => {
    const offline = await trustedTab();
    await offline.storageFor("user-a").putRecords(A1, [{ id: "t", entityType: "template", data: { title: SENTINEL } }]);
    localStorage.removeItem(`${TRUSTED_DEVICE_PREFIX}user-a`);
    await tab().onSignedIn("user-a");
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("the flag changed in another tab or by a script: this tab stops its engines and shreds at once", async () => {
    const offline = await trustedTab();
    await offline.storageFor("user-a").putRecords(A1, [{ id: "t", entityType: "template", data: { title: SENTINEL } }]);
    const stopAll = vi.fn(async () => {});
    offline.attachSync({ stopAll, stopScope: async () => {} });
    localStorage.removeItem(`${TRUSTED_DEVICE_PREFIX}user-a`);
    await offline.handleStorageEvent({ key: `${TRUSTED_DEVICE_PREFIX}user-a`, newValue: null }, "user-a");
    expect(stopAll).toHaveBeenCalled();
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
    expect(idb.rawText()).not.toContain(SENTINEL);
  });

  it("disableTrustedDevice shreds the key first and reports the lost changes", async () => {
    const offline = await trustedTab();
    const storage = offline.storageFor("user-a");
    await storage.putOperations(A1, [{ opId: "o1", deviceId: "d", seq: 1, instanceId: "i1", userId: "user-a", type: "item.update", entityId: "i", payload: { t: SENTINEL }, expected: {}, clientAt: "", attempts: 0, enqueuedAt: Date.now() }]);
    expect(await offline.pendingChanges("user-a")).toBe(1);
    const report = await offline.disableTrustedDevice("user-a");
    expect(report.lostChanges).toBe(1);
    expect(idb.rows(KEYS_DB, "keys")).toHaveLength(0);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
    expect(offline.isTrustedDevice("user-a")).toBe(false);
  });

  it("explicit sign-out removes the consent too (a shared computer starts in memory-only mode)", async () => {
    const offline = await trustedTab();
    await offline.onLogout();
    expect(localStorage.getItem(`${TRUSTED_DEVICE_PREFIX}user-a`)).toBeNull();
    const next = tab();
    await next.onSignedIn("user-a");
    expect(next.isTrustedDevice("user-a")).toBe(false);
  });

  it("the epoch key is written by every wipe", async () => {
    const offline = await trustedTab();
    const before = localStorage.getItem(WIPE_EPOCH_KEY);
    await offline.onInstanceForbidden("user-a", "i1");
    expect(localStorage.getItem(WIPE_EPOCH_KEY)).not.toBe(before);
  });
});
