// Durable, encrypted StoragePort of @mydashboard/sync-core for the web (SR-C33/C34, variant A).
//
// Two databases, so that a wipe can remove the keys FIRST and the ciphertext afterwards (SR-C34):
//   mydashboard-offline-keys  store "keys":   { scope, userId, instanceId, key: CryptoKey (non-extractable) }
//                                             + consent rows { scope: "trust\0<userId>", kind: "trust" } (S05)
//   mydashboard-offline       stores "ops", "records", "meta": { k, scope, id, iv, ct }
// Plaintext on disk: only technical identifiers (scope = "userId|instanceId", record/op id). Every value
// is sealed with AAD = "store|id|userId|instanceId": a record copied to another id, store or scope fails
// to decrypt and is dropped.
//
// Sessions (S01, N1, N6, N7): writes are accepted only inside a session that the app opens at sign-in
// (openSession(userId), offlineData.onSignedIn) and only for that user. A session is closed by:
//   - a wipe in THIS tab (wipeScope closes the scope, wipeAll closes everything);
//   - a wipe in ANY tab: the shared wipe epoch in localStorage (offlineData) records when everything or a scope
//     was last wiped; a write is refused when that happened after the session was opened (checked synchronously
//     before every write and before a key is created);
//   - a versionchange (another tab deletes the databases): the connection AND the session close, on purpose.
// A write that was already running when the wipe started is dropped (generation check right before the
// transaction). Reads of a closed store return nothing and never re-create deleted databases.
// `maintenance(fn)` gives the wipe code a handle (F2) that may only delete, read, update meta of scopes that
// still have a key (keep_queue) and remove consent, while sessions are closed. F1: an unreadable, missing or
// rolled-back epoch closes the session; the browser closing the connection (site data cleared) does too.
import { ScopeClosedError, scopeKey } from "@mydashboard/sync-core";
import { aadFor, generateScopeKey, openJson, sealJson } from "./cryptoBox";
import { deleteDatabase, openDatabase, requestToPromise, transact } from "./idb";

export const KEYS_DB = "mydashboard-offline-keys";
export const DATA_DB = "mydashboard-offline";
const DATA_STORES = ["ops", "records", "meta"];
const CONSENT_PREFIX = "trust\u0000";

function parseScope(entry) {
  return { userId: entry.userId, instanceId: entry.instanceId };
}

export class EncryptedIdbStorage {
  /**
   * @param {{ indexedDB: IDBFactory, crypto: Crypto, epoch?: { read(): { all: number, scopes: Record<string, number>, c: number } } }} deps
   *   `epoch`: the shared wipe epoch (offlineData). Without it (tests of the store alone) only this tab's state counts.
   */
  constructor({ indexedDB, crypto, epoch = null }) {
    this.factory = indexedDB;
    this.crypto = crypto;
    this.epoch = epoch;
    this.keys = new Map(); // scopeKey -> Promise<CryptoKey | null>
    this.creating = new Map(); // scopeKey -> Promise<CryptoKey> while a key is being created
    this.keysDb = null;
    this.dataDb = null;
    // undefined = never opened; null = closed; { userId, at } = open session. With a shared epoch (offlineData)
    // "never opened" is closed too (F1): only openSession at sign-in allows writes.
    this.session = undefined;
    this.closedAll = false; // wipeAll in this tab
    this.closedScopes = new Set(); // scopeKeys wiped by wipeScope in this tab
    this.generation = 0; // bumped by wipeAll, closeSession, maintenance
    this.scopeGenerations = new Map(); // scopeKey -> bumped by wipeScope
    this.capabilities = new Set(); // F2: live maintenance handles
  }

  // ── sessions (S01, N1, N6, N7, F1) ───────────────────────────────

  epochNow() {
    return this.epoch?.read?.() ?? null;
  }

  /**
   * A new session of `userId` (sign-in). Everything wiped before this moment may be written again.
   * F1: an unreadable (strict) or missing epoch opens nothing: the tab stays in memory-only mode.
   * @returns {boolean} whether the session is open
   */
  openSession(userId) {
    this.generation += 1;
    this.keys.clear();
    let at = 0;
    if (this.epoch) {
      const epoch = this.epochNow();
      if (!epoch || epoch.strict || !(epoch.c >= 1)) {
        this.session = null;
        return false;
      }
      at = epoch.c;
    }
    this.session = { userId, at };
    this.closedAll = false;
    this.closedScopes.clear();
    return true;
  }

