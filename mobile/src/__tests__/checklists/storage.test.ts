// C-mobile: encrypted offline store (SR-C39), wipes (SR-C35/C36) and crash safety of a wipe.
import { ScopeClosedError, type QueuedOperation, type RandomPort } from "@mydashboard/sync-core";
import { KEY_PREFIX, REGISTRY_KEY, SqliteStorage, StorageUnavailableError, WIPE_KEY, fileOf } from "../../checklists/storage/SqliteStorage";
import { IV_BYTES, aadFor, fromBase64, fromHex, generateKey, openJson, sealJson } from "../../checklists/storage/crypto";
import { nativeRandom } from "../../checklists/sync/ports";
import { MemorySecretStore, MemorySqlDriver } from "./memoryDrivers";

const SENTINEL = "SENTINEL-plaintext-7f3a";
const A = { userId: "user-a", instanceId: "inst-1" };
const A2 = { userId: "user-a", instanceId: "inst-2" };
const B = { userId: "user-b", instanceId: "inst-1" };

function op(scope: { userId: string; instanceId: string }, seq: number, text = SENTINEL): QueuedOperation {
  return {
    opId: `00000000-0000-7000-8000-00000000000${seq}`,
    deviceId: "dev",
    seq,
    instanceId: scope.instanceId,
    type: "item.create",
    entityId: `item-${seq}`,
    payload: { text },
    clientAt: "2026-12-25T10:00:00.000Z",
    userId: scope.userId,
    attempts: 0,
    enqueuedAt: 1,
  };
}

function setup() {
  const driver = new MemorySqlDriver();
  const secrets = new MemorySecretStore();
  const storage = new SqliteStorage({ driver, secrets, random: nativeRandom });
  return { driver, secrets, storage };
}

// Sealed by crypto.ts with @noble/ciphers 1.3.0 (K27): rows and unsent operations already on phones must open
// with every later version of the library. Never regenerate these values.
const SEALED_BY_1_3_0 = {
  key: "03080d12171c21262b30353a3f44494e53585d62676c71767b80858a8f94999e",
  cases: [
    { store: "ops", id: "00000000-0000-7000-8000-000000000001", value: {"opId": "00000000-0000-7000-8000-000000000001", "deviceId": "dev", "seq": 1, "instanceId": "inst-1", "type": "item.create", "entityId": "item-1", "payload": {"text": "Paszport, zażółć gęślą jaźń 🧳"}, "clientAt": "2026-12-25T10:00:00.000Z", "userId": "user-a", "attempts": 0, "enqueuedAt": 1}, sealed: "g1:Bw4VHCMqMTg/Rk1UxCik65ZqZaRFaUF4R0+CktAFaXQ7NuhTNfcj0J4ElvEgO31CNsliE8xtJiLv9O6inH82bMTXrlDKkYlKUUqAkcz6BVYHE3/bwpiK+tVFS/jZ1X0tY3R0DuNhenlRQmBSbtM5TDxr+/D5exqqgKqV/qynnGwsaN4kOBf35+T3jDwEWHloWezSuOVIKP+NNFkiMXEoYYyJwLTUb7rviIZgR4LpzwSQ7O3O2X6+xIf9Gi0vLplS/ov5EPJQw0BTciRgfvMkfbBMdxsWFN56BXcKdmqyOU4ulW15odULEGKlM2FYerdlSTSC/2UCIL1s+FBCiMtxvH+XX6Yr11VVJrXwR4fefYyN3a6QmT2YA2ZJnZZQmS6dP3U1zvtvME7u0qdIsKjxMpkj285Qqw==" },
    { store: "records", id: "run:r1", value: {"title": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "items": [1, 2, 3]}, sealed: "g1:W2JpcHd+hYyTmqGogsIFn9ANkD21Lq/YRmIop+3j0+40KqrwEqn1g6xkrWNH6nzr0SWIqnMu6gkNDczgBBJsR3CWrY86cShE4JAsNibH8hxHL9rv24I3zy/16MwvP7xv" },
    { store: "meta", id: "cursor", value: null, sealed: "g1:r7a9xMvS2eDn7vX8vynnIUyQmxcY2cESu0S1m5Rhezg=" },
  ],
} as const;

