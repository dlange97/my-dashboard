// D2: offline data of the desktop app (token client): the Rust store, always durable, wiped on every end.
import { describe, expect, it, vi } from "vitest";
import { DAY_MS } from "@mydashboard/sync-core";
import { createTokenOfflineData, TOKEN_SESSION_TTL_KEY } from "./tokenOfflineData";
import { createDesktopStorage } from "../platform/desktop/storage.js";
import { fakeRustStore } from "../platform/desktop/fakeRustStore.js";

const A1 = { userId: "user-a", instanceId: "inst-1" };
const A2 = { userId: "user-a", instanceId: "inst-2" };
const op = (scope, id) => ({ opId: id, userId: scope.userId, instanceId: scope.instanceId, seq: 1, type: "item.update", entityId: "e", payload: {}, attempts: 0, enqueuedAt: 1 });

function setup({ now = () => 1_000_000 } = {}) {
  const rust = fakeRustStore();
  const storage = createDesktopStorage({ invoke: rust.invoke });
  const ls = new Map();
  const localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
  const offline = createTokenOfflineData({ storage, localStorage, now });
  return { rust, storage, offline, ls };
}

async function seed(storage) {
  await storage.putOperations(A1, [op(A1, "o1"), op(A1, "o2")]);
  await storage.putRecords(A1, [{ id: "r1", entityType: "item", data: { text: "x" } }]);
  await storage.putOperations(A2, [op(A2, "o3")]);
}

describe("token offline data (desktop, D2)", () => {
  it("always uses the Rust store; no opt-in, nothing only in memory", () => {
    const { offline, storage } = setup();
    expect(offline.storageFor("user-a")).toBe(storage);
    expect(offline.isTrustedDevice("user-a")).toBe(true);
    expect(offline.durableSupported).toBe(false); // no opt-in UI (SR-C33 is web only)
    expect(offline.pendingInMemory("user-a")).toBe(0);
    expect(offline.trustedFlagPending("user-a")).toBe(false);
  });

  it("transient: nothing is deleted", async () => {
    const { offline, storage } = setup();
    await seed(storage);
    expect((await offline.onSessionEnded("user-a", "transient")).action).toBe("none");
    expect(await storage.loadOperations(A1)).toHaveLength(2);
  });

  it.each(["refresh_expired", "refresh_missing", "refresh_revoked", "refresh_reused", "account_inactive", null, "anything"])(
    "forced logout (%s): a token client wipes everything, engines stop first",
    async (code) => {
      const { offline, storage, rust } = setup();
      await seed(storage);
      const order = [];
      offline.attachSync({ stopAll: async () => order.push("stop"), stopScope: async () => order.push("stopScope") });
      const before = rust.state.calls.length;
      const report = await offline.onSessionEnded("user-a", code);
      expect(report.action).toBe("wipe_all");
      expect(report.lostChanges).toBe(3);
      expect(order).toEqual(["stop"]);
      expect(rust.state.calls.slice(before).map((c) => c.command)).toContain("store_wipe_all");
      expect(await rust.memory.listScopes()).toEqual([]);
    },
  );

  it("explicit logout wipes everything after stopping the engines", async () => {
    const { offline, storage, rust, ls } = setup();
    await seed(storage);
    ls.set(TOKEN_SESSION_TTL_KEY, "1000");
    const stopAll = vi.fn(async () => {
      expect(await rust.memory.listScopes()).toHaveLength(2); // nothing deleted yet
    });
    offline.attachSync({ stopAll });
    const report = await offline.onLogout();
    expect(stopAll).toHaveBeenCalledTimes(1);
    expect(report.lostChanges).toBe(3);
    expect(await rust.memory.listScopes()).toEqual([]);
    expect(ls.has(TOKEN_SESSION_TTL_KEY)).toBe(false);
    // Rust closed the session: a late engine write is refused (ScopeClosedError), not stored.
    await expect(storage.putOperations(A1, [op(A1, "late")])).rejects.toThrow(/wiped/);
  });

  it("403 of an instance: only that scope goes, and it stays closed", async () => {
    const { offline, storage, rust } = setup();
    await seed(storage);
    const stopScope = vi.fn(async () => {});
    offline.attachSync({ stopAll: async () => {}, stopScope });
    const report = await offline.onInstanceForbidden("user-a", "inst-1");
    expect(stopScope).toHaveBeenCalledWith(A1);
    expect(report).toEqual({ wiped: [A1], lostChanges: 2, blocked: [] });
    expect(await storage.loadOperations(A1)).toEqual([]);
    expect(await storage.loadOperations(A2)).toHaveLength(1);
    const wipe = rust.state.calls.find((c) => c.command === "store_wipe_scope");
    expect(wipe.args).toEqual({ scope: A1, forbidden: true });
    await expect(storage.putOperations(A1, [op(A1, "late")])).rejects.toThrow(/wiped/);
  });

  it("sign-in: retention (SR-C38) removes a copy without a sync for longer than the session TTL", async () => {
    let clock = 10 * DAY_MS;
    const { offline, storage } = setup({ now: () => clock });
    await storage.putRecords(A1, [{ id: "r1", entityType: "item", data: {} }]);
    await storage.setMeta(A1, "createdAt", clock);
    await storage.setMeta(A1, "lastSyncAt", clock);
    offline.noteSession({ refreshExpiresAt: new Date(clock + 2 * DAY_MS).toISOString() });
    clock += 3 * DAY_MS;
    await offline.onSignedIn("user-a");
    expect(await storage.listRecords(A1)).toEqual([]);
  });

  it("pendingChanges counts the queue of the user", async () => {
    const { offline, storage } = setup();
    await seed(storage);
    expect(await offline.pendingChanges("user-a")).toBe(3);
    expect(await offline.pendingChanges(null)).toBe(0);
  });
});
