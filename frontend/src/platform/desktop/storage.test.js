// D2: the desktop StoragePort talks to the Rust store only through its commands (no data kept in JS).
import { describe, expect, it, vi } from "vitest";
import { ScopeClosedError } from "@mydashboard/sync-core";
import { createDesktopStorage, DesktopStoreError } from "./storage.js";
import { fakeRustStore } from "./fakeRustStore.js";
import { IpcUnavailableError } from "./ipc.js";

const A1 = { userId: "user-a", instanceId: "inst-1" };
const op = (scope, id) => ({ opId: id, userId: scope.userId, instanceId: scope.instanceId, seq: 1, type: "item.update", entityId: "e", payload: {}, attempts: 0, enqueuedAt: 1 });

describe("desktop StoragePort over IPC", () => {
  it("maps every method to its command with the scope as { userId, instanceId } only", async () => {
    const invoke = vi.fn(async (command) => (command === "store_get_meta" ? { found: true, value: 3 } : command.startsWith("store_list") || command === "store_load_operations" ? [] : null));
    const storage = createDesktopStorage({ invoke });
    const scope = { ...A1, extra: "dropped" };
    await storage.loadOperations(scope);
    await storage.putOperations(scope, [op(A1, "o1")]);
    await storage.deleteOperations(scope, ["o1"]);
    expect(await storage.getMeta(scope, "cursor")).toBe(3);
    await storage.setMeta(scope, "cursor", "c1");
    await storage.deleteMeta(scope, "cursor");
    await storage.putRecords(scope, [{ id: "r1" }]);
    await storage.deleteRecords(scope, ["r1"]);
    await storage.listRecords(scope);
    await storage.clearRecords(scope);
    await storage.wipeScope(scope);
    await storage.forbidScope(scope);
    await storage.listScopes();
    await storage.wipeAll();
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "store_load_operations",
      "store_put_operations",
      "store_delete_operations",
      "store_get_meta",
      "store_set_meta",
      "store_delete_meta",
      "store_put_records",
      "store_delete_records",
      "store_list_records",
      "store_clear_records",
      "store_wipe_scope",
      "store_wipe_scope",
      "store_list_scopes",
      "store_wipe_all",
    ]);
    for (const [, args] of invoke.mock.calls) {
      if (args?.scope) expect(Object.keys(args.scope).sort()).toEqual(["instanceId", "userId"]);
    }
    expect(invoke.mock.calls[10][1]).toEqual({ scope: A1 });
    expect(invoke.mock.calls[11][1]).toEqual({ scope: A1, forbidden: true });
  });

  it("getMeta tells a stored null from a missing key; setMeta(undefined) deletes", async () => {
    const rust = fakeRustStore();
    const storage = createDesktopStorage({ invoke: rust.invoke });
    expect(await storage.getMeta(A1, "cursor")).toBeUndefined();
    await storage.setMeta(A1, "cursor", null);
    expect(await storage.getMeta(A1, "cursor")).toBeNull();
    await storage.setMeta(A1, "cursor", undefined);
    expect(await storage.getMeta(A1, "cursor")).toBeUndefined();
  });

  it("scope_closed: writes throw ScopeClosedError (the engine stops), reads see nothing", async () => {
    const rust = fakeRustStore({ sessionUser: null });
    const storage = createDesktopStorage({ invoke: rust.invoke });
    await expect(storage.putOperations(A1, [op(A1, "o1")])).rejects.toBeInstanceOf(ScopeClosedError);
    await expect(storage.setMeta(A1, "cursor", 1)).rejects.toBeInstanceOf(ScopeClosedError);
    expect(await storage.loadOperations(A1)).toEqual([]);
    expect(await storage.listRecords(A1)).toEqual([]);
    expect(await storage.getMeta(A1, "cursor")).toBeUndefined();
    expect(await storage.listScopes()).toEqual([]);
  });

  it("no Tauri IPC (a page outside the app): treated as a closed store, fail closed", async () => {
    const storage = createDesktopStorage({ invoke: async () => Promise.reject(new IpcUnavailableError()) });
    await expect(storage.putOperations(A1, [op(A1, "o1")])).rejects.toBeInstanceOf(ScopeClosedError);
    expect(await storage.loadOperations(A1)).toEqual([]);
  });

  it("other errors keep only their code (no server or Rust text)", async () => {
    const storage = createDesktopStorage({ invoke: async () => Promise.reject({ code: "store_full", detail: "secret" }) });
    const error = await storage.putRecords(A1, [{ id: "r" }]).catch((e) => e);
    expect(error).toBeInstanceOf(DesktopStoreError);
    expect(error.code).toBe("store_full");
    expect(error.message).not.toContain("secret");
    const unknown = await createDesktopStorage({ invoke: async () => Promise.reject(new Error("boom")) })
      .loadOperations(A1)
      .catch((e) => e);
    expect(unknown.code).toBe("store");
  });

  it("empty batches send nothing", async () => {
    const invoke = vi.fn(async () => null);
    const storage = createDesktopStorage({ invoke });
    await storage.putOperations(A1, []);
    await storage.deleteOperations(A1, []);
    await storage.putRecords(A1, []);
    await storage.deleteRecords(A1, []);
    expect(invoke).not.toHaveBeenCalled();
  });
});
