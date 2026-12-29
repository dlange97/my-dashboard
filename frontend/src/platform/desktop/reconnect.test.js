// I-4 (review D1-fix2): offline with a stored session, the app refreshes on `online` and periodically, so a
// session revoked on the server ends by itself (normal expiry path: one request, its 401, forced logout + wipe).
import { describe, expect, it, vi } from "vitest";
import { installReconnect, storedSession } from "./index.js";

function harness({ stored = true, outcome = "ok" } = {}) {
  const listeners = new Set();
  const win = new EventTarget();
  const timers = { list: new Map(), next: 1 };
  const deps = {
    ipc: vi.fn(async () => ({ stored, userId: "user-a" })),
    win,
    refresh: vi.fn(async () => ({ outcome })),
    probe: vi.fn(async () => null),
    connectivity: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    intervalMs: 60_000,
    timers: {
      setInterval: (fn) => {
        const id = timers.next++;
        timers.list.set(id, fn);
        return id;
      },
      clearInterval: (id) => timers.list.delete(id),
    },
  };
  const uninstall = installReconnect(deps);
  const setOnline = (value) => listeners.forEach((fn) => fn(value));
  const tick = async () => {
    for (const fn of [...timers.list.values()]) fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { deps, uninstall, setOnline, tick, timers, win };
}

describe("reconnect (I-4)", () => {
  it("the `online` event refreshes a stored session", async () => {
    const h = harness();
    h.win.dispatchEvent(new Event("online"));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.deps.refresh).toHaveBeenCalledTimes(1);
    expect(h.deps.probe).not.toHaveBeenCalled();
  });

  it("offline: a refresh every interval until online again", async () => {
    const h = harness();
    h.setOnline(false);
    h.setOnline(false); // one timer only
    expect(h.timers.list.size).toBe(1);
    await h.tick();
    await h.tick();
    expect(h.deps.refresh).toHaveBeenCalledTimes(2);
    h.setOnline(true);
    expect(h.timers.list.size).toBe(0);
  });

  it("stored session, start offline, then online with a revoked session: one request runs the expiry path", async () => {
    const h = harness({ outcome: "expired" });
    h.setOnline(false);
    h.win.dispatchEvent(new Event("online"));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.deps.refresh).toHaveBeenCalledTimes(1);
    expect(h.deps.probe).toHaveBeenCalledTimes(1);
  });

  it("no stored session: nothing is sent", async () => {
    const h = harness({ stored: false });
    h.win.dispatchEvent(new Event("online"));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.deps.refresh).not.toHaveBeenCalled();
  });

  it("uninstall removes the listener and the timer", async () => {
    const h = harness();
    h.setOnline(false);
    h.uninstall();
    expect(h.timers.list.size).toBe(0);
    h.win.dispatchEvent(new Event("online"));
    await new Promise((r) => setTimeout(r, 0));
    expect(h.deps.refresh).not.toHaveBeenCalled();
  });
});

describe("storedSession (I-5)", () => {
  it("counts only a token of the same user", async () => {
    const ipc = vi.fn(async () => ({ stored: true, userId: "user-a" }));
    expect(await storedSession({ ipc, userId: "user-a" })).toBe(true);
    expect(await storedSession({ ipc, userId: "user-b" })).toBe(false);
    expect(await storedSession({ ipc })).toBe(false);
    expect(await storedSession({ ipc: async () => ({ stored: true }), userId: "user-a" })).toBe(false); // D1 entry
    expect(await storedSession({ ipc: async () => ({ stored: false, userId: "user-a" }), userId: "user-a" })).toBe(false);
    expect(await storedSession({ ipc: async () => Promise.reject(new Error("x")), userId: "user-a" })).toBe(false);
  });
});
