// Uses vitest globals. F7b krok 6 (re-review F7b5, H5-01): reload() started while enqueue waits for putOperations
// must not swap in a copy without the new op (PoC poc-f7b5b: `mem 0 disk 1`, E8 broken).
import { MemoryStorage } from "./memoryStorage";
import { OperationQueue } from "./queue";
import { ManualClock, seededRandom } from "./test/fakes";
import type { Scope, StoragePort } from "./types";

const S: Scope = { userId: "user-a", instanceId: "inst-1" };
const id = (n: number) => `01a2a9f8-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** Storage whose putOperations and getMeta(deviceId) can be held at a chosen moment. */
function heldStorage(base: MemoryStorage) {
  const ctl = { holdPut: false, holdMeta: false, metaReleased: false, relPut: () => {}, relMeta: () => {}, putIn: () => {}, metaIn: () => {} };
  const releaseMeta = () => {
    ctl.metaReleased = true; // a hold that has not started yet will not happen
    ctl.relMeta();
  };
  const putEntered = new Promise<void>((r) => (ctl.putIn = r));
  const metaEntered = new Promise<void>((r) => (ctl.metaIn = r));
  const storage = new Proxy(base, {
    get(target, key) {
      if (key === "putOperations")
        return async (...args: Parameters<StoragePort["putOperations"]>) => {
          if (ctl.holdPut) {
            ctl.holdPut = false;
            ctl.putIn();
            await new Promise<void>((r) => (ctl.relPut = r));
          }
          return target.putOperations(...args);
        };
      if (key === "getMeta")
        return async (scope: Scope, metaKey: string) => {
          if (ctl.holdMeta && !ctl.metaReleased && metaKey === "deviceId") {
            ctl.holdMeta = false;
            ctl.metaIn();
            await new Promise<void>((r) => (ctl.relMeta = r));
          }
          return target.getMeta(scope, metaKey);
        };
      const value = (target as unknown as Record<string | symbol, unknown>)[key];
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as unknown as StoragePort;
  return { storage, ctl, putEntered, metaEntered, releaseMeta };
}

describe("H5-01: the queue serialises enqueue, remove, markAttempted and reload", () => {
  it("F7B5B: a reload started during enqueue keeps the new op (memory = disk) and E8 still cancels create + delete", async () => {
    const base = new MemoryStorage();
    const { storage, ctl, putEntered, releaseMeta } = heldStorage(base);
    const q = new OperationQueue(S, storage, new ManualClock(), seededRandom());
    await q.load();
    ctl.holdPut = true;
    const e = q.enqueue({ type: "item.create", entityId: id(1), payload: { text: "a" } });
    await putEntered; // the op is being written
    ctl.holdMeta = true;
    const r = q.reload(); // must wait for the enqueue now (it no longer reads the store halfway)
    ctl.relPut();
    await e;
    releaseMeta(); // in case the reload got as far as getMeta (before the fix it did)
    await r;
    expect(q.size).toBe(1);
    expect(await base.loadOperations(S)).toHaveLength(1);
    // E8: deleting the locally created item cancels both, nothing reaches the server
    expect(await q.enqueue({ type: "item.delete", entityId: id(1), payload: {} })).toBeNull();
    expect(q.size).toBe(0);
    expect(await base.loadOperations(S)).toHaveLength(0);
  });

  it("an enqueue started during a reload lands in the new copy", async () => {
    const base = new MemoryStorage();
    const { storage, ctl, metaEntered, releaseMeta } = heldStorage(base);
    const q = new OperationQueue(S, storage, new ManualClock(), seededRandom());
    await q.load();
    ctl.holdMeta = true;
    const r = q.reload();
    await metaEntered;
    const e = q.enqueue({ type: "item.create", entityId: id(2), payload: { text: "b" } });
    releaseMeta();
    await r;
    await e;
    expect(q.all().map((op) => op.entityId)).toEqual([id(2)]);
    expect(await base.loadOperations(S)).toHaveLength(1);
  });

  it("a failing step does not block the next ones", async () => {
    const base = new MemoryStorage();
    const q = new OperationQueue(S, base, new ManualClock(), seededRandom());
    await q.load();
    const real = base.loadOperations.bind(base);
    base.loadOperations = async () => {
      throw new Error("disk busy");
    };
    await expect(q.reload()).rejects.toThrow("disk busy");
    base.loadOperations = real;
    expect(await q.enqueue({ type: "item.create", entityId: id(3), payload: { text: "c" } })).not.toBeNull();
    await q.reload();
    expect(q.size).toBe(1);
  });
});