  /**
   * G5: this tab itself folded scope wipes into `all` (epoch overflow). If its session was open under the
   * previous epoch it saw every one of them: those scopes close here for good and the session moves to `next.c`.
   * A session that was already closed stays closed.
   * @param {{ c: number, all: number, strict?: boolean }} previous
   * @param {{ c: number }} next
   * @param {{ sk: string, at: number }[]} wiped scope wipes known to the previous epoch, plus the new one
   */
  rebaseSession(previous, next, wiped) {
    if (!this.session || this.closedAll || !previous || previous.strict) return;
    const at = this.session.at;
    if (!(previous.c >= at && previous.all <= at)) return;
    for (const entry of wiped) if (entry.at > at) this.closedScopes.add(entry.sk);
    this.session = { userId: this.session.userId, at: next.c };
  }

  /** No more writes until the next openSession (sign-out, wipe seen in another tab, versionchange). */
  closeSession() {
    this.session = null;
    this.generation += 1;
    this.keys.clear();
  }

  /**
   * F2: the wipe code gets a HANDLE that may only delete, read, update meta of a scope that already has a key
   * (keep_queue: queueKeptSince) and manage the consent record. It cannot write records or operations, cannot
   * create keys, and dies when `fn` returns. Ordinary calls on the store keep every session rule meanwhile.
   * @template T
   * @param {(handle: object) => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async maintenance(fn) {
    const cap = Object.freeze({});
    this.capabilities.add(cap);
    this.generation += 1;
    const refuse = () => Promise.reject(new ScopeClosedError());
    const handle = Object.freeze({
      listScopes: () => this.listScopes(cap),
      loadOperations: (scope) => this.readRows("ops", scope, cap),
      listRecords: (scope) => this.readRows("records", scope, cap),
      getMeta: (scope, key) => this.readRow("meta", scope, key, cap),
      setMeta: (scope, key, value) => this.putRows("meta", scope, [[key, value === undefined ? null : value]], cap),
      deleteMeta: (scope, key) => this.deleteIds("meta", scope, [key], cap),
      deleteOperations: (scope, ids) => this.deleteIds("ops", scope, ids, cap),
      deleteRecords: (scope, ids) => this.deleteIds("records", scope, ids, cap),
      clearRecords: (scope) => this.deleteScopeRows(["records"], scope, cap),
      wipeScope: (scope) => this.wipeScope(scope),
      putOperations: refuse,
      putRecords: refuse,
      hasConsent: (userId) => this.hasConsent(userId, cap),
      deleteConsent: (userId) => this.deleteConsent(userId, cap),
    });
    try {
      return await fn(handle);
    } finally {
      this.capabilities.delete(cap);
      this.generation += 1;
    }
  }

  elevated(cap) {
    return cap !== undefined && cap !== null && this.capabilities.has(cap);
  }

  /** May this tab open (and so possibly create) the databases? */
  mayOpen(cap) {
    if (this.closedAll) return false; // deleted in this tab: never re-create them before a new session
    if (this.elevated(cap)) return true;
    if (this.session === null) return false;
    if (this.session === undefined) return !this.epoch;
    return this.epochAllowsSession();
  }

  /** F1: the epoch moved back (key removed, rolled back) or is unreadable: the session counts as wiped. */
  epochAllowsSession() {
    if (!this.epoch) return true;
    const epoch = this.epochNow();
    if (!epoch || epoch.strict || !this.session) return false;
    const at = this.session.at;
    return epoch.c >= at && epoch.all <= at;
  }

  epochAllows(scope) {
    if (!this.epoch) return true;
    if (!this.epochAllowsSession()) return false;
    const epoch = this.epochNow();
    return (epoch.scopes?.[scopeKey(scope)] ?? 0) <= this.session.at;
  }

  writable(scope) {
    if (this.session === null || this.closedAll) return false;
    if (this.session === undefined) return !this.epoch;
    if (this.session.userId !== scope.userId) return false;
    if (this.closedScopes.has(scopeKey(scope))) return false;
    return this.epochAllows(scope);
  }

  writeToken(scope) {
    return `${this.generation}:${this.scopeGenerations.get(scopeKey(scope)) ?? 0}`;
  }

