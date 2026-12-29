import { beforeEach, describe, expect, it } from "vitest";
import { DAY_MS, MemoryStorage, SyncEngine } from "@mydashboard/sync-core";
import { EncryptedIdbStorage, DATA_DB, KEYS_DB } from "../offline/encryptedStorage";
import { createOfflineData, DURABLE_MARKER_KEY, TRUSTED_DEVICE_PREFIX } from "../offline/offlineData";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { trustDevice } from "./utils/offlineTrust";

// Sentinel (threat model 3.8 point 9): must never appear as plaintext in the stored bytes.
const SENTINEL = "SENTINEL-pakowanie-7f3a";
const A1 = { userId: "user-a", instanceId: "inst-1" };
const A2 = { userId: "user-a", instanceId: "inst-2" };
const B1 = { userId: "user-b", instanceId: "inst-1" };

const op = (scope, n, text = SENTINEL, enqueuedAt = Date.now()) => ({
  opId: `op-${scope.instanceId}-${n}`,
  deviceId: "dev",
  seq: n,
  instanceId: scope.instanceId,
  userId: scope.userId,
  type: "item.update",
  entityId: `i-${n}`,
  payload: { text },
  expected: { text: "" },
  clientAt: "2026-12-23T10:00:00.000Z",
  attempts: 0,
  enqueuedAt,
});

let idb;
// Key rows of scopes (consent rows of S05 live in the same store and are checked in offlineCrossTab.test.js).
const keyRows = () => idb.rows(KEYS_DB, "keys").filter((row) => row.kind !== "trust");
beforeEach(() => {
  idb = createFakeIndexedDB();
  localStorage.clear();
});

describe("EncryptedIdbStorage (SR-C34, variant A)", () => {
  const store = () => new EncryptedIdbStorage({ indexedDB: idb, crypto: window.crypto });

  it("round-trips ops, records and meta, and stores no plaintext", async () => {
    const s = store();
    await s.putOperations(A1, [op(A1, 1)]);
    await s.putRecords(A1, [{ id: "t-1", entityType: "template", data: { title: SENTINEL } }]);
    await s.setMeta(A1, "cursor", "c-42");
    expect((await s.loadOperations(A1))[0].payload.text).toBe(SENTINEL);
    expect((await s.listRecords(A1))[0].data.title).toBe(SENTINEL);
    expect(await s.getMeta(A1, "cursor")).toBe("c-42");
    expect(idb.rawText()).not.toContain(SENTINEL);
    expect(idb.rawText()).not.toContain("c-42");
  });

  it("the key is a non-extractable AES-GCM CryptoKey per (user, instance): exportKey is refused", async () => {
    const s = store();
    await s.putOperations(A1, [op(A1, 1)]);
    await s.putOperations(A2, [op(A2, 1)]);
    const keys = keyRows();
    expect(keys.map((k) => k.scope).sort()).toEqual(["user-a|inst-1", "user-a|inst-2"]);
    expect(keys[0].key).not.toBe(keys[1].key);
    for (const { key } of keys) {
      expect(key.extractable).toBe(false);
      expect(key.algorithm.name).toBe("AES-GCM");
      await expect(window.crypto.subtle.exportKey("raw", key)).rejects.toThrow();
      await expect(window.crypto.subtle.exportKey("jwk", key)).rejects.toThrow();
    }
  });

  it("uses a fresh 96-bit IV for every write, even of the same value", async () => {
    const s = store();
    await s.setMeta(A1, "x", "same");
    const first = idb.rows(DATA_DB, "meta")[0];
    await s.setMeta(A1, "x", "same");
    const second = idb.rows(DATA_DB, "meta")[0];
    expect(first.iv).toHaveLength(12);
    expect(Array.from(first.iv)).not.toEqual(Array.from(second.iv));
  });

  it("AAD binds store, id, user and instance: a moved record fails to decrypt and is dropped", async () => {
    const s = store();
    await s.putRecords(A1, [{ id: "t-1", entityType: "template", data: { title: SENTINEL } }]);
    const [row] = idb.rows(DATA_DB, "records");
    // Same key, same scope, other id (an attacker or a bug swaps rows):
    const moved = { ...row, k: "user-a|inst-1\u0000t-2", id: "t-2" };
    const tx = (await s.openData()).transaction(["records"], "readwrite");
    tx.objectStore("records").put(moved);
    await new Promise((r) => setTimeout(r, 20));
    const records = await s.listRecords(A1);
    expect(records.map((r) => r.id)).toEqual(["t-1"]);
    expect(idb.rows(DATA_DB, "records").map((r) => r.id)).toEqual(["t-1"]); // the broken copy was removed
  });

  it("a record of instance 1 copied into instance 2 cannot be read there", async () => {
    const s = store();
    await s.putRecords(A1, [{ id: "t-1", entityType: "template", data: { title: SENTINEL } }]);
    await s.putRecords(A2, [{ id: "t-9", entityType: "template", data: {} }]);
    const row = idb.rows(DATA_DB, "records").find((r) => r.id === "t-1");
    const tx = (await s.openData()).transaction(["records"], "readwrite");
    tx.objectStore("records").put({ ...row, k: "user-a|inst-2\u0000t-1", scope: "user-a|inst-2" });
    await new Promise((r) => setTimeout(r, 20));
    expect((await s.listRecords(A2)).map((r) => r.id)).toEqual(["t-9"]);
  });

  it("crypto-shredding: without the key the remaining ciphertext is unreadable", async () => {
    const s = store();
    await s.putOperations(A1, [op(A1, 1)]);
    // Simulate a crash right after the key was deleted (wipe step 1 of 2):
    const keysDb = await s.openKeys();
    const tx = keysDb.transaction(["keys"], "readwrite");
    tx.objectStore("keys").delete("user-a|inst-1");
    await new Promise((r) => setTimeout(r, 20));
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(1); // bytes still there...
    const fresh = store(); // e.g. after a reload
    expect(await fresh.loadOperations(A1)).toEqual([]); // ...but nothing readable
  });

  it("wipeScope removes the key first, then the data of that scope only", async () => {
    const s = store();
    await s.putOperations(A1, [op(A1, 1)]);
    await s.putOperations(A2, [op(A2, 1)]);
    await s.wipeScope(A1);
    expect(keyRows().map((k) => k.scope)).toEqual(["user-a|inst-2"]);
    expect(idb.rows(DATA_DB, "ops").map((r) => r.scope)).toEqual(["user-a|inst-2"]);
    expect(await s.listScopes()).toEqual([A2]);
    expect(await s.loadOperations(A2)).toHaveLength(1);
  });

  it("concurrent first writes of a scope share ONE key", async () => {
    const s = store();
    await Promise.all([s.putOperations(A1, [op(A1, 1)]), s.setMeta(A1, "a", 1), s.putRecords(A1, [{ id: "r", entityType: "x", data: 1 }])]);
    expect(keyRows()).toHaveLength(1);
    expect(await s.loadOperations(A1)).toHaveLength(1);
    expect(await s.getMeta(A1, "a")).toBe(1);
  });
});

