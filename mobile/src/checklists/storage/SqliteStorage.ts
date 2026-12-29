// StoragePort of @mydashboard/sync-core on the phone: one SQLite file per (user, instance), every value sealed with
// AES-256-GCM (crypto.ts) under a random per-scope key kept in the OS keychain (SR-C39).
//
// Layout (nothing here names a user or an instance):
// - keychain `md_cl_scopes`: registry [{ sid, userId, instanceId }]; `md_cl_key_<sid>`: the scope key (hex);
//   `md_cl_wipe`: a wipe that started and did not finish ("all" | "user:<id>" | "others:<id>" | "scope:<sid>").
// - file `cl-<sid>.db` with tables ops / records / meta (id + sealed blob); the driver lists the files it made,
//   so files the registry lost are still removed at start and by a full wipe (CM-01).
//
// Rules:
// - Writes only for the user of the open session (opened at sign-in after other users were wiped), and never
//   into a scope wiped during this session (ScopeClosedError, like the web store, S01/N7).
// - Wipe order (crypto-shredding first): delete the key, then the file, then the registry entry. A registry
//   entry without a key is a wipe that was interrupted and is finished at the next start.
// - A user or full wipe writes `md_cl_wipe` before its first step; start() finishes it.
// - A value that does not open (wrong key, moved row, tampering) is skipped, never trusted.
import { ScopeClosedError, scopeKey, type LocalRecord, type QueuedOperation, type RandomPort, type Scope, type StoragePort } from "@mydashboard/sync-core";
import { aadFor, fromHex, generateKey, openJson, sealJson, toHex, type StoreName } from "./crypto";
import type { ScopeDb, SecretStore, SqlDriver } from "./driver";

export const REGISTRY_KEY = "md_cl_scopes";
export const KEY_PREFIX = "md_cl_key_";
export const WIPE_KEY = "md_cl_wipe";
export const fileOf = (sid: string) => `cl-${sid}.db`;

interface Entry {
  sid: string;
  userId: string;
  instanceId: string;
}

export interface WipeReport {
  wiped: Scope[];
  lostChanges: number;
}

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SID_RE = /^[0-9a-f]{32}$/;
const FILE_RE = /^cl-([0-9a-f]{32})\.db$/;

/** The keychain did not answer: writes are refused, reads see an empty store, the next step tries again (CM-01). */
export class StorageUnavailableError extends Error {
  constructor() {
    super("The offline checklist storage is not available right now");
    this.name = "StorageUnavailableError";
  }
}

function validEntry(value: unknown): value is Entry {
  const e = value as Entry;
  return Boolean(e) && SID_RE.test(e.sid) && typeof e.userId === "string" && ID_RE.test(e.userId) && typeof e.instanceId === "string" && ID_RE.test(e.instanceId);
}

export interface SqliteStorageOptions {
  driver: SqlDriver;
  secrets: SecretStore;
  random: RandomPort;
}

export class SqliteStorage implements StoragePort {
  private readonly driver: SqlDriver;
  private readonly secrets: SecretStore;
  private readonly random: RandomPort;
  private sessionUser: string | null = null;
  /** Scopes wiped during this session: closed until the next sign-in (N7). */
  private readonly closed = new Set<string>();
  private registry: Entry[] | null = null;
  /** A wipe marker is in the keychain (a wipe failed or was interrupted): narrower markers must not replace it. */
  private markerLeft = false;
  private readonly dbs = new Map<string, Promise<ScopeDb>>();
  private readonly keys = new Map<string, Uint8Array>();
  /** Decrypted records of opened scopes (RAM only), so a re-render does not decrypt 600 items again. */
  private readonly recordCache = new Map<string, Map<string, LocalRecord>>();
  /** One storage step at a time (simple and enough for one process). */
  private tail: Promise<unknown> = Promise.resolve();

  constructor({ driver, secrets, random }: SqliteStorageOptions) {
    this.driver = driver;
    this.secrets = secrets;
    this.random = random;
  }

  private exclusive<T>(step: () => Promise<T>): Promise<T> {
    const run = this.tail.then(step);
    this.tail = run.catch(() => undefined);
    return run;
  }

