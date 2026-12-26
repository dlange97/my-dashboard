// Local offline data of the web client: which store is used and when data is deleted.
//
// SR-C33: durable data (encrypted IndexedDB) ONLY after the user opted in to "this is my device"
//   (per user and browser profile, default off). Without it every scope lives in memory (MemoryStorage) and
//   disappears with the tab; IndexedDB is not even opened.
// SR-C36 (P5/D8): forced logout by refresh `code` -> sessionEndAction (sync-core, client type "web" or "token", G7).
// SR-C35: explicit logout and another user signing in wipe before anything renders; 403 instance wipes
//   that instance only; switching the instance deletes nothing.
// SR-C38: enforceRetention on start-up / sign-in: min(30 days, session TTL) without a successful sync.
//
// F7a-fix (review 2026-12-24):
// - S01: every wipe first stops the attached sync engines (attachSync), then deletes; the store refuses writes
//   into wiped scopes (EncryptedIdbStorage closed state).
// - S02: `refresh_missing` keeps the queue only at the known cookie expiry (refreshExpiresAt from login /
//   refresh, noteSession). Every wipe writes a "wipe in progress" marker SYNCHRONOUSLY (before any await);
//   an interrupted wipe (tab closed, crash) is finished by completePendingWipe() at the next start.
// - S03: logout and sign-in clean IndexedDB even without the localStorage marker (indexedDB.databases()
//   where available, the fixed database names otherwise; deleteDatabase never creates a database).
//
// F7b step 1 (re-review 2026-12-24):
// - N1: every wipe also bumps a shared WIPE EPOCH in localStorage, synchronously. The encrypted store of every
//   tab reads it before each write and before creating a key: a wipe in tab A closes tab B at once, without
//   waiting for the BroadcastChannel or the storage event. The storage event (handleStorageEvent) then stops
//   B's engines. The durable store accepts writes only in a session opened at sign-in (onSignedIn).
// - N3: the marker is bounded (32 tasks, 4 KB, duplicates merged); anything above collapses into "all", so the
//   start-up cost is constant.
// - S05: "this is my device" is a consent record next to the keys, written only by enableTrustedDevice (the
//   UI). A localStorage flag without the record (or the record without the flag) is a mismatch: everything
//   durable is shredded and the tab stays in memory-only mode. Explicit sign-out removes the consent.
import {
  MemoryStorage,
  ScopeClosedError,
  applySessionEnd,
  enforceRetention,
  pendingCount,
  scopeKey,
  sessionEndAction,
  wipeEverything,
  wipeOtherUsers,
  wipeScopeNow,
  MAX_OFFLINE_MS,
  DAY_MS,
} from "@mydashboard/sync-core";
import { DATA_DB, EncryptedIdbStorage, KEYS_DB } from "./encryptedStorage";
import { deleteDatabase } from "./idb";
import { IS_DESKTOP, nativeOfflineStorage } from "../platform";
import { createTokenOfflineData } from "./tokenOfflineData";

/** G7 / D1-07: the desktop app (build flag, or the dev server inside Tauri). Its offline data lives in Rust (D2). */
export const isDesktopApp = () => IS_DESKTOP || import.meta.env.VITE_PLATFORM === "desktop";

export const TRUSTED_DEVICE_PREFIX = "dashboard_trusted_device:";
/** Set once the durable store was created: without it IndexedDB is never opened (no empty databases). */
export const DURABLE_MARKER_KEY = "dashboard_offline_store";
export const SESSION_TTL_KEY = "dashboard_session_ttl_ms";
/** Absolute expiry of the refresh cookie (ms since epoch) from the last login / refresh response (S02). */
export const REFRESH_EXPIRES_KEY = "dashboard_refresh_expires_at";
/** JSON list of wipes that started and did not finish yet (S02). Unreadable = "wipe everything". */
export const WIPE_PENDING_KEY = "dashboard_offline_wipe_pending";
/** Shared wipe epoch (N1): { c: counter, all: c of the last full/user wipe, scopes: { scopeKey: c } }. */
export const WIPE_EPOCH_KEY = "dashboard_offline_wipe_epoch";
/** Every IndexedDB database of the offline layer starts with this (S03). */
export const OFFLINE_DB_PREFIX = "mydashboard-offline";
/** Shared session marker written by AuthContext (sign-in) and removed synchronously on every sign-out. */
export const SESSION_USER_KEY = "dashboard_user";
/**
 * Meta keys of the app that copy server data (the checklist "needs attention" list, F7b3-02). keep_queue removes
 * them with the copy of data: after a forced logout only the encrypted queue and its bookkeeping stay (C36).
 */