describe("crypto", () => {
  it.each(SEALED_BY_1_3_0.cases)("opens and reproduces a $store value sealed by @noble/ciphers 1.3.0", ({ store, id, value, sealed }) => {
    const key = fromHex(SEALED_BY_1_3_0.key);
    const aad = aadFor(store, id, A);
    expect(openJson(key, aad, sealed)).toEqual(value);
    // the same key, IV and AAD give the same bytes: an older app version can read what this one writes
    const iv = fromBase64(sealed.slice(3)).slice(0, IV_BYTES);
    const sameIv = { getRandomValues: (out: Uint8Array) => (out.set(iv), out) } as unknown as RandomPort;
    expect(sealJson(key, aad, value, sameIv)).toBe(sealed);
  });

  it("round-trips and refuses a wrong key or a moved row (AAD)", () => {
    const key = generateKey(nativeRandom);
    const sealed = sealJson(key, aadFor("records", "r1", A), { text: SENTINEL }, nativeRandom);
    expect(sealed.startsWith("g1:")).toBe(true);
    expect(sealed).not.toContain(SENTINEL);
    expect(openJson(key, aadFor("records", "r1", A), sealed)).toEqual({ text: SENTINEL });
    expect(() => openJson(generateKey(nativeRandom), aadFor("records", "r1", A), sealed)).toThrow();
    expect(() => openJson(key, aadFor("records", "r2", A), sealed)).toThrow();
    expect(() => openJson(key, aadFor("records", "r1", B), sealed)).toThrow();
    expect(() => openJson(key, aadFor("ops", "r1", A), sealed)).toThrow();
  });

  it("uses a fresh IV for every seal", () => {
    const key = generateKey(nativeRandom);
    const aad = aadFor("meta", "m", A);
    expect(sealJson(key, aad, 1, nativeRandom)).not.toEqual(sealJson(key, aad, 1, nativeRandom));
  });
});

