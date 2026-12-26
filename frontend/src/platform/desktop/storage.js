// D2: StoragePort of packages/sync-core backed by the encrypted store in Rust (src-tauri/src/store.rs, SR-C46).
// - One Tauri command per method; Rust checks the caller, the arguments, the session user and the instance.
// - `scope_closed` (no session for this user, instance not confirmed, wiped after a 403): writes throw
//   ScopeClosedError so the sync engine stops instead of retrying; reads see nothing (like a wiped scope).
// - Nothing here holds data: every value goes to Rust and comes back from it.
import { ScopeClosedError } from "@mydashboard/sync-core";
import { invoke as ipcInvoke, IpcUnavailableError } from "./ipc.js";

export class DesktopStoreError extends Error {
  constructor(code) {
    super(`Offline store failed (${code}).`);
    this.name = "DesktopStoreError";
    this.code = code;
  }
}

const scopeArg = (scope) => ({ userId: scope?.userId, instanceId: scope?.instanceId });

/** @param {{ invoke?: (command: string, args?: object) => Promise<any> }} [deps] */
export function createDesktopStorage({ invoke = ipcInvoke } = {}) {
  const call = async (command, args, { read = false, empty } = {}) => {
    try {
      return await invoke(command, args);
    } catch (error) {
      const code = typeof error?.code === "string" ? error.code : "store";
      // No Tauri IPC (a page outside the app, tests): there is no store, which is the same as a closed one.
      if (code === "scope_closed" || error instanceof IpcUnavailableError) {
        if (read) return empty;
        throw new ScopeClosedError();
      }
      throw new DesktopStoreError(code);
    }
  };
  const list = (value) => (Array.isArray(value) ? value : []);

  return Object.freeze({
    async loadOperations(scope) {
      return list(await call("store_load_operations", { scope: scopeArg(scope) }, { read: true, empty: [] }));
    },
    async putOperations(scope, ops) {
      if (!ops?.length) return;
      await call("store_put_operations", { scope: scopeArg(scope), ops });
    },
    async deleteOperations(scope, opIds) {
      if (!opIds?.length) return;
      await call("store_delete_operations", { scope: scopeArg(scope), opIds });
    },
    async getMeta(scope, key) {
      const result = await call("store_get_meta", { scope: scopeArg(scope), key }, { read: true, empty: null });
      return result?.found === true ? result.value : undefined;
    },
    async setMeta(scope, key, value) {
      // JSON semantics like the other stores: undefined is not storable, it means "no value".
      if (value === undefined) {
        await call("store_delete_meta", { scope: scopeArg(scope), key });
        return;
      }
      await call("store_set_meta", { scope: scopeArg(scope), key, value });
    },
    async deleteMeta(scope, key) {
      await call("store_delete_meta", { scope: scopeArg(scope), key });
    },
    async putRecords(scope, records) {
      if (!records?.length) return;
      await call("store_put_records", { scope: scopeArg(scope), records });
    },
    async deleteRecords(scope, ids) {
      if (!ids?.length) return;
      await call("store_delete_records", { scope: scopeArg(scope), ids });
    },
    async listRecords(scope) {
      return list(await call("store_list_records", { scope: scopeArg(scope) }, { read: true, empty: [] }));
    },
    async clearRecords(scope) {
      await call("store_clear_records", { scope: scopeArg(scope) });
    },
    async wipeScope(scope) {
      await call("store_wipe_scope", { scope: scopeArg(scope) });
    },
    /** 403 of the instance (C35c): wiped AND closed in Rust until the server confirms the instance again. */
    async forbidScope(scope) {
      await call("store_wipe_scope", { scope: scopeArg(scope), forbidden: true });
    },
    async listScopes() {
      return list(await call("store_list_scopes", undefined, { read: true, empty: [] }));
    },
    /** Every scope of every user, keys first (logout, forced logout). */
    async wipeAll() {
      await call("store_wipe_all");
    },
  });
}