  // ── session ─────────────────────────────────────────────────────────

  /** Sign-in: writes are accepted for this user from now on (closed scopes open again). */
  openSession(userId: string): void {
    this.sessionUser = userId;
    this.closed.clear();
  }

  /** Sign-out / forced logout: no more writes for anybody. */
  closeSession(): void {
    this.sessionUser = null;
  }

  get sessionUserId(): string | null {
    return this.sessionUser;
  }

  private assertWritable(scope: Scope): void {
    if (!this.sessionUser || scope.userId !== this.sessionUser || this.closed.has(scopeKey(scope))) throw new ScopeClosedError();
  }

  // ── registry and keys ───────────────────────────────────────────────

  /**
   * CM-01: a failed keychain read is never cached as "no scopes" (that would let the next write overwrite the
   * registry and orphan the old key and file): it throws and the next step reads again. A value that is not a
   * registry is corrupt: everything is wiped (marker "all" first), files found through the driver included.
   */
  private async loadRegistry(): Promise<Entry[]> {
    if (this.registry) return this.registry;
    let raw: string | null;
    try {
      raw = await this.secrets.get(REGISTRY_KEY);
    } catch {
      throw new StorageUnavailableError();
    }
    let parsed: unknown = [];
    if (raw !== null) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = undefined;
      }
    }
    if (!Array.isArray(parsed)) {
      await this.wipeCorruptRegistry();
      return [];
    }
    const list = parsed.filter(validEntry); // invalid entries are dropped; their files are swept at start
    this.registry = list;
    return list;
  }

  private async wipeCorruptRegistry(): Promise<void> {
    await this.secrets.set(WIPE_KEY, "all");
    this.markerLeft = true;
    this.sessionUser = null;
    this.registry = [];
    await this.sweep(new Set());
    await this.secrets.delete(REGISTRY_KEY);
    await this.secrets.delete(WIPE_KEY);
    this.markerLeft = false;
  }

  /** Registry or nothing: a read step while the keychain does not answer sees an empty store. */
  private async registryOrEmpty(): Promise<Entry[]> {
    try {
      return await this.loadRegistry();
    } catch (error) {
      if (error instanceof StorageUnavailableError) return [];
      throw error;
    }
  }

  private async saveRegistry(list: Entry[]): Promise<void> {
    if (list.length) await this.secrets.set(REGISTRY_KEY, JSON.stringify(list));
    else await this.secrets.delete(REGISTRY_KEY);
    this.registry = list;
  }

  private async entryOf(scope: Scope): Promise<Entry | null> {
    return (await this.loadRegistry()).find((e) => e.userId === scope.userId && e.instanceId === scope.instanceId) ?? null;
  }

  /**
   * Registry entry first, then the file (listed by the driver), then the key: an interrupted creation looks like
   * an interrupted wipe, and a key never exists without a file the start-up sweep can find.
   */
  private async ensureEntry(scope: Scope): Promise<Entry> {
    const existing = await this.entryOf(scope);
    if (existing) return existing;
    if (!ID_RE.test(scope.userId) || !ID_RE.test(scope.instanceId)) throw new Error("Invalid scope");
    const entry: Entry = { sid: toHex(this.random.getRandomValues(new Uint8Array(16))), userId: scope.userId, instanceId: scope.instanceId };
    await this.saveRegistry([...(await this.loadRegistry()), entry]);
    await this.dbOf(entry);
    const key = generateKey(this.random);
    await this.secrets.set(KEY_PREFIX + entry.sid, toHex(key));
    this.keys.set(entry.sid, key);
    return entry;
  }

  private async keyOf(entry: Entry): Promise<Uint8Array | null> {
    const cached = this.keys.get(entry.sid);
    if (cached) return cached;
    const hex = await this.secrets.get(KEY_PREFIX + entry.sid);
    if (!hex) return null;
    try {
      const key = fromHex(hex);
      if (key.length !== 32) return null;
      this.keys.set(entry.sid, key);
      return key;
    } catch {
      return null;
    }
  }

  private dbOf(entry: Entry): Promise<ScopeDb> {
    let db = this.dbs.get(entry.sid);
    if (!db) {
      db = this.driver.open(fileOf(entry.sid));
      db.catch(() => this.dbs.delete(entry.sid));
      this.dbs.set(entry.sid, db);
    }
    return db;
  }

  /** Readable scope: entry + key + open file, or null (nothing stored / key gone). */
  private async readable(scope: Scope): Promise<{ entry: Entry; key: Uint8Array; db: ScopeDb } | null> {
    // CM-03: the store defends itself: only the user of the open session reads (not only the UI's scope)
    if (!this.sessionUser || scope.userId !== this.sessionUser) return null;
    const entry = (await this.registryOrEmpty()).find((e) => e.userId === scope.userId && e.instanceId === scope.instanceId);
    if (!entry) return null;
    const key = await this.keyOf(entry);
    if (!key) return null;
    return { entry, key, db: await this.dbOf(entry) };
  }

  private async writable(scope: Scope): Promise<{ entry: Entry; key: Uint8Array; db: ScopeDb }> {
    this.assertWritable(scope);
    const entry = await this.ensureEntry(scope);
    const key = await this.keyOf(entry);
    if (!key) throw new ScopeClosedError(); // the key went (wipe in progress): never re-create silently
    return { entry, key, db: await this.dbOf(entry) };
  }

  private seal(scope: Scope, key: Uint8Array, store: StoreName, id: string, value: unknown): string {
    return sealJson(key, aadFor(store, id, scope), value, this.random);
  }

  private open<T>(scope: Scope, key: Uint8Array, store: StoreName, id: string, blob: string): T | undefined {
    try {
      return openJson(key, aadFor(store, id, scope), blob) as T;
    } catch {
      return undefined; // tampered, moved or foreign row
    }
  }

  // ── StoragePort ─────────────────────────────────────────────────────

  loadOperations(scope: Scope): Promise<QueuedOperation[]> {
    return this.exclusive(async () => {
      const s = await this.readable(scope);
      if (!s) return [];
      const out: QueuedOperation[] = [];
      for (const row of await s.db.all("ops")) {
        const op = this.open<QueuedOperation>(scope, s.key, "ops", row.id, row.blob);
        if (op && op.opId === row.id) out.push(op);
      }
      return out;
    });
  }

  putOperations(scope: Scope, ops: QueuedOperation[]): Promise<void> {
    return this.exclusive(async () => {
      const s = await this.writable(scope);
      await s.db.put(
        "ops",
        ops.map((op) => ({ id: op.opId, sort: op.seq, blob: this.seal(scope, s.key, "ops", op.opId, op) })),
      );
    });
  }

  deleteOperations(scope: Scope, opIds: string[]): Promise<void> {
    return this.exclusive(async () => {
      this.assertWritable(scope);
      const s = await this.readable(scope);
      if (s) await s.db.remove("ops", opIds);
    });
  }

  getMeta<T = unknown>(scope: Scope, key: string): Promise<T | undefined> {
    return this.exclusive(async () => {
      const s = await this.readable(scope);
      if (!s) return undefined;
      const blob = await s.db.get("meta", key);
      if (blob === null) return undefined;
      const box = this.open<{ v: T }>(scope, s.key, "meta", key, blob);
      return box ? box.v : undefined;
    });
  }

  setMeta(scope: Scope, key: string, value: unknown): Promise<void> {
    return this.exclusive(async () => {
      const s = await this.writable(scope);
      await s.db.put("meta", [{ id: key, blob: this.seal(scope, s.key, "meta", key, { v: value === undefined ? null : value }) }]);
    });
  }

  deleteMeta(scope: Scope, key: string): Promise<void> {
    return this.exclusive(async () => {
      this.assertWritable(scope);
      const s = await this.readable(scope);
      if (s) await s.db.remove("meta", [key]);
    });
  }

  putRecords(scope: Scope, records: LocalRecord[]): Promise<void> {
    return this.exclusive(async () => {
      const s = await this.writable(scope);
      await s.db.put(
        "records",
        records.map((record) => ({ id: record.id, blob: this.seal(scope, s.key, "records", record.id, record) })),
      );
      const cache = this.recordCache.get(s.entry.sid);
      if (cache) records.forEach((record) => cache.set(record.id, JSON.parse(JSON.stringify(record))));
    });
  }

  deleteRecords(scope: Scope, ids: string[]): Promise<void> {
    return this.exclusive(async () => {
      this.assertWritable(scope);
      const s = await this.readable(scope);
      if (!s) return;
      await s.db.remove("records", ids);
      const cache = this.recordCache.get(s.entry.sid);
      if (cache) ids.forEach((id) => cache.delete(id));
    });
  }

  listRecords(scope: Scope): Promise<LocalRecord[]> {
    return this.exclusive(async () => {
      const s = await this.readable(scope);
      if (!s) return [];
      let cache = this.recordCache.get(s.entry.sid);
      if (!cache) {
        cache = new Map();
        for (const row of await s.db.all("records")) {
          const record = this.open<LocalRecord>(scope, s.key, "records", row.id, row.blob);
          if (record && record.id === row.id) cache.set(row.id, record);
        }
        this.recordCache.set(s.entry.sid, cache);
      }
      return [...cache.values()].map((record) => JSON.parse(JSON.stringify(record)) as LocalRecord);
    });
  }

  clearRecords(scope: Scope): Promise<void> {
    return this.exclusive(async () => {
      this.assertWritable(scope);
      const s = await this.readable(scope);
      if (!s) return;
      await s.db.clear("records");
      this.recordCache.delete(s.entry.sid);
    });
  }

  /** 403 of the instance / module lost: only this scope goes (CM-12: under a marker, like the other wipes). */
  wipeScope(scope: Scope): Promise<void> {
    return this.exclusive(async () => {
      this.closed.add(scopeKey(scope));
      const entry = await this.entryOf(scope);
      if (entry) await this.withMarker(`scope:${entry.sid}`, () => this.shred(entry));
    });
  }

  listScopes(): Promise<Scope[]> {
    return this.exclusive(async () => (await this.registryOrEmpty()).map((e) => ({ userId: e.userId, instanceId: e.instanceId })));
  }

  // ── wipes ───────────────────────────────────────────────────────────

  /**
   * Runs a wipe under the `md_cl_wipe` marker. A marker left by a wipe that failed earlier is never replaced by
   * a narrower one: the marker becomes "all" and stays until a full wipe (or the next start) finishes.
   */
  private async withMarker<T>(marker: string, step: () => Promise<T>): Promise<T> {
    const stacked = this.markerLeft;
    await this.secrets.set(WIPE_KEY, stacked ? "all" : marker);
    this.markerLeft = true;
    const result = await step(); // on error the marker stays and start-up finishes the wipe
    if (!stacked) {
      await this.secrets.delete(WIPE_KEY);
      this.markerLeft = false;
    }
    return result;
  }

  /** Key and file of a sid, without the registry (also for files the registry no longer knows). */
  private async shredSid(sid: string): Promise<void> {
    this.keys.get(sid)?.fill(0);
    this.keys.delete(sid);
    this.recordCache.delete(sid);
    await this.secrets.delete(KEY_PREFIX + sid);
    const db = this.dbs.get(sid);
    this.dbs.delete(sid);
    if (db) await db.then((d) => d.close()).catch(() => {});
    await this.driver.delete(fileOf(sid));
  }

  /** Key first (crypto-shredding), then the file, then the registry entry. */
  private async shred(entry: Entry): Promise<void> {
    await this.shredSid(entry.sid);
    await this.saveRegistry((await this.loadRegistry()).filter((e) => e.sid !== entry.sid));
  }

  /** CM-01: every checklist file the driver knows that is not in `keep` goes, with its key. */
  private async sweep(keep: Set<string>): Promise<void> {
    for (const name of await this.driver.list()) {
      const sid = FILE_RE.exec(name)?.[1];
      if (sid && !keep.has(sid)) await this.shredSid(sid);
    }
  }

  private async countOps(entry: Entry): Promise<number> {
    try {
      const key = await this.keyOf(entry);
      if (!key) return 0;
      return (await (await this.dbOf(entry)).all("ops")).length;
    } catch {
      return 0;
    }
  }

  private async wipeWhere(predicate: (e: Entry) => boolean): Promise<WipeReport> {
    const report: WipeReport = { wiped: [], lostChanges: 0 };
    for (const entry of (await this.loadRegistry()).filter(predicate)) {
      report.lostChanges += await this.countOps(entry);
      this.closed.add(scopeKey(entry));
      await this.shred(entry);
      report.wiped.push({ userId: entry.userId, instanceId: entry.instanceId });
    }
    return report;
  }

  /** Every scope in the registry, then every file the driver knows (even with an unreadable registry). */
  private async wipeEverything(): Promise<WipeReport> {
    let report: WipeReport = { wiped: [], lostChanges: 0 };
    try {
      report = await this.wipeWhere(() => true);
    } catch (error) {
      if (!(error instanceof StorageUnavailableError)) throw error;
    }
    await this.sweep(new Set());
    await this.secrets.delete(REGISTRY_KEY);
    this.registry = [];
    return report;
  }

  /** Every scope of `userId` (forced logout of a token client, SR-C36). The session closes first. */
  wipeUser(userId: string): Promise<WipeReport> {
    return this.exclusive(async () => {
      if (this.sessionUser === userId) this.sessionUser = null;
      return this.withMarker(`user:${userId}`, () => this.wipeWhere((e) => e.userId === userId));
    });
  }

  /** Every scope of everybody (explicit sign-out, unknown session). */
  wipeAll(): Promise<WipeReport> {
    return this.exclusive(async () => {
      this.sessionUser = null;
      await this.secrets.set(WIPE_KEY, "all");
      this.markerLeft = true;
      const report = await this.wipeEverything();
      await this.secrets.delete(WIPE_KEY); // "all" covers any marker left before
      this.markerLeft = false;
      return report;
    });
  }

  /** Other users' data goes before the first render of `userId` (SR-C35b). Errors reach the caller (CM-03). */
  wipeOtherUsers(userId: string): Promise<WipeReport> {
    return this.exclusive(() => this.withMarker(`others:${userId}`, () => this.wipeWhere((e) => e.userId !== userId)));
  }

  /**
   * Start-up: finishes a wipe interrupted by a crash or a kill, drops registry entries without a key
   * (interrupted wipe or creation) and removes files the registry does not know (CM-01). An unreadable marker
   * means "everything". With the keychain not answering nothing is removed and the marker stays for next time.
   */
  completePendingWipe(): Promise<WipeReport> {
    return this.exclusive(async () => {
      const report: WipeReport = { wiped: [], lostChanges: 0 };
      let marker: string | null = null;
      try {
        marker = await this.secrets.get(WIPE_KEY);
      } catch {
        marker = "all";
      }
      this.markerLeft = marker !== null;
      try {
        if (marker !== null) {
          this.sessionUser = null;
          const user = /^user:(.+)$/.exec(marker)?.[1];
          const others = /^others:(.+)$/.exec(marker)?.[1];
          const sid = /^scope:([0-9a-f]{32})$/.exec(marker)?.[1];
          const r = user
            ? await this.wipeWhere((e) => e.userId === user)
            : others
              ? await this.wipeWhere((e) => e.userId !== others)
              : sid
                ? await this.wipeWhere((e) => e.sid === sid)
                : await this.wipeEverything();
          report.wiped.push(...r.wiped);
          report.lostChanges += r.lostChanges;
          await this.secrets.delete(WIPE_KEY);
          this.markerLeft = false;
        }
        for (const entry of [...(await this.loadRegistry())]) {
          if (await this.keyOf(entry)) continue;
          await this.shred(entry);
          report.wiped.push({ userId: entry.userId, instanceId: entry.instanceId });
        }
        await this.sweep(new Set((await this.loadRegistry()).map((e) => e.sid)));
      } catch (error) {
        if (!(error instanceof StorageUnavailableError)) throw error;
      }
      return report;
    });
  }

  /** Unsent changes of a user (a number only, SR-C36). */
  pendingCount(userId: string): Promise<number> {
    return this.exclusive(async () => {
      let total = 0;
      for (const entry of (await this.registryOrEmpty()).filter((e) => e.userId === userId)) total += await this.countOps(entry);
      return total;
    });
  }
}
