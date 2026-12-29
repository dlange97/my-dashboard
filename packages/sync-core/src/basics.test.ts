// Uses vitest globals. UUID v7, batching limits, backoff and the logout / expiry policy.
import { Backoff } from "./backoff";
import { MAX_BATCH_BYTES, planBatch, requestBytes, toWire, utf8Length } from "./batch";
import { DAY_MS, keptQueueExpired, localCopyExpired, localValidityMs, sessionEndAction } from "./policy";
import { seededRandom } from "./test/fakes";
import type { QueuedOperation } from "./types";
import { UUID_RE, uuidv7 } from "./uuid";

const op = (seq: number, text = "x"): QueuedOperation => ({
  opId: `op-${seq}`,
  deviceId: "dev",
  seq,
  instanceId: "inst-1",
  userId: "user-a",
  type: "item.update",
  entityId: `i-${seq}`,
  payload: { text },
  expected: { text: "" },
  clientAt: "2026-12-23T10:00:00.000Z",
  attempts: 0,
  enqueuedAt: 1,
  rootId: "t-1",
});

describe("uuidv7", () => {
  it("is RFC 9562 v7, time-ordered and unique", () => {
    const random = seededRandom(7);
    const a = uuidv7(Date.UTC(2026, 0, 1), random);
    const b = uuidv7(Date.UTC(2026, 0, 2), random);
    expect(a).toMatch(UUID_RE);
    expect(a[14]).toBe("7");
    expect(a < b).toBe(true);
    const many = new Set(Array.from({ length: 1000 }, () => uuidv7(0, random)));
    expect(many.size).toBe(1000); // same (or wrong) clock still unique (E5)
  });
});

describe("batching (C0 2.8: 200 ops, 256 KiB)", () => {
  it("takes at most 200 ops in seq order", () => {
    const ops = Array.from({ length: 450 }, (_, i) => op(i + 1));
    const { batch } = planBatch(ops, "c1");
    expect(batch).toHaveLength(200);
    expect(batch[0].seq).toBe(1);
  });

  it("keeps the request body within 256 KiB (UTF-8 bytes, not characters)", () => {
    const big = "ż".repeat(20_000); // 40 000 bytes per op
    const ops = Array.from({ length: 20 }, (_, i) => op(i + 1, big));
    const { batch } = planBatch(ops, "c1");
    expect(batch.length).toBeGreaterThan(0);
    expect(batch.length).toBeLessThan(20);
    expect(requestBytes({ cursor: "c1", ops: batch.map(toWire) })).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    const plusOne = ops.slice(0, batch.length + 1).map(toWire);
    expect(requestBytes({ cursor: "c1", ops: plusOne })).toBeGreaterThan(MAX_BATCH_BYTES);
  });

  it("reports an op that can never fit as oversized instead of stalling", () => {
    const { batch, oversized } = planBatch([op(1, "a".repeat(MAX_BATCH_BYTES)), op(2)], null);
    expect(oversized.map((o) => o.seq)).toEqual([1]);
    expect(batch.map((o) => o.seq)).toEqual([2]);
  });

  it("sends only the C0 fields (no user id, attempts, rootId or local times)", () => {
    expect(Object.keys(toWire(op(1))).sort()).toEqual(["clientAt", "deviceId", "entityId", "expected", "instanceId", "opId", "payload", "seq", "type"]);
  });

  it("counts UTF-8 bytes", () => {
    expect(utf8Length("aż😀")).toBe(1 + 2 + 4);
  });
});

describe("backoff (C0 4.5, SR-C16)", () => {
  it("2, 4, 8, 16, 30, 30 s without jitter, reset after success", () => {
    const backoff = new Backoff(() => 0.5);
    expect([1, 2, 3, 4, 5, 6].map(() => backoff.next())).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
    backoff.reset();
    expect(backoff.next()).toBe(2000);
  });

  it("jitter stays within +-20%", () => {
    expect(new Backoff(() => 0).next()).toBe(1600);
    expect(new Backoff(() => 0.999999).next()).toBe(2400);
  });

  it("Retry-After is a floor, capped at 15 min", () => {
    expect(new Backoff(() => 0.5).next(30)).toBe(30000);
    expect(new Backoff(() => 0.5).next(10 ** 9)).toBe(15 * 60 * 1000);
  });
});

describe("forced logout policy (P5/D8, SR-C36)", () => {
  const trusted = { persistentAllowed: true, clientType: "web" as const };
  it.each([
    ["refresh_expired", "keep_queue"],
    ["refresh_missing", "wipe_all"], // S02: expiry unknown -> wipe (matrix in hardening.test.ts)
    ["refresh_invalid", "wipe_all"],
    ["refresh_revoked", "wipe_all"],
    ["refresh_reused", "wipe_all"],
    ["account_inactive", "wipe_all"],
    ["client_type_mismatch", "wipe_all"],
    ["something_new", "wipe_all"],
    [null, "wipe_all"],
    [undefined, "wipe_all"],
    ["transient", "none"],
  ])("%s -> %s on a trusted device", (code, action) => {
    expect(sessionEndAction(code as string | null, trusted)).toBe(action);
  });

  it("without 'this is my device' even refresh_expired wipes (nothing durable may stay)", () => {
    expect(sessionEndAction("refresh_expired", { persistentAllowed: false, clientType: "web" })).toBe("wipe_all");
  });

  it("a kept queue lives 30 days from its oldest op", () => {
    const oldest = Date.UTC(2026, 0, 1);
    expect(keptQueueExpired(oldest, oldest + 30 * DAY_MS)).toBe(false);
    expect(keptQueueExpired(oldest, oldest + 30 * DAY_MS + 1)).toBe(true);
    expect(keptQueueExpired(null, oldest)).toBe(false);
  });

  it("C38: local validity = min(30 days, session TTL); day 31 expires", () => {
    const last = Date.UTC(2026, 0, 1);
    expect(localValidityMs(null)).toBe(30 * DAY_MS);
    expect(localValidityMs(7 * DAY_MS)).toBe(7 * DAY_MS);
    expect(localValidityMs(90 * DAY_MS)).toBe(30 * DAY_MS);
    expect(localCopyExpired({ lastSyncAt: last }, last + 30 * DAY_MS)).toBe(false);
    expect(localCopyExpired({ lastSyncAt: last }, last + 31 * DAY_MS)).toBe(true);
    expect(localCopyExpired({ lastSyncAt: last, sessionTtlMs: 7 * DAY_MS }, last + 8 * DAY_MS)).toBe(true);
    expect(localCopyExpired({ createdAt: last }, last + 31 * DAY_MS)).toBe(true);
  });

  it("C38: a clock set back by days cannot stretch the validity", () => {
    const last = Date.UTC(2026, 5, 1);
    expect(localCopyExpired({ lastSyncAt: last }, last - 2 * DAY_MS)).toBe(true);
    expect(localCopyExpired({ lastSyncAt: last }, last - 60 * 1000)).toBe(false); // small NTP skew is fine
  });
});