export const ATTENTION_META_KEY = "attention";
export const APP_SCOPE_META = Object.freeze([ATTENTION_META_KEY]);
/** F1: BroadcastChannel name and message of the fallback wipe signal. */
export const OFFLINE_CHANNEL = "mydashboard-offline";
export const WIPE_SIGNAL = "offline-wipe";
const APP_DATABASES = [KEYS_DB, DATA_DB];

/** N3: the marker never grows beyond this; above it (or above MAX_MARKER_CHARS) it means "wipe everything". */
export const MAX_PENDING_TASKS = 32;
export const MAX_MARKER_CHARS = 4096;
/** N1: scopes remembered in the epoch; above it the epoch closes everything (a bounded, strict fallback). */
export const MAX_EPOCH_SCOPES = 64;
const ALL = Object.freeze({ kind: "all" });
/** F1: the epoch never grows beyond this; above it (or unparsable) it is read as STRICT. */
export const MAX_EPOCH_CHARS = 4096;
/** Missing epoch key: c = 0 closes every open session (c < at); openSession refuses it. */
const MISSING_EPOCH = Object.freeze({ c: 0, all: 0, scopes: Object.freeze({}), missing: true });
/** Unreadable epoch: every session counts as wiped (fail closed). */
const STRICT_EPOCH = Object.freeze({ c: 0, all: Number.MAX_SAFE_INTEGER, scopes: Object.freeze({}), strict: true });
/** G7: "web" = cookie session in a browser (opt-in IndexedDB); "token" = desktop / mobile (no IndexedDB here). */
export const CLIENT_TYPES = Object.freeze(["web", "token"]);

const refuse = async () => {
  throw new ScopeClosedError();
};
/**
 * G3: the StoragePort of a trusted user while a wipe is unfinished. Reads see nothing, writes are refused
 * (ScopeClosedError), so a late engine write is never confirmed and then lost.
 */
const CLOSED_PORT = Object.freeze({
  loadOperations: async () => [],
  putOperations: refuse,
  deleteOperations: refuse,
  getMeta: async () => undefined,
  setMeta: refuse,
  deleteMeta: refuse,
  putRecords: refuse,
  deleteRecords: refuse,
  listRecords: async () => [],
  clearRecords: refuse,
  wipeScope: async () => {},
  listScopes: async () => [],
});

/**
 * @param {{ indexedDB?: IDBFactory, crypto?: Crypto, localStorage?: Storage, now?: () => number, clientType?: "web" | "token",
 *   channel?: { postMessage(message: unknown): void, addEventListener?(type: string, fn: (e: MessageEvent) => void): void } }} deps
 *   `channel`: BroadcastChannel for the fallback wipe signal of F1 (the singleton creates one).
 *   `clientType`: G7, "token" (desktop app) never touches IndexedDB and wipes on every refresh_missing.
 */