  /** Throws ScopeClosedError when the scope is closed or was wiped since `token` was taken. */
  assertWritable(scope, token, cap) {
    if (cap !== undefined) {
      if (!this.elevated(cap) || this.closedAll) throw new ScopeClosedError();
      return;
    }
    if (!this.writable(scope) || (token !== undefined && token !== this.writeToken(scope))) throw new ScopeClosedError();
  }

  /** N6 / F1: another tab deletes the databases, or the browser closed the connection (site data cleared). */
  onVersionChange() {
    this.keysDb = null;
    this.dataDb = null;
    this.closeSession();
  }

  // ── connections ──────────────────────────────────────────────────

  async openKeys() {
    if (!this.keysDb) {
      this.keysDb = openDatabase(
        this.factory,
        KEYS_DB,
        1,
        (db) => {
          if (!db.objectStoreNames.contains("keys")) db.createObjectStore("keys", { keyPath: "scope" });
        },
        () => this.onVersionChange(),
      );
      this.keysDb.catch(() => {
        this.keysDb = null;
      });
    }
    return this.keysDb;
  }

  async openData() {
    if (!this.dataDb) {
      this.dataDb = openDatabase(
        this.factory,
        DATA_DB,
        1,
        (db) => {
          DATA_STORES.forEach((name) => {
            if (!db.objectStoreNames.contains(name)) {
              const store = db.createObjectStore(name, { keyPath: "k" });
              store.createIndex("scope", "scope");
            }
          });
        },
        () => this.onVersionChange(),
      );
      this.dataDb.catch(() => {
        this.dataDb = null;
      });
    }
    return this.dataDb;
  }

  // ── consent "this is my device" (S05) ────────────────────────────

  /** May consent of `userId` be written/removed: its own open session, or a maintenance handle. */
  consentAllowed(userId, cap) {
    if (this.closedAll) return false;
    if (this.elevated(cap)) return true;
    return Boolean(this.session) && this.session.userId === userId && this.epochAllowsSession();
  }

  /** Written only by offlineData.enableTrustedDevice (the UI path). Lives next to the keys: wipeAll removes it. */
  async putConsent(userId) {
    if (!this.consentAllowed(userId)) throw new ScopeClosedError();
    const token = this.generation;
    const db = await this.openKeys();
    await transact(db, ["keys"], "readwrite", ({ keys }) => {
      if (token !== this.generation || !this.consentAllowed(userId)) throw new ScopeClosedError();
      return requestToPromise(keys.put({ scope: CONSENT_PREFIX + userId, kind: "trust", userId, createdAt: Date.now() }));
    });
  }

  async hasConsent(userId, cap) {
    if (!this.mayOpen(cap)) return false;
    const db = await this.openKeys();
    const row = await transact(db, ["keys"], "readonly", ({ keys }) => requestToPromise(keys.get(CONSENT_PREFIX + userId)));
    return row?.kind === "trust" && row.userId === userId;
  }

  async deleteConsent(userId, cap) {
    if (!this.consentAllowed(userId, cap) && !this.elevated(cap)) return;
    if (this.closedAll) return;
    const db = await this.openKeys();
    await transact(db, ["keys"], "readwrite", ({ keys }) => requestToPromise(keys.delete(CONSENT_PREFIX + userId)));
  }

  // ── keys ─────────────────────────────────────────────────────────

  loadKey(sk) {
    return this.openKeys()
      .then((db) => transact(db, ["keys"], "readonly", ({ keys }) => requestToPromise(keys.get(sk))))
      .then((entry) => entry?.key ?? null);
  }

  /**
   * The scope's key; with `create`, a new non-extractable key is generated and stored on first use.
   * A maintenance handle (`cap`) reads existing keys only, never creates one (F2).
   */
  key(scope, create, cap) {
    const sk = scopeKey(scope);
    if (cap !== undefined) {
      if (create || !this.elevated(cap) || this.closedAll) return create ? Promise.reject(new ScopeClosedError()) : Promise.resolve(null);
      return this.keys.get(sk) ?? this.loadKey(sk);
    }
    if (!this.writable(scope)) return create ? Promise.reject(new ScopeClosedError()) : Promise.resolve(null);
    if (!this.keys.has(sk)) {
      const loading = this.loadKey(sk);
      this.keys.set(sk, loading);
      loading.catch(() => this.keys.delete(sk));
    }
    const current = this.keys.get(sk);
    return create ? current.then((key) => key ?? this.createKey(scope)) : current;
  }