describe("offline data manager (SR-C33, C35, C36, C38)", () => {
  const make = (now = () => Date.now()) => createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage, now });

  async function fill(storage, scope, count = 1, enqueuedAt = Date.now()) {
    await storage.putOperations(scope, Array.from({ length: count }, (_, i) => op(scope, i + 1, SENTINEL, enqueuedAt)));
    await storage.putRecords(scope, [{ id: `t-${scope.instanceId}`, entityType: "template", data: { title: SENTINEL } }]);
  }

  it("SR-C33: without 'this is my device' data stays in memory and IndexedDB is never created", async () => {
    const offline = make();
    const storage = offline.storageFor("user-a");
    expect(storage).toBeInstanceOf(MemoryStorage);
    const engine = new SyncEngine({ scope: A1, storage, transport: { push: async () => ({ ok: false, kind: "transient" }), pull: async () => ({ ok: false, kind: "transient" }) }, session: { currentUserId: () => "user-a" } });
    await engine.init();
    await engine.enqueue({ type: "item.create", entityId: "i-1", payload: { text: SENTINEL } });
    await offline.onSignedIn("user-a");
    expect(idb.databaseNames()).toEqual([]);
    expect(localStorage.getItem(DURABLE_MARKER_KEY)).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain(SENTINEL);
    engine.dispose();
  });

  it("with the opt-in the data is durable and encrypted; switching the opt-in off wipes it at once", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    expect(storage).toBeInstanceOf(EncryptedIdbStorage);
    await fill(storage, A1);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(1);
    expect(idb.rawText()).not.toContain(SENTINEL);
    await offline.disableTrustedDevice("user-a");
    expect(localStorage.getItem(TRUSTED_DEVICE_PREFIX + "user-a")).toBeNull();
    expect(keyRows()).toHaveLength(0);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
    expect(offline.storageFor("user-a")).toBeInstanceOf(MemoryStorage);
  });

  it("refresh_expired on a trusted device keeps only the encrypted queue (both instances), not the copy", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    await fill(storage, A1, 2);
    await fill(storage, A2, 1);
    const report = await offline.onSessionEnded("user-a", "refresh_expired");
    expect(report.action).toBe("keep_queue");
    expect(idb.rows(DATA_DB, "records")).toHaveLength(0);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(3);
    expect(keyRows()).toHaveLength(2);
  });

  it.each(["refresh_revoked", "refresh_reused", "account_inactive", "client_type_mismatch", "never_seen_before", null])(
    "%s wipes data, queue and keys at once; only the number of lost changes remains",
    async (code) => {
      const offline = make();
      await trustDevice(offline, "user-a");
      const storage = offline.storageFor("user-a");
      await fill(storage, A1, 2);
      await fill(storage, A2, 1);
      const report = await offline.onSessionEnded("user-a", code);
      expect(report).toMatchObject({ action: "wipe_all", lostChanges: 3 });
      expect(keyRows()).toHaveLength(0);
      expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
      expect(idb.rows(DATA_DB, "records")).toHaveLength(0);
      expect(JSON.stringify(report)).not.toContain(SENTINEL);
    },
  );

  it("refresh_expired WITHOUT the opt-in deletes the in-memory queue too", async () => {
    const offline = make();
    const storage = offline.storageFor("user-a");
    await fill(storage, A1, 2);
    const report = await offline.onSessionEnded("user-a", "refresh_expired");
    expect(report.action).toBe("wipe_all");
    expect(await storage.listScopes()).toEqual([]);
  });

  it("a network failure during refresh (transient) deletes nothing (C41)", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    await offline.onSessionEnded("user-a", "transient");
    expect(idb.rows(DATA_DB, "records")).toHaveLength(1);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(1);
  });

  it("C0 4.7: another user signing in removes the previous user's data and trust flag before rendering", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    await offline.onSignedIn("user-b");
    expect(keyRows()).toHaveLength(0);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
    expect(localStorage.getItem(TRUSTED_DEVICE_PREFIX + "user-a")).toBeNull();
  });

  it("403 instance wipes that instance only; the other instance and its queue stay (C37)", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    await fill(storage, A1);
    await fill(storage, A2);
    const report = await offline.onInstanceForbidden("user-a", "inst-1");
    expect(report.lostChanges).toBe(1);
    expect(keyRows().map((k) => k.scope)).toEqual(["user-a|inst-2"]);
    expect(await storage.loadOperations(A2)).toHaveLength(1);
  });

  it("explicit logout deletes both databases", async () => {
    const offline = make();
    await trustDevice(offline, "user-a");
    await fill(offline.storageFor("user-a"), A1);
    await offline.onLogout();
    expect(idb.databaseNames()).toEqual([]);
    expect(localStorage.getItem(DURABLE_MARKER_KEY)).toBeNull();
  });

  it("C38: day 31 without a successful sync: the local copy is gone and the scope is blocked", async () => {
    let now = Date.UTC(2026, 0, 1);
    const offline = make(() => now);
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    await storage.setMeta(A1, "lastSyncAt", now);
    await storage.putRecords(A1, [{ id: "t-1", entityType: "template", data: { title: SENTINEL } }]);
    now += 30 * DAY_MS;
    await offline.onSignedIn("user-a");
    expect(idb.rows(DATA_DB, "records")).toHaveLength(1);
    now += DAY_MS;
    await offline.onSignedIn("user-a");
    expect(idb.rows(DATA_DB, "records")).toHaveLength(0);
  });

  it("SR-C36: a kept queue is deleted 30 days after its oldest operation", async () => {
    let now = Date.UTC(2026, 0, 1);
    const offline = make(() => now);
    await trustDevice(offline, "user-a");
    const storage = offline.storageFor("user-a");
    await fill(storage, A1, 1, now);
    await offline.onSessionEnded("user-a", "refresh_expired");
    now += 30 * DAY_MS + 1;
    await offline.onSignedIn("user-a");
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(0);
    expect(keyRows()).toHaveLength(0);
  });

  it("other users never see the number of someone else's pending changes", async () => {
    const offline = make();
    await trustDevice(offline, "user-b");
    await fill(offline.storageFor("user-b"), B1, 4);
    const report = await offline.onSessionEnded("user-a", "refresh_revoked");
    expect(report.lostChanges).toBe(0);
    expect(idb.rows(DATA_DB, "ops")).toHaveLength(4);
  });
});