describe("SqliteStorage", () => {
  it("stores only ciphertext: no text, user or instance id in the files", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    await storage.putRecords(A, [{ id: "rec-1", entityType: "item", data: { text: SENTINEL } }]);
    await storage.setMeta(A, "attention", [{ mine: SENTINEL }]);

    const raw = driver.rawDump();
    expect(raw).not.toContain(SENTINEL);
    expect(raw).not.toContain(A.userId);
    expect(raw).not.toContain(A.instanceId);
    // the key lives in the keychain only
    const keyEntry = [...secrets.values.keys()].find((k) => k.startsWith(KEY_PREFIX));
    expect(keyEntry).toBeDefined();
    expect(raw).not.toContain(secrets.values.get(keyEntry as string) as string);

    expect((await storage.loadOperations(A))[0].payload.text).toBe(SENTINEL);
    expect((await storage.listRecords(A))[0].data).toEqual({ text: SENTINEL });
  });

  it("keeps scopes apart (C37): one file and one key per (user, instance)", async () => {
    const { driver, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1, "first")]);
    await storage.putOperations(A2, [op(A2, 2, "second")]);
    expect(driver.files.size).toBe(2);
    expect((await storage.loadOperations(A)).map((o) => o.payload.text)).toEqual(["first"]);
    expect((await storage.loadOperations(A2)).map((o) => o.payload.text)).toEqual(["second"]);
    expect(await storage.loadOperations(B)).toEqual([]);
  });

  it("skips a row copied from another scope's file (AAD binds it to its scope)", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putRecords(A, [{ id: "rec-1", entityType: "item", data: { text: "a" } }]);
    await storage.putRecords(A2, [{ id: "rec-1", entityType: "item", data: { text: "b" } }]);
    const [fileA, fileA2] = [...driver.files.values()];
    fileA2.records.set("rec-1", { ...(fileA.records.get("rec-1") as { sort: number; blob: string }) });
    const fresh = new SqliteStorage({ driver, secrets, random: nativeRandom });
    fresh.openSession(A.userId);
    expect(await fresh.listRecords(A2)).toEqual([]);
  });

  it("refuses writes without a session, for another user and after a wipe (S01)", async () => {
    const { storage } = setup();
    await expect(storage.putOperations(A, [op(A, 1)])).rejects.toBeInstanceOf(ScopeClosedError);
    storage.openSession(A.userId);
    await expect(storage.putOperations(B, [op(B, 1)])).rejects.toBeInstanceOf(ScopeClosedError);
    await storage.putOperations(A, [op(A, 1)]);
    await storage.wipeScope(A);
    await expect(storage.setMeta(A, "x", 1)).rejects.toBeInstanceOf(ScopeClosedError);
    await expect(storage.putRecords(A, [])).rejects.toBeInstanceOf(ScopeClosedError);
    // the next sign-in opens it again
    storage.openSession(A.userId);
    await storage.setMeta(A, "x", 1);
    expect(await storage.getMeta(A, "x")).toBe(1);
  });

  it("wipeAll deletes key, file and registry, in that order, and reports lost changes", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1), op(A, 2)]);
    await storage.putOperations(A2, [op(A2, 3)]);
    secrets.log = [];
    const report = await storage.wipeAll();
    expect(report.lostChanges).toBe(3);
    expect(report.wiped).toHaveLength(2);
    expect(driver.files.size).toBe(0);
    expect([...secrets.values.keys()]).toEqual([]);
    // crypto-shredding first: the key of a scope goes before its file and its registry entry
    const firstKeyDelete = secrets.log.findIndex((l) => l.startsWith(`delete:${KEY_PREFIX}`));
    const registryWrite = secrets.log.findIndex((l) => l === `set:${REGISTRY_KEY}` || l === `delete:${REGISTRY_KEY}`);
    expect(secrets.log[0]).toBe(`set:${WIPE_KEY}`);
    expect(firstKeyDelete).toBeGreaterThan(0);
    expect(registryWrite).toBeGreaterThan(firstKeyDelete);
    expect(secrets.log[secrets.log.length - 1]).toBe(`delete:${WIPE_KEY}`);
    await expect(storage.putOperations(A, [op(A, 4)])).rejects.toBeInstanceOf(ScopeClosedError);
  });

  it("wipeOtherUsers keeps only the signing-in user (SR-C35b)", async () => {
    const { driver, storage } = setup();
    storage.openSession(B.userId);
    await storage.putOperations(B, [op(B, 1)]);
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 2)]);
    const report = await storage.wipeOtherUsers(A.userId);
    expect(report.wiped).toEqual([B]);
    expect(driver.files.size).toBe(1);
    expect(await storage.listScopes()).toEqual([A]);
  });

  it("a wipe interrupted after the key went is finished at the next start; the data never opens again", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    // the app is killed after the key and the file went, before the registry entry was removed
    secrets.failAt = secrets.log.length + 3;
    await expect(storage.wipeAll()).rejects.toThrow("killed");
    secrets.failAt = null;
    expect(secrets.values.get(WIPE_KEY)).toBe("all");
    expect(driver.files.size).toBe(0);
    expect(secrets.values.has(REGISTRY_KEY)).toBe(true);

    const next = new SqliteStorage({ driver, secrets, random: nativeRandom });
    await next.completePendingWipe();
    expect(driver.files.size).toBe(0);
    expect(secrets.values.size).toBe(0);
  });

  it("drops a registry entry whose key is missing (interrupted creation or wipe)", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    const keyName = [...secrets.values.keys()].find((k) => k.startsWith(KEY_PREFIX)) as string;
    secrets.values.delete(keyName);
    const next = new SqliteStorage({ driver, secrets, random: nativeRandom });
    next.openSession(A.userId);
    expect(await next.loadOperations(A)).toEqual([]); // the file is there, but nothing opens without the key
    const report = await next.completePendingWipe();
    expect(report.wiped).toEqual([A]);
    expect(driver.files.size).toBe(0);
  });

  it("ignores a tampered registry instead of trusting it", async () => {
    const { driver, secrets } = setup();
    secrets.values.set(REGISTRY_KEY, JSON.stringify([{ sid: "../../evil", userId: "x", instanceId: "y" }, "junk"]));
    const storage = new SqliteStorage({ driver, secrets, random: nativeRandom });
    expect(await storage.listScopes()).toEqual([]);
    expect(driver.opened).toEqual([]);
  });

  it("counts pending changes of a user (a number only)", async () => {
    const { storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    await storage.putOperations(A2, [op(A2, 2), op(A2, 3)]);
    expect(await storage.pendingCount(A.userId)).toBe(3);
    expect(await storage.pendingCount(B.userId)).toBe(0);
  });
});

