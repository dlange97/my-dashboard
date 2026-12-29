// The only place that talks to Tauri IPC (D0 1.2). No @tauri-apps/api dependency: `invoke` of that package
// is a thin wrapper around the same internal object (`window.__TAURI_INTERNALS__.invoke`), which Tauri injects
// into its own pages even with `withGlobalTauri: false`. Trade-off: an internal, unversioned surface; if a
// Tauri update changes it, this file is the only one to adapt. Security is the same either way: a script in
// the page can reach the object with or without the npm package; the capability and Rust checks decide.

export class IpcUnavailableError extends Error {
  constructor() {
    super("Tauri IPC is not available.");
    this.name = "IpcUnavailableError";
  }
}

/** @param {string} command  @param {Record<string, unknown>} [args] */
export function invoke(command, args = {}) {
  const internals = typeof window !== "undefined" ? window.__TAURI_INTERNALS__ : undefined;
  if (!internals || typeof internals.invoke !== "function") return Promise.reject(new IpcUnavailableError());
  return internals.invoke(command, args);
}
