// Test double of the Rust store commands (src-tauri/src/store_commands.rs) on top of sync-core's MemoryStorage:
// same command names, argument shapes and error codes. Tests only.
import { MemoryStorage } from "@mydashboard/sync-core";

export function fakeRustStore({ sessionUser = "user-a" } = {}) {
  const memory = new MemoryStorage();
  const state = { sessionUser, forbidden: new Set(), calls: [] };
  const closed = () => Object.assign(new Error("closed"), { code: "scope_closed" });
  const gate = (scope) => {
    if (!scope || scope.userId !== state.sessionUser || state.forbidden.has(scope.instanceId)) throw closed();
  };
  const handlers = {
    store_load_operations: ({ scope }) => (gate(scope), memory.loadOperations(scope)),
    store_put_operations: async ({ scope, ops }) => {
      gate(scope);
      if (ops.some((op) => op.instanceId !== scope.instanceId || op.userId !== scope.userId)) {
        throw Object.assign(new Error("invalid"), { code: "invalid_input" });
      }
      await memory.putOperations(scope, ops);
      return null;
    },
    store_delete_operations: ({ scope, opIds }) => (gate(scope), memory.deleteOperations(scope, opIds).then(() => null)),
    store_get_meta: async ({ scope, key }) => {
      gate(scope);
      const value = await memory.getMeta(scope, key);
      return value === undefined ? { found: false, value: null } : { found: true, value };
    },
    store_set_meta: ({ scope, key, value }) => (gate(scope), memory.setMeta(scope, key, value).then(() => null)),
    store_delete_meta: ({ scope, key }) => (gate(scope), memory.deleteMeta(scope, key).then(() => null)),
    store_put_records: ({ scope, records }) => (gate(scope), memory.putRecords(scope, records).then(() => null)),
    store_delete_records: ({ scope, ids }) => (gate(scope), memory.deleteRecords(scope, ids).then(() => null)),
    store_list_records: ({ scope }) => (gate(scope), memory.listRecords(scope)),
    store_clear_records: ({ scope }) => (gate(scope), memory.clearRecords(scope).then(() => null)),
    store_wipe_scope: async ({ scope, forbidden }) => {
      if (forbidden && scope.userId === state.sessionUser) state.forbidden.add(scope.instanceId);
      await memory.wipeScope(scope);
      return null;
    },
    store_list_scopes: async () => (await memory.listScopes()).filter((s) => s.userId === state.sessionUser),
    store_wipe_all: async () => {
      state.sessionUser = null;
      state.forbidden.clear();
      await memory.wipeAll();
      return null;
    },
  };
  const invoke = async (command, args = {}) => {
    state.calls.push({ command, args });
    const handler = handlers[command];
    if (!handler) throw Object.assign(new Error("unknown"), { code: "forbidden" });
    return handler(args ?? {});
  };
  return { invoke, memory, state };
}