  /** One key per scope: concurrent callers share the creation; a key written meanwhile by another tab wins. */
  createKey(scope) {
    const sk = scopeKey(scope);
    if (this.creating.has(sk)) return this.creating.get(sk);
    const token = this.writeToken(scope);
    const creating = (async () => {
      const fresh = await generateScopeKey(this.crypto.subtle); // async: before the transaction
      this.assertWritable(scope, token);
      const db = await this.openKeys();
      this.assertWritable(scope, token);
      const key = await transact(db, ["keys"], "readwrite", async ({ keys }) => {
        const existing = await requestToPromise(keys.get(sk));
        this.assertWritable(scope, token); // a wipe between the get and the put aborts the transaction
        if (existing?.key) return existing.key;
        await requestToPromise(keys.put({ scope: sk, userId: scope.userId, instanceId: scope.instanceId, key: fresh, createdAt: Date.now() }));
        return fresh;
      });
      this.assertWritable(scope, token);
      this.keys.set(sk, Promise.resolve(key));
      return key;
    })().finally(() => this.creating.delete(sk));
    this.creating.set(sk, creating);
    return creating;
  }

  // ── sealed rows ──────────────────────────────────────────────────

  async sealWith(key, store, scope, id, value) {
    const { iv, ct } = await sealJson(this.crypto, key, aadFor(store, id, scope), value);
    return { k: `${scopeKey(scope)}\u0000${id}`, scope: scopeKey(scope), id, iv, ct };
  }

  /**
   * F2: with a maintenance handle only `meta` of a scope that already has a key may be written (keep_queue).
   */
  async putRows(store, scope, entries, cap) {
    if (!entries.length) return;
    if (cap !== undefined && store !== "meta") throw new ScopeClosedError();
    const token = this.writeToken(scope);
    this.assertWritable(scope, token, cap);
    const key = await this.key(scope, cap === undefined, cap);
    if (!key) throw new ScopeClosedError(); // handle: no key = wiped scope, nothing to update
    const rows = await Promise.all(entries.map(([id, value]) => this.sealWith(key, store, scope, id, value))); // encrypt BEFORE the transaction
    this.assertWritable(scope, token, cap);
    const db = await this.openData();
    this.assertWritable(scope, token, cap);
    await transact(db, [store], "readwrite", (stores) => {
      this.assertWritable(scope, token, cap); // last synchronous check before the rows are queued
      return Promise.all(rows.map((row) => requestToPromise(stores[store].put(row))));
    });
  }

  /**
   * O-2: moves a scope from memory into this store in ONE transaction over ops, records and meta (the key is
   * created first, in its own database). Only inside the user's open session.
   */
  async importScope(scope, { ops = [], records = [], meta = [] }) {
    const token = this.writeToken(scope);
    this.assertWritable(scope, token);
    const key = await this.key(scope, true);
    const sealed = {
      ops: await Promise.all(ops.map((op) => this.sealWith(key, "ops", scope, op.opId, op))),
      records: await Promise.all(records.map((record) => this.sealWith(key, "records", scope, record.id, record))),
      meta: await Promise.all(meta.map(([name, value]) => this.sealWith(key, "meta", scope, name, value === undefined ? null : value))),
    };
    this.assertWritable(scope, token);
    const db = await this.openData();
    this.assertWritable(scope, token);
    await transact(db, DATA_STORES, "readwrite", (stores) => {
      this.assertWritable(scope, token);
      return Promise.all(DATA_STORES.flatMap((name) => sealed[name].map((row) => requestToPromise(stores[name].put(row)))));
    });
  }

  async readRows(store, scope, cap) {
    const key = await this.key(scope, false, cap);
    if (!key) return []; // no key = nothing readable (also after crypto-shredding)
    const db = await this.openData();
    const rows = await transact(db, [store], "readonly", (stores) => requestToPromise(stores[store].index("scope").getAll(scopeKey(scope))));
    const values = [];
    const broken = [];
    for (const row of rows ?? []) {
      try {
        values.push(await openJson(this.crypto, key, aadFor(store, row.id, scope), row));
      } catch {
        broken.push(row.k); // moved, tampered or sealed with a shredded key
      }
    }
    if (broken.length) await this.deleteKeys(store, broken);
    return values;
  }

