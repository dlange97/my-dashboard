// In-memory SqlDriver and SecretStore for the offline store tests. The "files" are plain maps that tests can
// read raw (what an attacker with a copy of the app's files would see) and the keychain is a plain map.
import type { ScopeDb, SecretStore, SqlDriver } from "../../checklists/storage/driver";
import type { StoreName } from "../../checklists/storage/crypto";

type Table = Map<string, { sort: number; blob: string }>;
export type MemoryFile = Record<StoreName, Table>;

export class MemorySqlDriver implements SqlDriver {
  files = new Map<string, MemoryFile>();
  deleted: string[] = [];
  opened: string[] = [];

  async open(name: string): Promise<ScopeDb> {
    this.opened.push(name);
    if (!this.files.has(name)) this.files.set(name, { ops: new Map(), records: new Map(), meta: new Map() });
    const file = () => {
      const f = this.files.get(name);
      if (!f) throw new Error("file deleted");
      return f;
    };
    return {
      async put(table, rows) {
        for (const row of rows) file()[table].set(row.id, { sort: row.sort ?? 0, blob: row.blob });
      },
      async remove(table, ids) {
        for (const id of ids) file()[table].delete(id);
      },
      async get(table, id) {
        return file()[table].get(id)?.blob ?? null;
      },
      async all(table) {
        return [...file()[table].entries()]
          .sort(([ia, a], [ib, b]) => a.sort - b.sort || (ia < ib ? -1 : 1))
          .map(([id, row]) => ({ id, blob: row.blob }));
      },
      async clear(table) {
        file()[table].clear();
      },
      async close() {},
    };
  }

  async delete(name: string): Promise<void> {
    this.deleted.push(name);
    this.files.delete(name);
  }

  async list(): Promise<string[]> {
    return [...this.files.keys()];
  }

  /** Everything stored in all files, as one string (to grep for plain text). */
  rawDump(): string {
    return JSON.stringify([...this.files.entries()].map(([name, f]) => [name, ...(["ops", "records", "meta"] as const).map((t) => [...f[t].entries()])]));
  }
}

export class MemorySecretStore implements SecretStore {
  values = new Map<string, string>();
  log: string[] = [];
  /** Throws on the n-th set/delete (simulates the app being killed mid-wipe). */
  failAt: number | null = null;
  private calls = 0;

  private tick(what: string) {
    this.log.push(what);
    this.calls += 1;
    if (this.failAt !== null && this.calls === this.failAt) throw new Error("killed");
  }

  async get(key: string) {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.tick(`set:${key}`);
    this.values.set(key, value);
  }
  async delete(key: string) {
    this.tick(`delete:${key}`);
    this.values.delete(key);
  }
}
