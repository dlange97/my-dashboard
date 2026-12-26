// Uses vitest globals (describe/it/expect): the package has no node_modules of its own.
import { MemoryStorage } from "./memoryStorage";
import { MAX_QUEUE_SIZE, OperationQueue, QueueLimitError } from "./queue";
import { ManualClock, seededRandom } from "./test/fakes";
import { UUID_RE } from "./uuid";

const A = { userId: "user-a", instanceId: "inst-1" };

async function makeQueue(storage = new MemoryStorage(), clock = new ManualClock()) {
  const queue = new OperationQueue(A, storage, clock, seededRandom());
  await queue.load();
  return { queue, storage, clock };
}

describe("OperationQueue (C0 4.2)", () => {
  it("builds C0 operations: UUID v7 opId, deviceId, increasing seq, instance, expected per field", async () => {
    const { queue } = await makeQueue();
    const a = await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "checked" }, expected: { state: "unchecked" } });
    const b = await queue.enqueue({ type: "run_item.set_state", entityId: "ri-2", payload: { state: "skipped" }, expected: { state: "unchecked" } });
    expect(a?.opId).toMatch(UUID_RE);
    expect(a?.opId[14]).toBe("7");
    expect(a?.deviceId).toMatch(UUID_RE);
    expect(b?.deviceId).toBe(a?.deviceId);
    expect([a?.seq, b?.seq]).toEqual([1, 2]);
    expect(a).toMatchObject({ instanceId: "inst-1", userId: "user-a", expected: { state: "unchecked" }, attempts: 0 });
  });

  it("check -> uncheck -> check before sending = one op with the ORIGINAL expected", async () => {
    const { queue } = await makeQueue();
    await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "checked" }, expected: { state: "unchecked" } });
    await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "skipped" }, expected: { state: "checked" } });
    await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "checked" }, expected: { state: "skipped" } });
    expect(queue.all()).toHaveLength(1);
    expect(queue.all()[0]).toMatchObject({ payload: { state: "checked" }, expected: { state: "unchecked" } });
  });

  it("a change back to the pre-queue value removes the op completely", async () => {
    const { queue } = await makeQueue();
    await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "checked" }, expected: { state: "unchecked" } });
    const back = await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "unchecked" }, expected: { state: "checked" } });
    expect(back).toBeNull();
    expect(queue.size).toBe(0);
  });

  it("E8: create + edits + delete before sending leave nothing (children included)", async () => {
    const { queue, storage } = await makeQueue();
    await queue.enqueue({ type: "template.create", entityId: "t-1", payload: { title: "Pakowanie" } });
    await queue.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "Paszport" }, rootId: "t-1" });
    await queue.enqueue({ type: "template.update", entityId: "t-1", payload: { title: "Wyjazd" }, expected: { title: "Pakowanie" } });
    expect(await queue.enqueue({ type: "template.delete", entityId: "t-1" })).toBeNull();
    expect(queue.size).toBe(0);
    expect(await storage.loadOperations(A)).toHaveLength(0);
  });

  it("an update of a record created in the queue folds into the create", async () => {
    const { queue } = await makeQueue();
    await queue.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "Pasz" } });
    await queue.enqueue({ type: "item.update", entityId: "i-1", payload: { text: "Paszport" }, expected: { text: "Pasz" } });
    expect(queue.all()).toEqual([expect.objectContaining({ type: "item.create", payload: { text: "Paszport" } })]);
  });

  it("a sent op is immutable: later changes append a new op (same opId must keep its body)", async () => {
    const { queue } = await makeQueue();
    const sent = await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "checked" }, expected: { state: "unchecked" } });
    await queue.markAttempted([sent!.opId]);
    await queue.enqueue({ type: "run_item.set_state", entityId: "ri-1", payload: { state: "skipped" }, expected: { state: "checked" } });
    expect(queue.all().map((op) => op.payload.state)).toEqual(["checked", "skipped"]);
    expect(queue.all()[0].attempts).toBe(1);
  });

  it("delete of an entity whose create was already sent is queued (server must hear it)", async () => {
    const { queue } = await makeQueue();
    const create = await queue.enqueue({ type: "item.create", entityId: "i-1", payload: { text: "x" } });
    await queue.markAttempted([create!.opId]);
    await queue.enqueue({ type: "item.update", entityId: "i-1", payload: { text: "y" }, expected: { text: "x" } });
    await queue.enqueue({ type: "item.delete", entityId: "i-1" });
    expect(queue.all().map((op) => op.type)).toEqual(["item.create", "item.delete"]);
  });

  it("moves of the same record replace each other (no expected)", async () => {
    const { queue } = await makeQueue();
    await queue.enqueue({ type: "item.move", entityId: "i-1", payload: { rank: "b" } });
    await queue.enqueue({ type: "item.move", entityId: "i-1", payload: { rank: "c" } });
    expect(queue.all()).toEqual([expect.objectContaining({ payload: { rank: "c" } })]);
    expect(queue.all()[0].expected).toBeUndefined();
  });

  it("survives a restart: ops, seq and deviceId come back from storage, seq keeps growing", async () => {
    const storage = new MemoryStorage();
    const first = await makeQueue(storage);
    await first.queue.enqueue({ type: "run.complete", entityId: "r-1", payload: { status: "completed" }, expected: { status: "in_progress" } });
    const again = await makeQueue(storage);
    expect(again.queue.size).toBe(1);
    expect(again.queue.device).toBe(first.queue.device);
    const next = await again.queue.enqueue({ type: "run.update", entityId: "r-1", payload: { title: "x" }, expected: { title: "y" } });
    expect(next?.seq).toBe(2);
  });

  it("C37: never loads ops of another user or instance, whatever the storage returns", async () => {
    const storage = new MemoryStorage();
    await storage.putOperations(A, [
      { opId: "x", deviceId: "d", seq: 1, instanceId: "inst-2", userId: "user-a", type: "item.delete", entityId: "i", payload: {}, clientAt: "", attempts: 0, enqueuedAt: 0 },
      { opId: "y", deviceId: "d", seq: 2, instanceId: "inst-1", userId: "user-b", type: "item.delete", entityId: "i", payload: {}, clientAt: "", attempts: 0, enqueuedAt: 0 },
    ]);
    const { queue } = await makeQueue(storage);
    expect(queue.size).toBe(0);
  });

  it(`E12: refuses op number ${MAX_QUEUE_SIZE + 1}`, async () => {
    const { queue } = await makeQueue();
    for (let i = 0; i < MAX_QUEUE_SIZE; i += 1) {
      await queue.enqueue({ type: "item.delete", entityId: `i-${i}` });
    }
    await expect(queue.enqueue({ type: "item.delete", entityId: "one-more" })).rejects.toBeInstanceOf(QueueLimitError);
    expect(queue.size).toBe(MAX_QUEUE_SIZE);
  });
});