/** Keychain whose reads of chosen keys fail a number of times (Keystore / Keychain errors). */
class FlakySecrets extends MemorySecretStore {
  failReads = new Map<string, number>();
  async get(key: string) {
    const left = this.failReads.get(key) ?? 0;
    if (left > 0) {
      this.failReads.set(key, left - 1);
      throw new Error("keystore busy");
    }
    return super.get(key);
  }
}

const keyNames = (secrets: MemorySecretStore) => [...secrets.values.keys()].filter((k) => k.startsWith(KEY_PREFIX));

describe("SqliteStorage, security review fixes (C-mobile-fix)", () => {
  it("CM-01 (PoC-1): a failed registry read at start orphans nothing; wipeAll leaves no key and no file", async () => {
    const driver = new MemorySqlDriver();
    const secrets = new FlakySecrets();
    const first = new SqliteStorage({ driver, secrets, random: nativeRandom });
    first.openSession(A.userId);
    await first.putOperations(A, [op(A, 1)]);

    // app restart; the first registry read fails once
    secrets.failReads.set(REGISTRY_KEY, 1);
    const next = new SqliteStorage({ driver, secrets, random: nativeRandom });
    await next.completePendingWipe();
    expect(driver.files.size).toBe(1); // nothing removed while the keychain did not answer
    next.openSession(A.userId);
    // the failure was not cached: the old scope (and its unsent change) is still found, no new sid is made
    expect((await next.loadOperations(A)).map((o) => o.seq)).toEqual([1]);
    await next.putOperations(A, [op(A, 2)]);
    expect(driver.files.size).toBe(1);
    expect(keyNames(secrets)).toHaveLength(1);

    await next.wipeAll();
    expect(keyNames(secrets)).toEqual([]);
    expect(driver.files.size).toBe(0);
    expect(secrets.values.size).toBe(0);
  });

  it("CM-01: while the registry does not answer, writes are refused and reads see an empty store", async () => {
    const driver = new MemorySqlDriver();
    const secrets = new FlakySecrets();
    const storage = new SqliteStorage({ driver, secrets, random: nativeRandom });
    storage.openSession(A.userId);
    secrets.failReads.set(REGISTRY_KEY, 2);
    await expect(storage.putOperations(A, [op(A, 1)])).rejects.toBeInstanceOf(StorageUnavailableError);
    expect(await storage.loadOperations(A)).toEqual([]);
    expect(secrets.values.has(REGISTRY_KEY)).toBe(false); // nothing was overwritten
    await storage.putOperations(A, [op(A, 1)]); // the next step reads again
    expect(await storage.loadOperations(A)).toHaveLength(1);
  });

  it("CM-01: wipeAll with an unreadable registry still removes every file and its key (driver file list)", async () => {
    const driver = new MemorySqlDriver();
    const secrets = new FlakySecrets();
    const storage = new SqliteStorage({ driver, secrets, random: nativeRandom });
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    await storage.putOperations(A2, [op(A2, 2)]);
    const fresh = new SqliteStorage({ driver, secrets, random: nativeRandom });
    secrets.failReads.set(REGISTRY_KEY, 5);
    await fresh.wipeAll();
    expect(driver.files.size).toBe(0);
    expect(keyNames(secrets)).toEqual([]);
    expect(secrets.values.has(REGISTRY_KEY)).toBe(false);
    expect(secrets.values.has(WIPE_KEY)).toBe(false);
  });

  it("CM-01: a corrupt registry value wipes everything (marker 'all' first), files the registry lost included", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    secrets.values.set(REGISTRY_KEY, "{not json");
    secrets.log = [];
    const next = new SqliteStorage({ driver, secrets, random: nativeRandom });
    await next.completePendingWipe();
    expect(secrets.log[0]).toBe(`set:${WIPE_KEY}`);
    expect(secrets.values.get(WIPE_KEY)).toBeUndefined();
    expect(driver.files.size).toBe(0);
    expect(keyNames(secrets)).toEqual([]);
    expect(secrets.values.has(REGISTRY_KEY)).toBe(false);
  });

  it("CM-01: at start a file the registry does not know is removed with its key; known files stay", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    const orphanSid = "ab".repeat(16);
    await driver.open(fileOf(orphanSid));
    await secrets.set(KEY_PREFIX + orphanSid, "00".repeat(32));
    await driver.open("other-app.db"); // not ours: never touched
    const next = new SqliteStorage({ driver, secrets, random: nativeRandom });
    await next.completePendingWipe();
    expect(driver.files.size).toBe(2);
    expect(driver.files.has(fileOf(orphanSid))).toBe(false);
    expect(driver.files.has("other-app.db")).toBe(true);
    expect(secrets.values.has(KEY_PREFIX + orphanSid)).toBe(false);
    next.openSession(A.userId);
    expect(await next.loadOperations(A)).toHaveLength(1);
  });

  it("CM-12: wipeScope writes the marker first; killed before the key went, the next start finishes it", async () => {
    const { driver, secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    await storage.putOperations(A2, [op(A2, 2)]);
    const start = secrets.log.length;
    secrets.failAt = start + 2; // 1: marker, 2: key delete -> killed
    await expect(storage.wipeScope(A)).rejects.toThrow("killed");
    secrets.failAt = null;
    expect(secrets.log[start]).toBe(`set:${WIPE_KEY}`);
    expect(secrets.values.get(WIPE_KEY)).toMatch(/^scope:[0-9a-f]{32}$/);

    const next = new SqliteStorage({ driver, secrets, random: nativeRandom });
    const report = await next.completePendingWipe();
    expect(report.wiped).toEqual([A]);
    expect(await next.listScopes()).toEqual([A2]);
    expect(driver.files.size).toBe(1);
    expect(secrets.values.has(WIPE_KEY)).toBe(false);
  });

  it("a failed wipe's marker is never replaced by a narrower one", async () => {
    const { secrets, storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    await storage.putOperations(A2, [op(A2, 2)]);
    secrets.failAt = secrets.log.length + 2;
    await expect(storage.wipeUser(A.userId)).rejects.toThrow("killed");
    secrets.failAt = null;
    storage.openSession(A.userId);
    await storage.wipeScope(A2);
    expect(secrets.values.get(WIPE_KEY)).toBe("all"); // the user wipe is still pending
  });

  it("CM-03: only the user of the open session reads", async () => {
    const { storage } = setup();
    storage.openSession(A.userId);
    await storage.putOperations(A, [op(A, 1)]);
    await storage.putRecords(A, [{ id: "rec-1", entityType: "item", data: { text: "a" } }]);
    storage.openSession(B.userId);
    expect(await storage.loadOperations(A)).toEqual([]);
    expect(await storage.listRecords(A)).toEqual([]);
    storage.closeSession();
    expect(await storage.getMeta(A, "x")).toBeUndefined();
    storage.openSession(A.userId);
    expect(await storage.loadOperations(A)).toHaveLength(1);
  });
});
