// Platform selection (D0 1.2): a build flag, not run-time detection. `vite build --mode desktop` sets
// VITE_PLATFORM=desktop (vite.config.js); the web build never loads ./desktop (dynamic import, own chunk).
// Dev only: the web dev server opened inside the Tauri window (`cargo tauri dev`, devUrl :3000) also uses the
// desktop adapter. import.meta.env.DEV is false in every production build, so this branch is removed there.

export const IS_DESKTOP =
  import.meta.env.VITE_PLATFORM === "desktop" ||
  (import.meta.env.DEV && typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__));

/** Installs the platform adapters before the first render. Web: nothing to do. */
export async function initPlatform() {
  if (!IS_DESKTOP) return;
  const { installDesktop } = await import("./desktop/index.js");
  await installDesktop();
}

/**
 * N-1 / I-5: whether the platform keeps a session of its own that survives being offline (desktop: a refresh
 * token in the OS credential store) AND that session belongs to `userId` (Rust keeps the user id with the token).
 * Web: false (the cookie session cannot be inspected). Never throws.
 */
export async function hasStoredSession(userId) {
  if (!IS_DESKTOP) return false;
  try {
    const { storedSession } = await import("./desktop/index.js");
    return await storedSession({ userId });
  } catch {
    return false;
  }
}

const STORAGE_METHODS = Object.freeze([
  "loadOperations",
  "putOperations",
  "deleteOperations",
  "getMeta",
  "setMeta",
  "deleteMeta",
  "putRecords",
  "deleteRecords",
  "listRecords",
  "clearRecords",
  "wipeScope",
  "listScopes",
  "forbidScope",
  "wipeAll",
]);

/**
 * D2: the offline StoragePort of the desktop app (encrypted store in Rust, ./desktop/storage.js), loaded on first
 * use so the web bundle never contains it. Web: null (the web store lives in src/offline).
 */
export function nativeOfflineStorage() {
  if (!IS_DESKTOP) return null;
  let port = null;
  const load = async () => {
    if (!port) {
      const { createDesktopStorage } = await import("./desktop/storage.js");
      port = createDesktopStorage();
    }
    return port;
  };
  return Object.freeze(Object.fromEntries(STORAGE_METHODS.map((name) => [name, async (...args) => (await load())[name](...args)])));
}
