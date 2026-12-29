// Small in-memory IndexedDB for tests (jsdom has none). Implements only what src/offline/idb.js uses:
// open/upgrade, keyPath stores with a single-field index, put/get/delete/getAll/getAllKeys, index
// getAll/getAllKeys, transactions that complete after their last request, deleteDatabase.
// `rawValues()` exposes what would be on disk, for "no plaintext" assertions.

const clone = (value) => {
  try {
    return structuredClone(value);
  } catch {
    return value; // e.g. CryptoKey where the runtime cannot clone it: kept by reference
  }
};

function makeRequest() {
  return { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
}

export function createFakeIndexedDB() {
  const databases = new Map(); // name -> { version, stores: Map(name -> { keyPath, indexes: Map, rows: Map }) }
  const connections = new Set();

  function storeApi(store, tx) {
    const run = (fn) => tx.request(fn);
    const byIndex = (indexName, value) => {
      const field = store.indexes.get(indexName);
      return [...store.rows.entries()].filter(([, row]) => row[field] === value);
    };
    return {
      put: (value) => run(() => {
        const key = value[store.keyPath];
        store.rows.set(key, clone(value));
        return key;
      }),
      get: (key) => run(() => clone(store.rows.get(key))),
      delete: (key) => run(() => {
        store.rows.delete(key);
        return undefined;
      }),
      getAll: () => run(() => [...store.rows.values()].map(clone)),
      getAllKeys: () => run(() => [...store.rows.keys()]),
      index: (indexName) => ({
        getAll: (value) => run(() => byIndex(indexName, value).map(([, row]) => clone(row))),
        getAllKeys: (value) => run(() => byIndex(indexName, value).map(([key]) => key)),
      }),
      createIndex: (indexName, keyPath) => {
        store.indexes.set(indexName, keyPath);
      },
    };
  }

  function makeDb(name) {
    const entry = databases.get(name);
    const db = {
      name,
      onversionchange: null,
      closed: false,
      objectStoreNames: { contains: (n) => entry.stores.has(n) },
      createObjectStore: (storeName, { keyPath }) => {
        const store = { keyPath, indexes: new Map(), rows: new Map() };
        entry.stores.set(storeName, store);
        return storeApi(store, { request: () => makeRequest() });
      },
      close: () => {
        db.closed = true;
        connections.delete(db);
      },
      transaction: (names, mode) => {
        if (db.closed) throw new Error("InvalidStateError: connection closed");
        let pending = 0;
        let finished = false;
        const tx = {
          mode,
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          abort: () => {
            if (finished) return;
            finished = true;
            setTimeout(() => tx.onabort?.(), 0);
          },
          request: (fn) => {
            if (finished) throw new Error("TransactionInactiveError");
            const request = makeRequest();
            pending += 1;
            setTimeout(() => {
              try {
                request.result = fn();
                request.onsuccess?.();
              } catch (error) {
                request.error = error;
                request.onerror?.();
              }
              pending -= 1;
              setTimeout(check, 0);
            }, 0);
            return request;
          },
          objectStore: (storeName) => {
            const store = entry.stores.get(storeName);
            if (!store) throw new Error(`NotFoundError: ${storeName}`);
            if (!names.includes(storeName)) throw new Error("NotFoundError: store not in scope");
            return storeApi(store, tx);
          },
        };
        const check = () => {
          if (finished || pending > 0) return;
          finished = true;
          tx.oncomplete?.();
        };
        setTimeout(check, 0);
        return tx;
      },
    };
    connections.add(db);
    return db;
  }

  const factory = {
    open(name, version = 1) {
      const request = makeRequest();
      setTimeout(() => {
        const existing = databases.get(name);
        const needsUpgrade = !existing || existing.version < version;
        if (!existing) databases.set(name, { version, stores: new Map() });
        else if (needsUpgrade) existing.version = version;
        const db = makeDb(name);
        request.result = db;
        if (needsUpgrade) request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
    deleteDatabase(name) {
      const request = makeRequest();
      setTimeout(() => {
        [...connections].filter((db) => db.name === name).forEach((db) => db.onversionchange?.());
        databases.delete(name);
        request.onsuccess?.();
      }, 0);
      return request;
    },
    /** IDBFactory.databases() (Chromium, Safari, Firefox 126+). Tests of older browsers omit it. */
    databases() {
      return Promise.resolve([...databases.entries()].map(([name, db]) => ({ name, version: db.version })));
    },
    // ── test helpers ──
    databaseNames: () => [...databases.keys()],
    rows: (dbName, storeName) => [...(databases.get(dbName)?.stores.get(storeName)?.rows.values() ?? [])],
    /** Every stored value flattened to text (ArrayBuffers decoded as UTF-8): what a disk grep would see. */
    rawText() {
      const decoder = new TextDecoder();
      const parts = [];
      const walk = (value) => {
        if (value instanceof ArrayBuffer) parts.push(decoder.decode(new Uint8Array(value)));
        else if (ArrayBuffer.isView(value)) parts.push(decoder.decode(value));
        else if (value && typeof value === "object") Object.values(value).forEach(walk);
        else if (value !== undefined && value !== null) parts.push(String(value));
      };
      databases.forEach((db) => db.stores.forEach((store) => store.rows.forEach((row) => walk(row))));
      return parts.join("\n");
    },
  };
  return factory;
}
