// Minimal promise wrapper over IndexedDB: only what the encrypted store needs (keyPath stores with a
// "scope" index, put/get/delete/getAll, deleteDatabase). Kept small on purpose so it is easy to review
// and to fake in tests (src/test/mocks/fakeIndexedDB.js).

export function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

/**
 * @param {IDBFactory} factory
 * @param {string} name
 * @param {number} version
 * @param {(db: IDBDatabase) => void} upgrade
 * @param {() => void} [onVersionChange] called after this connection closed because another tab deletes or
 *   upgrades the database. N6: the caller treats it as "wiped elsewhere" and closes its session (fail closed on
 *   purpose): the connection is NOT silently reopened for writes; only a new session (sign-in) writes again.
 */
export function openDatabase(factory, name, version, upgrade, onVersionChange) {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    request.onupgradeneeded = () => upgrade(request.result);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close(); // let the other tab's delete/upgrade proceed
        onVersionChange?.();
      };
      // F1: the browser closes the connection itself when site data is cleared: same as a wipe elsewhere.
      db.onclose = () => {
        onVersionChange?.();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error(`Cannot open ${name}`));
    request.onblocked = () => reject(new Error(`Opening ${name} is blocked`));
  });
}

/** Runs `fn(stores)` in one transaction and resolves when it COMMITTED (not just when requests succeeded). */
export function transact(db, storeNames, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    const stores = Object.fromEntries(storeNames.map((name) => [name, tx.objectStore(name)]));
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    Promise.resolve()
      .then(() => fn(stores))
      .then((value) => {
        result = value;
      })
      .catch((error) => {
        try {
          tx.abort();
        } catch {
          // already finished
        }
        reject(error);
      });
  });
}

export function deleteDatabase(factory, name) {
  return new Promise((resolve, reject) => {
    const request = factory.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(`Cannot delete ${name}`));
    // Blocked = another connection is still open; it closes on versionchange, the delete then completes.
    request.onblocked = () => {};
  });
}
