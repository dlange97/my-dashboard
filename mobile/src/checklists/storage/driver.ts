// Narrow storage drivers of the offline checklist store: one SQLite file per (user, instance) and the
// OS keychain for the keys. The store (SqliteStorage) talks to these interfaces only, so the tests run the
// same store against in-memory drivers and the app against expo-sqlite and expo-secure-store.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import type { StoreName } from "./crypto";

export interface Row {
  id: string;
  blob: string;
}

/** One database file. Values are already sealed (crypto.ts); only `id` and `sort` are plain. */
export interface ScopeDb {
  put(table: StoreName, rows: (Row & { sort?: number })[]): Promise<void>;
  remove(table: StoreName, ids: string[]): Promise<void>;
  get(table: StoreName, id: string): Promise<string | null>;
  /** Ordered by `sort`, then `id`. */
  all(table: StoreName): Promise<Row[]>;
  clear(table: StoreName): Promise<void>;
  close(): Promise<void>;
}

export interface SqlDriver {
  open(name: string): Promise<ScopeDb>;
  /** Deletes the file (and its journal). Never creates one. */
  delete(name: string): Promise<void>;
  /**
   * Every database file this driver created and did not delete yet, independent of the keychain registry,
   * so files orphaned by a lost registry are still found and removed (CM-01).
   */
  list(): Promise<string[]>;
}

/** Keychain / Keystore. Values must be short (registry, keys, markers). */
export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

const TABLES: readonly StoreName[] = ["ops", "records", "meta"];
const tableOf = (table: StoreName): StoreName => {
  // table names are never user input; this guard keeps it that way
  if (!TABLES.includes(table)) throw new Error("Unknown table");
  return table;
};

class ExpoScopeDb implements ScopeDb {
  constructor(private readonly db: SQLite.SQLiteDatabase) {}

  async put(table: StoreName, rows: (Row & { sort?: number })[]) {
    if (!rows.length) return;
    const name = tableOf(table);
    await this.db.withTransactionAsync(async () => {
      for (const row of rows) {
        await this.db.runAsync(`INSERT OR REPLACE INTO ${name} (id, sort, blob) VALUES (?, ?, ?)`, row.id, row.sort ?? 0, row.blob);
      }
    });
  }

  async remove(table: StoreName, ids: string[]) {
    if (!ids.length) return;
    const name = tableOf(table);
    await this.db.withTransactionAsync(async () => {
      for (const id of ids) await this.db.runAsync(`DELETE FROM ${name} WHERE id = ?`, id);
    });
  }

  async get(table: StoreName, id: string) {
    const row = await this.db.getFirstAsync<{ blob: string }>(`SELECT blob FROM ${tableOf(table)} WHERE id = ?`, id);
    return row?.blob ?? null;
  }

  async all(table: StoreName) {
    return this.db.getAllAsync<Row>(`SELECT id, blob FROM ${tableOf(table)} ORDER BY sort, id`);
  }

  async clear(table: StoreName) {
    await this.db.runAsync(`DELETE FROM ${tableOf(table)}`);
  }

  async close() {
    await this.db.closeAsync();
  }
}

// File journal: names of the files this driver created, in AsyncStorage. The names are random (`cl-<sid>.db`)
// and say nothing about users or instances. Kept apart from the keychain on purpose: a keychain read error
// must not hide which files exist. expo-file-system (directory listing) is not a direct dependency of the app.
const FILES_KEY = "md_cl_files";

async function readJournal(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(FILES_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

let journalTail: Promise<unknown> = Promise.resolve();
function updateJournal(change: (names: string[]) => string[]): Promise<void> {
  const run = journalTail.then(async () => {
    const before = await readJournal();
    const after = change(before);
    if (after.length === before.length && after.every((n, i) => n === before[i])) return;
    if (after.length) await AsyncStorage.setItem(FILES_KEY, JSON.stringify(after));
    else await AsyncStorage.removeItem(FILES_KEY);
  });
  journalTail = run.catch(() => undefined);
  return run;
}

/** expo-sqlite (works in Expo Go; without SQLCipher, hence the sealed values). */
export const expoSqlDriver: SqlDriver = {
  async open(name) {
    // journal first: a file that exists is always listed
    await updateJournal((names) => (names.includes(name) ? names : [...names, name]));
    const db = await SQLite.openDatabaseAsync(name);
    // DELETE journal (no long-lived -wal file) and secure_delete (freed pages are zeroed): defence in depth,
    // the values are ciphertext anyway.
    await db.execAsync(
      [
        "PRAGMA journal_mode = DELETE;",
        "PRAGMA secure_delete = ON;",
        ...TABLES.map((t) => `CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY NOT NULL, sort INTEGER NOT NULL DEFAULT 0, blob TEXT NOT NULL);`),
      ].join("\n"),
    );
    return new ExpoScopeDb(db);
  },
  async delete(name) {
    try {
      await SQLite.deleteDatabaseAsync(name);
    } catch (error) {
      // a file that does not exist is already deleted
      if (!/not exist|no such|not found/i.test(String((error as Error)?.message ?? error))) throw error;
    }
    await updateJournal((names) => names.filter((n) => n !== name));
  },
  list: () => readJournal(),
};

/** SR-C39: keys only on this device, only while it is unlocked, never in a backup. */
const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const secureSecretStore: SecretStore = {
  get: (key) => SecureStore.getItemAsync(key, SECURE_OPTIONS),
  set: (key, value) => SecureStore.setItemAsync(key, value, SECURE_OPTIONS),
  delete: (key) => SecureStore.deleteItemAsync(key, SECURE_OPTIONS),
};