export function createOfflineData({ indexedDB, crypto, localStorage: ls, channel = null, clientType = "web", now = () => Date.now() }) {
  if (!CLIENT_TYPES.includes(clientType)) throw new Error(`Unknown client type: ${clientType}`);
  // G7: a token client (desktop app) keeps its durable store outside the browser (D2): no IndexedDB here at all.
  if (clientType !== "web") indexedDB = undefined;
  const memory = new MemoryStorage();
  const durableSupported = Boolean(indexedDB && crypto?.subtle);
  let durable = null;
  /** Sync controllers of the signed-in session: { stopAll(): Promise, stopScope(scope): Promise }. */
  const syncControllers = new Set();
  /** Users whose consent record matched the flag in THIS tab (S05). Durable storage only for them. */
  const consentVerified = new Set();
  /** The user signed in in this tab (for storage events about the trusted-device flag). */
  let signedInUser = null;
  /** F3: epoch counter when this tab's sign-in finished; a wipe after it makes the tab stale. */
  let signedInAt = null;
  /** F1: a wipe whose shared signals did not stick; it escalates to deleting everything. */
  let degraded = false;

  const read = (key) => {
    try {
      return ls?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const write = (key, value) => {
    try {
      if (value === null) ls?.removeItem(key);
      else ls?.setItem(key, value);
    } catch {
      // storage unavailable: behaves like "not trusted"
    }
  };

  // ── wipe epoch (N1, F1) ───────────────────────────────────────────

  let epochCache = { raw: undefined, value: null };

  /**
   * F1: fail closed. Unreadable, too long, outside the safe range or more than a day ahead of the clock: STRICT
   * (closes every session and opens none). Missing: c = 0, which closes every open session (c < at).
   * Parsed once per distinct raw value (cache), so a write costs one getItem and a string compare.
   */
  function readEpoch() {
    const raw = read(WIPE_EPOCH_KEY);
    if (raw === null) return MISSING_EPOCH;
    let value = epochCache.raw === raw ? epochCache.value : undefined;
    if (value === undefined) {
      value = parseEpoch(raw);
      epochCache = { raw, value };
    }
    if (value !== STRICT_EPOCH && value.c > now() + DAY_MS) return STRICT_EPOCH;
    return value;
  }

  function parseEpoch(raw) {
    if (raw.length > MAX_EPOCH_CHARS) return STRICT_EPOCH;
    try {
      const value = JSON.parse(raw);
      if (
        value &&
        Number.isSafeInteger(value.c) &&
        value.c >= 1 &&
        Number.isSafeInteger(value.all) &&
        value.all >= 0 &&
        value.all <= value.c &&
        value.scopes &&
        typeof value.scopes === "object" &&
        !Array.isArray(value.scopes) &&
        Object.keys(value.scopes).length <= MAX_EPOCH_SCOPES &&
        Object.values(value.scopes).every((n) => Number.isSafeInteger(n) && n >= 0 && n <= value.c)
      ) {
        return Object.freeze({ c: value.c, all: value.all, scopes: Object.freeze({ ...value.scopes }) });
      }
    } catch {
      // unreadable
    }
    return STRICT_EPOCH;
  }

  /** Writes `value` and reads it back. False = the shared signal did not reach localStorage (quota, disabled). */
  function writeVerified(key, value) {
    write(key, value);
    return read(key) === value;
  }

  /** Synchronous: every wipe calls it before its first await. Returns false when the write did not stick. */
  function bumpEpoch(task) {
    const current = readEpoch();
    const usable = current !== STRICT_EPOCH && current !== MISSING_EPOCH;
    // Time-based floor: an epoch rebuilt after corruption or removal is later than every session opened before.
    let c = Math.max((usable ? current.c : 0) + 1, Math.floor(now()));
    if (!Number.isSafeInteger(c)) c = Math.floor(now());
    let next = { c, all: c, scopes: {} };
    if (task.kind === "scope" && usable) {
      // G5: too many scopes (or too long): the OLDEST entries are dropped and `all` rises to the newest dropped
      // one. Only sessions opened before that wipe close (they could still hold its data); later ones stay.
      const entries = Object.entries({ ...current.scopes, [scopeKey(task)]: c }).sort((x, y) => x[1] - y[1]);
      let all = current.all;
      const fits = () => entries.length <= MAX_EPOCH_SCOPES && JSON.stringify({ c, all, scopes: Object.fromEntries(entries) }).length <= MAX_EPOCH_CHARS;
      while (entries.length && !fits()) all = Math.max(all, entries.shift()[1]);
      next = { c, all, scopes: Object.fromEntries(entries) };
    }
    const ok = writeVerified(WIPE_EPOCH_KEY, JSON.stringify(next));
    // G5: the wiping tab saw every wipe it folds into `all`; it keeps its session, with those scopes closed.
    if (ok && task.kind === "scope" && usable && next.all > current.all) {
      const closed = Object.entries(current.scopes).map(([sk, at]) => ({ sk, at }));
      durable?.rebaseSession(current, next, [...closed, { sk: scopeKey(task), at: c }]);
    }
    return ok;
  }

  const epochSource = { read: readEpoch };

  /**
   * Before a session opens. Missing epoch (first use, or removed): a fresh one with all = c, so sessions of
   * other tabs opened before stay closed. Unreadable: replaced the same way. Returns false when it could not be
   * written (the session then stays closed: memory only).
   */
  function ensureEpoch() {
    const current = readEpoch();
    if (current !== STRICT_EPOCH && current !== MISSING_EPOCH) return true;
    return bumpEpoch(ALL);
  }

  /** Opens the durable session of `userId` in this tab (sign-in, opt-in). False = stays closed (F1). */
  function openDurableSession(store, userId) {
    if (!ensureEpoch()) {
      store.closeSession();
      return false;
    }
    return store.openSession(userId);
  }

  const durableStore = () => {
    if (!durable) durable = new EncryptedIdbStorage({ indexedDB, crypto, epoch: epochSource });
    return durable;
  };

  const flagSet = (userId) => Boolean(userId) && read(TRUSTED_DEVICE_PREFIX + userId) === "1";
  const isTrustedDevice = (userId) => durableSupported && flagSet(userId) && consentVerified.has(userId);

  const sessionTtlMs = () => {
    const value = Number(read(SESSION_TTL_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  };

  const refreshExpiresAt = () => {
    const raw = read(REFRESH_EXPIRES_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  };

  const merge = (reports) =>
    reports.reduce(
      (acc, r) => ({
        wiped: [...acc.wiped, ...(r?.wiped ?? [])],
        lostChanges: acc.lostChanges + (r?.lostChanges ?? 0),
        blocked: [...acc.blocked, ...(r?.blocked ?? [])],
      }),
      { wiped: [], lostChanges: 0, blocked: [] },
    );

  function setSessionTtl(ms) {
    write(SESSION_TTL_KEY, Number.isFinite(ms) && ms > 0 ? String(Math.min(ms, MAX_OFFLINE_MS)) : null);
  }

  // ── wipe-in-progress marker (S02, N3) ─────────────────────────────

  const taskId = (task) =>
    task.kind === "all" ? "all" : task.kind === "user" ? `user\u0000${task.userId}\u0000${task.action}` : `scope\u0000${task.userId}\u0000${task.instanceId}`;
  const sameTask = (a, b) => taskId(a) === taskId(b);
  const validTask = (task) =>
    task &&
    (task.kind === "all" ||
      (task.kind === "user" && typeof task.userId === "string" && (task.action === "wipe_all" || task.action === "keep_queue")) ||
      (task.kind === "scope" && typeof task.userId === "string" && typeof task.instanceId === "string"));

  /** N3: deduplicated, at most MAX_PENDING_TASKS; "all" absorbs everything. Linear in the input. */
  function normalize(list) {
    const seen = new Set();
    const out = [];
    for (const task of list) {
      if (task.kind === "all") return [ALL];
      const id = taskId(task);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(task);
      if (out.length > MAX_PENDING_TASKS) return [ALL];
    }
    return out;
  }

  function pendingTasks() {
    const raw = read(WIPE_PENDING_KEY);
    if (raw === null) return [];
    if (raw.length > MAX_MARKER_CHARS) return [ALL]; // N3: never parse an unbounded marker
    try {
      const list = JSON.parse(raw);
      if (Array.isArray(list) && list.length <= MAX_PENDING_TASKS * 2 && list.every(validTask)) return normalize(list);
    } catch {
      // unreadable
    }
    return [ALL]; // tampered, corrupted or too long: the strictest reading
  }

  /** Returns false when the marker did not reach localStorage. */
  const writePending = (list) => {
    const raw = list.length ? JSON.stringify(list) : null;
    const value = raw !== null && raw.length > MAX_MARKER_CHARS ? JSON.stringify([ALL]) : raw;
    if (value === null) {
      write(WIPE_PENDING_KEY, null);
      return read(WIPE_PENDING_KEY) === null;
    }
    return writeVerified(WIPE_PENDING_KEY, value);
  };

  /**
   * F1: the shared signals (marker, epoch) did not stick (quota, storage disabled). Other tabs get a
   * BroadcastChannel message instead and close at once; this tab closes its session and the running wipe
   * escalates to deleting the databases (which also closes every other connection: versionchange).
   */
  function signalFallback() {
    degraded = true;
    durable?.closeSession();
    try {
      channel?.postMessage({ type: WIPE_SIGNAL });
    } catch {
      // no channel: the database deletion below still reaches the other tabs (versionchange)
    }
  }

  /** Synchronous on purpose: called before the first await of every wipe. Bumps the epoch too (N1). */
  function beginWipe(task) {
    const markerOk = writePending(normalize([...pendingTasks(), task]));
    const epochOk = bumpEpoch(task);
    if (!markerOk || !epochOk) signalFallback();
    return task;
  }

  function endWipe(task) {
    const rest = pendingTasks();
    if (rest.length === 1 && rest[0].kind === "all" && task.kind !== "all") return; // only a full wipe clears "all"
    const index = rest.findIndex((t) => sameTask(t, task));
    if (index >= 0) rest.splice(index, 1);
    writePending(rest);
  }

  const markerSaysAll = () => pendingTasks().some((t) => t.kind === "all");

  // ── databases (S03) ───────────────────────────────────────────────

  /** Names of this layer's databases, or null when the browser cannot list them. */
  async function listAppDatabases() {
    if (typeof indexedDB?.databases !== "function") return null;
    try {
      const list = await indexedDB.databases();
      return (list ?? []).map((db) => db?.name).filter((name) => typeof name === "string" && name.startsWith(OFFLINE_DB_PREFIX));
    } catch {
      return null;
    }
  }

  /** Deletes every database of the layer (keys first). Never creates one. */
  async function purgeDatabases() {
    if (!indexedDB) return;
    const listed = (await listAppDatabases()) ?? [];
    await durableStore().wipeAll(); // closes our connections, KEYS_DB first, then DATA_DB
    for (const name of listed.filter((n) => !APP_DATABASES.includes(n))) await deleteDatabase(indexedDB, name);
    write(DURABLE_MARKER_KEY, null);
  }

  /** The durable store if it may hold something (marker, listed databases, or a flag where unlistable). */
  async function locateDurable(userId) {
    if (!durableSupported) return null;
    if (read(DURABLE_MARKER_KEY) === "1") return durableStore();
    const names = await listAppDatabases();
    if (names) return names.length ? durableStore() : null;
    return flagSet(userId) ? durableStore() : null;
  }

  // ── sync engines (S01) ────────────────────────────────────────────

  async function stopEngines(scope = null) {
    for (const controller of [...syncControllers]) {
      try {
        await (scope ? controller.stopScope?.(scope) : controller.stopAll?.());
      } catch {
        // a broken controller must not keep data on the device
      }
    }
  }

  // ── wipes without marker handling (also used to finish an interrupted wipe) ──

  /**
   * F2: the wipe code works through the store's maintenance HANDLE (delete, read, meta of keyed scopes,
   * consent), never through the store itself: ordinary writes keep every session rule meanwhile.
   */
  const inMaintenance = (store, fn) => store.maintenance(fn);

  async function wipeAllNow() {
    consentVerified.clear();
    const reports = [await wipeEverything(memory)];
    const store = await locateDurable(null);
    if (store) {
      try {
        reports.push(await inMaintenance(store, (handle) => wipeEverything(handle)));
      } catch {
        // counted as lost anyway: the databases go below
      }
    }
    await purgeDatabases();
    return merge(reports);
  }

  async function endUserSessionNow(userId, action) {
    if (action === "wipe_all") {
      // A security wipe also takes the consent: the next sign-in starts in memory-only mode (S05).
      consentVerified.delete(userId);
      write(TRUSTED_DEVICE_PREFIX + userId, null);
    }
    const reports = [await applySessionEnd(memory, userId, action === "none" ? "none" : "wipe_all", now())];
    const store = await locateDurable(userId);
    if (store) {
      reports.push(
        await inMaintenance(store, async (handle) => {
          const report = await applySessionEnd(handle, userId, action, now(), { dropMeta: APP_SCOPE_META });
          if (action === "wipe_all") await handle.deleteConsent(userId);
          return report;
        }),
      );
    }
    return merge(reports);
  }

  async function wipeScopeNowEverywhere(scope) {
    const reports = [await wipeScopeNow(memory, scope)];
    const store = await locateDurable(scope.userId);
    if (store) reports.push(await inMaintenance(store, (handle) => wipeScopeNow(handle, scope)));
    return merge(reports);
  }

  async function runTask(task) {
    if (task.kind === "all") return wipeAllNow();
    if (task.kind === "user") return endUserSessionNow(task.userId, task.action);
    return wipeScopeNowEverywhere({ userId: task.userId, instanceId: task.instanceId });
  }

  /** Finishes every unfinished wipe; a marker that collapsed into "all" costs one full wipe (N3). */
  async function completePendingWipe() {
    const tasks = pendingTasks();
    if (!tasks.length) return merge([]);
    const reports = [];
    for (const task of tasks) {
      try {
        reports.push(await runTask(task));
      } catch {
        try {
          await purgeDatabases();
        } catch {
          return merge(reports); // marker stays: memory only until the next attempt
        }
      }
      endWipe(task);
    }
    if (tasks.some((t) => t.kind === "all")) write(WIPE_PENDING_KEY, null);
    return merge(reports);
  }

  /** Runs a wipe with the marker around it; a failed wipe falls back to deleting the databases. */
  async function guardedWipe(task) {
    if (degraded) {
      // F1: the other tabs may not have seen the marker or the epoch: delete everything, now.
      const report = await wipeAllNow();
      degraded = false;
      endWipe(task);
      return report;
    }
    if (markerSaysAll()) return completePendingWipe(); // N3: the marker overflowed, wipe everything
    try {
      const report = await runTask(task);
      endWipe(task);
      return report;
    } catch (error) {
      await purgeDatabases(); // the strict fallback; if even this fails the marker stays for the next start
      endWipe(task);
      throw error;
    }
  }

  /** S05: the user's durable data, keys and consent go now (opt-out, flag removed outside the UI). */
  async function shredUser(userId) {
    consentVerified.delete(userId);
    write(TRUSTED_DEVICE_PREFIX + userId, null);
    const task = beginWipe({ kind: "user", userId, action: "wipe_all" });
    await stopEngines();
    return guardedWipe(task);
  }

  /** Closes this tab's durable session and stops its engines (wipe seen in another tab). */
  async function closeEverything() {
    durable?.closeSession();
    await stopEngines();
  }

  /**
   * F3: may this tab still act for `userId`? Signed in here, the shared session marker present, no wipe
   * unfinished or started since this tab's sign-in (epoch), and the shared signals working.
   */
  function sessionStillValid(userId) {
    if (!userId || signedInUser !== userId || signedInAt === null || degraded) return false;
    if (sessionUserId() !== userId) return false; // G2: the same user, not just any marker
    if (pendingTasks().length) return false;
    const epoch = readEpoch();
    if (epoch === STRICT_EPOCH || epoch === MISSING_EPOCH) return false;
    if (epoch.c < signedInAt || epoch.all > signedInAt) return false;
    const prefix = `${userId}|`;
    return Object.entries(epoch.scopes).every(([sk, c]) => !sk.startsWith(prefix) || c <= signedInAt);
  }

  /** G2: id of the shared session marker (AuthContext writes the profile there); null when missing or unreadable. */
  function sessionUserId() {
    try {
      const id = JSON.parse(read(SESSION_USER_KEY) ?? "null")?.id;
      return typeof id === "string" && id ? id : null;
    } catch {
      return null;
    }
  }

  /** O-2: the user's scopes in memory, moved into the durable store (each scope in one transaction). */
  async function migrateMemory(store, userId) {
    const scopes = (await memory.listScopes()).filter((scope) => scope.userId === userId);
    for (const scope of scopes) {
      const data = memory.exportScope(scope);
      if (data.ops.length || data.records.length || data.meta.length) await store.importScope(scope, data);
    }
    return scopes;
  }

  /** O-2 failed: the durable copy and the consent go, memory stays as it was (nothing lost). */
  async function rollbackEnable(store, userId) {
    consentVerified.delete(userId);
    write(TRUSTED_DEVICE_PREFIX + userId, null);
    try {
      await inMaintenance(store, async (handle) => {
        for (const scope of (await handle.listScopes()).filter((s) => s.userId === userId)) await handle.wipeScope(scope);
        await handle.deleteConsent(userId);
      });
    } catch {
      await purgeDatabases().catch(() => {});
    }
    store.closeSession();
  }

  // F1: fallback signal of another tab whose localStorage writes failed.
  // G1: the signal says nothing about what was wiped: this tab counts as stale (no opt-in, no durable session)
  // until its next sign-in, and its memory copy goes (the sender deletes everything anyway).
  channel?.addEventListener?.("message", (event) => {
    if (event?.data?.type !== WIPE_SIGNAL) return;
    signedInAt = null;
    degraded = true;
    closeEverything()
      .then(() => wipeEverything(memory))
      .catch(() => {});
  });

  return {
    durableSupported,
    isTrustedDevice,

    /** StoragePort for sync-core: encrypted IndexedDB for a trusted device, memory otherwise. */
    storageFor(userId) {
      if (pendingTasks().length) {
        // S02: nothing durable while a wipe is unfinished. G3: a trusted user's engine must not get a silent "OK"
        // from memory for a write that the wipe will never keep: it gets ScopeClosedError, like the durable store.
        return isTrustedDevice(userId) ? CLOSED_PORT : memory;
      }
      if (!isTrustedDevice(userId)) return memory;
      write(DURABLE_MARKER_KEY, "1");
      return durableStore();
    },

    /**
     * S01: the sync layer of the signed-in session registers how to stop its engines; every wipe stops them
     * first. Returns detach().
     */
    attachSync(controller) {
      syncControllers.add(controller);
      return () => syncControllers.delete(controller);
    },

    /**
     * S05: the ONLY way to opt in (the "This device" page). F3: refused (false) in a stale tab (another tab
     * signed out or wiped since this tab's sign-in). O-2: the engines stop, the user's queue and copy move from
     * memory into the encrypted store, and only then the flag is set and memory is cleared; any failure rolls
     * the durable side back and keeps memory. The consent record is written before the flag, so another tab
     * signing in meanwhile never sees a flag without a record.
     */
    async enableTrustedDevice(userId) {
      if (!durableSupported || !sessionStillValid(userId)) return false;
      await stopEngines(); // O-2: nothing writes into memory while it moves
      if (!sessionStillValid(userId)) return false;
      const store = durableStore();
      if (!openDurableSession(store, userId) || !sessionStillValid(userId)) {
        store.closeSession();
        return false;
      }
      write(DURABLE_MARKER_KEY, "1");
      let moved;
      try {
        await store.putConsent(userId);
        moved = await migrateMemory(store, userId);
        if (!sessionStillValid(userId)) throw new ScopeClosedError();
        if (!writeVerified(TRUSTED_DEVICE_PREFIX + userId, "1")) throw new Error("The trusted-device flag could not be stored");
      } catch (error) {
        await rollbackEnable(store, userId);
        throw error;
      }
      consentVerified.add(userId);
      for (const scope of moved) await memory.wipeScope(scope);
      return true;
    },

    /** S05: opt-out = crypto-shredding of the user's durable data. Returns the report (lostChanges). */
    async disableTrustedDevice(userId) {
      if (!userId) return merge([]);
      return shredUser(userId);
    },

    /** U3 F6: the flag is set (another tab turned it on) but this tab has not verified it (sign-in / reload). */
    trustedFlagPending(userId) {
      return durableSupported && flagSet(userId) && !consentVerified.has(userId);
    },

    /** Changes of the user not sent yet (what an opt-out would lose). */
    async pendingChanges(userId) {
      if (!userId) return 0;
      return pendingCount(this.storageFor(userId), userId);
    },

    /** U3 F14: unsent changes that exist only in this tab (no opt-in). Synchronous, for beforeunload. */
    pendingInMemory(userId) {
      if (!userId || isTrustedDevice(userId)) return 0;
      return memory.pendingCountSync(userId);
    },

    /** O-6: can the sync layer send the queue now ("Send and turn off")? */
    canFlush() {
      return [...syncControllers].some((controller) => typeof controller.flush === "function");
    },

    /** O-6: sends the user's queue through the attached sync layer, with progress ({ sent, total }). */
    async flushPending(onProgress) {
      const controller = [...syncControllers].find((c) => typeof c.flush === "function");
      if (!controller) return { sent: 0, total: 0, failed: 0 };
      return controller.flush(onProgress);
    },

    /** Session TTL known from the last login / refresh (SR-C38). */
    setSessionTtl,

    /**
     * Login / refresh response of the web session: `refreshExpiresAt` (ISO 8601) is the absolute expiry of the
     * refresh cookie. Stored for S02 and turned into the session TTL of C38 (min 30 days). Missing or invalid:
     * both are cleared (refresh_missing then wipes, retention falls back to 30 days).
     */
    noteSession({ refreshExpiresAt: iso } = {}) {
      const at = typeof iso === "string" ? Date.parse(iso) : NaN;
      if (!Number.isFinite(at)) {
        write(REFRESH_EXPIRES_KEY, null);
        write(SESSION_TTL_KEY, null);
        return;
      }
      write(REFRESH_EXPIRES_KEY, String(at));
      setSessionTtl(at - now());
    },

    /** Finishes wipes interrupted by a closed tab or a crash. Call at start-up, before the store is used. */
    completePendingWipe,

    /**
     * Before the first render of a signed-in user: unfinished wipes, data of any other user (SR-C35b), the
     * consent check (S05), then retention. Also drops the trusted-device flags of other users.
     */
    async onSignedIn(userId) {
      await completePendingWipe();
      signedInUser = userId;
      signedInAt = null;
      degraded = false;
      const epochReady = ensureEpoch();
      try {
        const stale = [];
        for (let i = 0; i < (ls?.length ?? 0); i += 1) {
          const key = ls.key(i);
          if (key?.startsWith(TRUSTED_DEVICE_PREFIX) && key !== TRUSTED_DEVICE_PREFIX + userId) stale.push(key);
        }
        stale.forEach((key) => write(key, null));
      } catch {
        // storage unavailable
      }
      consentVerified.forEach((id) => id !== userId && consentVerified.delete(id));
      const reports = [await wipeOtherUsers(memory, userId)];

      let trusted = false;
      if (durableSupported && flagSet(userId)) {
        const store = await locateDurable(userId);
        if (store) {
          openDurableSession(store, userId);
          try {
            trusted = await store.hasConsent(userId);
          } catch {
            trusted = false;
          }
        }
      }
      if (!trusted) {
        // S03 + S05: nothing durable may exist for a user without a verified opt-in, whatever the marker says.
        consentVerified.delete(userId);
        write(TRUSTED_DEVICE_PREFIX + userId, null);
        const names = await listAppDatabases();
        if (names === null || names.length || read(DURABLE_MARKER_KEY) !== null) await purgeDatabases();
        markSignedIn(userId, epochReady);
        return merge(reports);
      }
      const store = durableStore();
      consentVerified.add(userId);
      write(DURABLE_MARKER_KEY, "1");
      reports.push(await inMaintenance(store, (handle) => wipeOtherUsers(handle, userId)));
      reports.push(await enforceRetention(store, now(), sessionTtlMs()));
      markSignedIn(userId, epochReady);
      return merge(reports);
    },

    /** Forced logout (refresh rejected). `code` null/unknown = strictest case. */
    async onSessionEnded(userId, code) {
      if (!userId) return { action: "none", ...merge([]) };
      // Synchronous part (no await before beginWipe): decide, then mark.
      let action = sessionEndAction(code, {
        persistentAllowed: isTrustedDevice(userId),
        clientType,
        refreshExpiresAt: refreshExpiresAt(),
        now: now(),
      });
      const unfinished = pendingTasks().some((t) => t.kind === "all" || (t.userId === userId && t.action === "wipe_all"));
      if (action !== "none" && unfinished) action = "wipe_all"; // an earlier security wipe did not finish
      if (action === "none") return { action, ...merge([]) };
      const task = beginWipe({ kind: "user", userId, action });
      write(REFRESH_EXPIRES_KEY, null);
      signedInUser = null;
      signedInAt = null;
      await stopEngines();
      return { action, ...(await guardedWipe(task)) };
    },

    /** Explicit sign-out: everything of everybody on this profile, the consent too (SR-C35a, S05). */
    async onLogout() {
      const task = beginWipe(ALL);
      write(REFRESH_EXPIRES_KEY, null);
      signedInUser = null;
      signedInAt = null;
      consentVerified.clear();
      try {
        const flags = [];
        for (let i = 0; i < (ls?.length ?? 0); i += 1) {
          const key = ls.key(i);
          if (key?.startsWith(TRUSTED_DEVICE_PREFIX)) flags.push(key);
        }
        flags.forEach((key) => write(key, null));
      } catch {
        // storage unavailable
      }
      await stopEngines();
      return guardedWipe(task);
    },

    /** Another tab signed out: this tab stops its engines, closes its durable session and drops its memory. */
    async dropMemory() {
      signedInUser = null;
      signedInAt = null;
      await closeEverything();
      return wipeEverything(memory);
    },

    /** 403 instance_access_denied: that instance of that user goes now (C35c); other instances stay. */
    async onInstanceForbidden(userId, instanceId) {
      if (!userId || !instanceId) return merge([]);
      const scope = { userId, instanceId };
      const task = beginWipe({ kind: "scope", userId, instanceId });
      await stopEngines(scope);
      return guardedWipe(task);
    },

    /**
     * N1 + S05: `storage` event from another tab (or a script). Wipe marker / epoch: stop the engines and close
     * the session (whole store, or only the wiped scopes). Trusted-device flag of the signed-in user removed:
     * shred at once. A flag that appears is ignored here (verified at the next sign-in).
     */
    async handleStorageEvent(event, currentUserId = signedInUser) {
      const key = event?.key;
      if (key === null || key === undefined) {
        if (event && "key" in event && key === null) await closeEverything(); // localStorage.clear()
        return;
      }
      if (key === WIPE_PENDING_KEY || key === WIPE_EPOCH_KEY) {
        if (key === WIPE_PENDING_KEY && event.newValue === null) return; // a wipe finished
        const tasks = key === WIPE_PENDING_KEY ? pendingTasks() : epochTasks();
        if (!tasks.length) return;
        if (tasks.some((t) => t.kind !== "scope")) {
          await closeEverything();
          return;
        }
        for (const task of tasks) await stopEngines({ userId: task.userId, instanceId: task.instanceId });
        return;
      }
      if (key.startsWith(TRUSTED_DEVICE_PREFIX)) {
        const userId = key.slice(TRUSTED_DEVICE_PREFIX.length);
        if (userId && userId === currentUserId && event.newValue !== "1" && (consentVerified.has(userId) || durable)) {
          await shredUser(userId);
        }
      }
    },
  };

  /** F3: the sign-in of this tab is complete; `signedInAt` is the epoch it is measured against. */
  function markSignedIn(userId, epochReady) {
    if (signedInUser !== userId) return;
    const epoch = readEpoch();
    signedInAt = epochReady && epoch !== STRICT_EPOCH && epoch !== MISSING_EPOCH ? epoch.c : null;
  }

  /** Epoch changes as tasks for THIS tab's session: everything, or the scopes wiped after it opened. */
  function epochTasks() {
    const epoch = readEpoch();
    const at = durable?.session?.at ?? signedInAt ?? 0;
    if (epoch === STRICT_EPOCH || epoch === MISSING_EPOCH || epoch.c < at || epoch.all > at) return [ALL];
    return Object.entries(epoch.scopes)
      .filter(([, c]) => c > at)
      .map(([sk]) => {
        const [userId, instanceId] = sk.split("|");
        return { kind: "scope", userId, instanceId };
      });
  }
}

let singleton = null;

export function offlineData() {
  if (!singleton) {
    const hasWindow = typeof window !== "undefined";
    const desktop = isDesktopApp();
    const native = desktop ? nativeOfflineStorage() : null;
    if (native) {
      // D2: the desktop keeps its offline data in the encrypted store in Rust (token client, wipes always).
      singleton = createTokenOfflineData({ storage: native, localStorage: hasWindow ? window.localStorage : undefined });
      return singleton;
    }
    singleton = createOfflineData({
      clientType: desktop ? "token" : "web", // G7: the desktop app keeps its offline data in Rust (D2)
      indexedDB: hasWindow && !desktop ? window.indexedDB : undefined,
      crypto: hasWindow ? window.crypto : undefined,
      localStorage: hasWindow ? window.localStorage : undefined,
      channel: openChannel(),
    });
    if (hasWindow && typeof window.addEventListener === "function") {
      const instance = singleton;
      window.addEventListener("storage", (event) => {
        if (event.storageArea && event.storageArea !== window.localStorage) return;
        instance.handleStorageEvent(event).catch(() => {});
      });
    }
  }
  return singleton;
}

function openChannel() {
  if (typeof BroadcastChannel !== "function") return null;
  try {
    const channel = new BroadcastChannel(OFFLINE_CHANNEL);
    channel.unref?.(); // Node (tests): do not keep the process alive
    return channel;
  } catch {
    return null;
  }
}