  async readRow(store, scope, id, cap) {
    const key = await this.key(scope, false, cap);
    if (!key) return undefined;
    const db = await this.openData();
    const row = await transact(db, [store], "readonly", (stores) => requestToPromise(stores[store].get(`${scopeKey(scope)}\u0000${id}`)));
    if (!row) return undefined;
    try {
      return await openJson(this.crypto, key, aadFor(store, id, scope), row);
    } catch {
      await this.deleteKeys(store, [row.k]);
      return undefined;
    }
  }

  async deleteKeys(store, keys) {
    if (!keys.length || this.closedAll) return;
    const db = await this.openData();
    await transact(db, [store], "readwrite", (stores) => Promise.all(keys.map((k) => requestToPromise(stores[store].delete(k)))));
  }

  async deleteIds(store, scope, ids, cap) {
    if (!this.elevated(cap) && !this.writable(scope)) return; // wiped: nothing left to delete, no database re-created
    await this.deleteKeys(store, ids.map((id) => `${scopeKey(scope)}\u0000${id}`));
  }

  /** `cap` = maintenance handle, or `true` from wipeScope itself. */
  async deleteScopeRows(stores, scope, cap) {
    if (cap !== true && !this.elevated(cap) && !this.writable(scope)) return;
    if (this.closedAll) return;
    const db = await this.openData();
    await transact(db, stores, "readwrite", async (handles) => {
      for (const name of stores) {
        const keys = await requestToPromise(handles[name].index("scope").getAllKeys(scopeKey(scope)));
        await Promise.all(keys.map((k) => requestToPromise(handles[name].delete(k))));
      }
    });
  }

  // ── StoragePort ─────────────────────────────────────────────────

  async loadOperations(scope) {
    return this.readRows("ops", scope);
  }

  async putOperations(scope, ops) {
    await this.putRows("ops", scope, ops.map((op) => [op.opId, op]));
  }

  async deleteOperations(scope, opIds) {
    await this.deleteIds("ops", scope, opIds);
  }

  async getMeta(scope, key) {
    return this.readRow("meta", scope, key);
  }

  async setMeta(scope, key, value) {
    await this.putRows("meta", scope, [[key, value === undefined ? null : value]]);
  }

  async deleteMeta(scope, key) {
    await this.deleteIds("meta", scope, [key]);
  }

  async putRecords(scope, records) {
    await this.putRows("records", scope, records.map((record) => [record.id, record]));
  }

  async deleteRecords(scope, ids) {
    await this.deleteIds("records", scope, ids);
  }

  async listRecords(scope) {
    return this.readRows("records", scope);
  }

  async clearRecords(scope) {
    await this.deleteScopeRows(["records"], scope);
  }

  /** Crypto-shredding first (key gone, committed), then the ciphertext. */
  async wipeScope(scope) {
    const sk = scopeKey(scope);
    const deleted = this.closedAll; // its databases are already gone: do not re-create them
    this.closedScopes.add(sk); // S01: closed until a new session opens it
    this.scopeGenerations.set(sk, (this.scopeGenerations.get(sk) ?? 0) + 1);
    this.keys.set(sk, Promise.resolve(null));
    if (deleted) return;
    const keysDb = await this.openKeys();
    await transact(keysDb, ["keys"], "readwrite", ({ keys }) => requestToPromise(keys.delete(sk)));
    this.keys.delete(sk);
    await this.deleteScopeRows(DATA_STORES, scope, true);
  }

  /** Scopes with a key. A maintenance handle sees every scope on disk; a session only its writable ones. */
  async listScopes(cap) {
    if (!this.mayOpen(cap)) return []; // closed: do not re-create the database
    const db = await this.openKeys();
    const entries = await transact(db, ["keys"], "readonly", ({ keys }) => requestToPromise(keys.getAll()));
    const scopes = (entries ?? []).filter((entry) => entry.kind !== "trust" && entry.key).map(parseScope);
    return this.elevated(cap) ? scopes : scopes.filter((scope) => this.writable(scope));
  }

  /** Everything of this origin's offline store: key database first, then the data database. */
  async wipeAll() {
    this.closedAll = true; // S01: synchronously, before the first await
    this.generation += 1;
    this.keys.clear();
    await this.close();
    await deleteDatabase(this.factory, KEYS_DB);
    await deleteDatabase(this.factory, DATA_DB);
  }

  async close() {
    const dbs = await Promise.all([this.keysDb, this.dataDb].map((p) => (p ? p.catch(() => null) : null)));
    dbs.forEach((db) => db?.close?.());
    this.keysDb = null;
    this.dataDb = null;
  }
}
