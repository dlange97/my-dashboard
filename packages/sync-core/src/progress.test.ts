// Uses vitest globals. F7b step 2: O-6 (send progress for "Send and turn off" / sign-out) and O-2 helpers.
import { MemoryStorage } from "./memoryStorage";
import { SyncRegistry } from "./registry";
import { ManualClock, seededRandom } from "./test/fakes";
import type { Scope, TransportPort } from "./types";

const A1: Scope = { userId: "user-a", instanceId: "i1" };
const A2: Scope = { userId: "user-a", instanceId: "i2" };
const B1: Scope = { userId: "user-b", instanceId: "i1" };

/** Answers every pushed op as applied; `failAfter` batches succeed, then the network is gone. */
function transport(failAfter = Infinity): TransportPort & { batches: number } {
  const t = {
    batches: 0,
    async push(_scope: Scope, body: { ops: { opId: string }[] }) {
      t.batches += 1;
      if (t.batches > failAfter) return { ok: false as const, kind: "transient" as const };
      return { ok: true as const, data: { results: body.ops.map((op) => ({ opId: op.opId, status: "applied" as const })), changes: [], hasMore: false, cursor: "c" } };
    },
    async pull() {
      return { ok: true as const, data: { changes: [], hasMore: false, cursor: "c" } };
    },
  };
  return t as never;
}

function registry(storage: MemoryStorage, port: TransportPort, user: string | null = "user-a") {
  return new SyncRegistry({
    storage,
    transport: port,
    session: { currentUserId: () => user },
    clock: new ManualClock(),
    random: seededRandom(),
    jitterRandom: () => 0.5,
    limits: { maxOps: 2, maxBytes: 256 * 1024 },
  });
}

async function fill(reg: SyncRegistry, scope: Scope, n: number) {
  const engine = await reg.engineFor(scope);
  for (let i = 0; i < n; i += 1) await engine.enqueue({ type: "run_item.set_state", entityId: `${scope.instanceId}-${i}`, payload: { state: "checked" } });
}

describe("SyncRegistry.flush (O-6)", () => {
  it("sends every queue of the signed-in user and reports sent of total, monotonically", async () => {
    const storage = new MemoryStorage();
    const reg = registry(storage, transport());
    await fill(reg, A1, 3);
    await fill(reg, A2, 2);
    const progress: string[] = [];
    const result = await reg.flush((p) => progress.push(`${p.sent}/${p.total}`));
    expect(result).toEqual({ sent: 5, total: 5, failed: 0 });
    expect(progress[0]).toBe("0/5");
    expect(progress.at(-1)).toBe("5/5");
    const sent = progress.map((p) => Number(p.split("/")[0]));
    expect(sent).toEqual([...sent].sort((a, b) => a - b));
    expect(progress.length).toBeGreaterThan(2); // batches of 2: intermediate steps are visible
  });

  it("network lost midway: the rest is reported as failed and stays queued", async () => {
    const storage = new MemoryStorage();
    const reg = registry(storage, transport(1));
    await fill(reg, A1, 5);
    const result = await reg.flush();
    expect(result).toEqual({ sent: 2, total: 5, failed: 3 });
    expect(await storage.loadOperations(A1)).toHaveLength(3);
  });

  it("never sends another user's queue and does nothing when signed out", async () => {
    const storage = new MemoryStorage();
    const regB = registry(storage, transport(), "user-b");
    await fill(regB, B1, 2);
    const port = transport();
    expect(await registry(storage, port).flush()).toEqual({ sent: 0, total: 0, failed: 0 });
    expect(await registry(storage, port, null).flush()).toEqual({ sent: 0, total: 0, failed: 0 });
    expect(port.batches).toBe(0);
  });
});

describe("MemoryStorage helpers (O-2, beforeunload)", () => {
  it("exportScope copies ops, records and meta; pendingCountSync counts one user's ops", async () => {
    const storage = new MemoryStorage();
    const reg = registry(storage, transport());
    await fill(reg, A1, 2);
    await storage.putRecords(A1, [{ id: "r", entityType: "template", data: { title: "t" } } as never]);
    await storage.setMeta(A1, "cursor", "c9");
    const exported = storage.exportScope(A1);
    expect(exported.ops).toHaveLength(2);
    expect(exported.records.map((r) => r.id)).toEqual(["r"]);
    expect(exported.meta).toContainEqual(["cursor", "c9"]);
    exported.ops[0].entityId = "changed";
    expect((await storage.loadOperations(A1)).some((op) => op.entityId === "changed")).toBe(false);
    expect(storage.pendingCountSync("user-a")).toBe(2);
    expect(storage.pendingCountSync("user-b")).toBe(0);
  });
});
