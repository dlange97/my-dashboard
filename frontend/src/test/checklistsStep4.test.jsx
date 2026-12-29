// F7b krok 4: fixes after the security review of C-web (2026-12-24-przeglad-f7b3-cweb-bezpieczenstwo.md).
// Every case reproduces the finding first (C37 window, attention meta, `current` envelope, REST instance, Undo).
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { FakeServer } from "../../../packages/sync-core/src/test/fakes";
import { ATTENTION_META, ChecklistsProvider, useChecklists } from "../checklists/ChecklistsContext";
import { createChecklistSync } from "../offline/webSync";
import { createOfflineData, offlineData } from "../offline/offlineData";
import { buildState, ops, runItemsOf, templates } from "../checklists/model";
import { participantName } from "../checklists/people";
import api, { INSTANCE_CHANGED } from "../api/api";
import ChecklistTrashPage from "../pages/checklists/ChecklistTrashPage";
import { ToastProvider } from "../components/ui";
import { markSignedIn, trustDevice } from "./utils/offlineTrust";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const auth = vi.hoisted(() => ({ instanceId: "inst-1", permissions: ["checklists.view", "checklists.manage"] }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: auth.instanceId }, hasPermission: (p) => auth.permissions.includes(p) }),
}));

const I1 = { userId: "u1", instanceId: "inst-1" };
const I2 = { userId: "u1", instanceId: "inst-2" };

let ctx;
function Probe() {
  ctx = useChecklists();
  return null;
}

/** Real createChecklistSync on a FakeServer; `engineFor(inst-2)` can be held back (slow decrypt of a big queue). */
function gatedFactory(server, gateFor = null) {
  let release = () => {};
  const gate = new Promise((resolve) => (release = resolve));
  const factory = (options) => {
    const real = createChecklistSync({ ...options, transport: server });
    const registry = Object.create(real.registry);
    registry.engineFor = async (scope) => {
      if (gateFor && scope.instanceId === gateFor) await gate;
      return real.registry.engineFor(scope);
    };
    return { ...real, registry };
  };
  return { factory, release: () => release() };
}

const tree = (factory, children = <Probe />) => (
  <ToastProvider>
    <MemoryRouter>
      <ChecklistsProvider factory={factory}>{children}</ChecklistsProvider>
    </MemoryRouter>
  </ToastProvider>
);

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
});

async function untilReady() {
  await waitFor(() => {
    if (!ctx?.ready) throw new Error("not ready");
  });
}

beforeEach(() => {
  localStorage.clear();
  markSignedIn("u1");
  auth.instanceId = "inst-1";
  auth.permissions = ["checklists.view", "checklists.manage"];
  ctx = null;
});

afterEach(async () => {
  await offlineData().onLogout().catch(() => {});
});

describe("F7b3-01 (C37): instance switch while the new engine is not ready", () => {
  it("shows nothing of the previous instance and refuses writes until the new engine is ready", async () => {
    const server = new FakeServer();
    const { factory, release } = gatedFactory(server, "inst-2");
    const view = render(tree(factory));
    await untilReady();
    const a = ops.createTemplate({ title: "SECRET-INST-1", lines: ["x"] });
    await act(async () => {
      await ctx.enqueue(a.input, { delayMs: 10_000_000 });
    });
    expect(templates(ctx.state).map((t) => t.title)).toEqual(["SECRET-INST-1"]);

    auth.instanceId = "inst-2";
    view.rerender(tree(factory));
    await settle();
    expect(ctx.scope.instanceId).toBe("inst-2");
    expect(ctx.ready).toBe(false);
    expect(templates(ctx.state)).toEqual([]);
    expect(ctx.attention).toEqual([]);

    const b = ops.createTemplate({ title: "TYPED-IN-INST-2", lines: ["y"] });
    let queued;
    await act(async () => {
      queued = await ctx.enqueue(b.input, { delayMs: 10_000_000 });
    });
    expect(queued).toBeNull(); // C37_ENQUEUE_DURING_WINDOW: never into inst-1

    release();
    await untilReady();
    await act(async () => {
      queued = await ctx.enqueue(b.input, { delayMs: 10_000_000 });
    });
    expect(queued.instanceId).toBe("inst-2");
    expect(templates(ctx.state).map((t) => t.title)).toEqual(["TYPED-IN-INST-2"]);
    view.unmount();
  });
});

describe("F7b3-04: `current` is the server envelope", () => {
  it("the conflict text names the server state, and the stored record keeps the server rootId", async () => {
    const server = new FakeServer();
    server.serverEdit("inst-1", "r1", { templateId: "t1", title: "Run", status: "in_progress" }, "run", "t1");
    server.serverEdit("inst-1", "ri1", { runId: "r1", text: "Passport", required: true, position: "a", state: "unchecked" }, "run_item", "t1");
    const { factory } = gatedFactory(server);
    render(tree(factory));
    await untilReady();
    await act(() => ctx.syncNow()); // what an opened checklist screen does
    await waitFor(() => expect(ctx.state.run_item.get("ri1")).toBeTruthy());
    server.serverEdit("inst-1", "ri1", { state: "skipped" });
    const item = ctx.state.run_item.get("ri1");
    await act(async () => {
      // a client op with a WRONG root: the record must still be filed under the server's root
      await ctx.enqueue({ ...ops.setItemState({ id: "r1", templateId: "t1" }, item, "checked"), rootId: "client-root" }, { delayMs: 0 });
    });
    await waitFor(() => expect(ctx.attention).toHaveLength(1));
    expect(ctx.attention[0]).toMatchObject({ status: "conflict", currentState: "skipped" });
    const records = await offlineData().storageFor("u1").listRecords(I1);
    expect(records.find((r) => r.id === "ri1")).toMatchObject({ rootId: "t1", data: expect.objectContaining({ state: "skipped" }) });
  });
});

describe("F7b3-02: the attention list keeps only what its text needs", () => {
  it("no server copy (current) in the stored meta", async () => {
    const server = new FakeServer();
    server.serverEdit("inst-1", "i1", { templateId: "t1", text: "Old", required: true, position: "a" }, "item", "t1");
    const { factory } = gatedFactory(server);
    render(tree(factory));
    await untilReady();
    await act(() => ctx.syncNow()); // what an opened checklist screen does
    await waitFor(() => expect(ctx.state.item.get("i1")).toBeTruthy());
    server.serverEdit("inst-1", "i1", { text: "SERVER-SIDE-TEXT-of-someone-else" });
    await act(async () => {
      await ctx.enqueue(ops.updateItem(ctx.state.item.get("i1"), { text: "Mine" }), { delayMs: 0 });
    });
    await waitFor(() => expect(ctx.attention).toHaveLength(1));
    const stored = await offlineData().storageFor("u1").getMeta(I1, ATTENTION_META);
    expect(stored).toHaveLength(1);
    expect(stored[0]).not.toHaveProperty("current");
    expect(JSON.stringify(stored)).not.toContain("SERVER-SIDE-TEXT");
    expect(stored[0].mine).toBe("Mine"); // the user's own text stays ("Your version: …")
  });

  it("access_revoked in a NON-active instance removes that template's entries from its meta", async () => {
    const server = new FakeServer();
    const storage = offlineData().storageFor("u1");
    // inst-2 has a queued op (so syncAll visits it) and attention entries of two templates
    const pre = createChecklistSync({ userId: "u1", currentUserId: () => "u1", transport: server });
    const engine2 = await pre.registry.engineFor(I2);
    await engine2.enqueue({ type: "item.create", entityId: "i9", payload: { templateId: "t9", text: "x", position: "a" }, rootId: "t9" });
    await storage.setMeta(I2, ATTENTION_META, [
      { id: "a9", rootId: "t9", entityId: "i9", status: "rejected", at: Date.now() },
      { id: "a8", rootId: "t8", entityId: "i8", status: "rejected", at: Date.now() },
    ]);
    await pre.dispose();
    server.revokeAccess("inst-2", "t9");

    const { factory } = gatedFactory(server);
    render(tree(factory));
    await untilReady();
    await waitFor(async () => expect((await storage.getMeta(I2, ATTENTION_META))?.map((a) => a.id)).toEqual(["a8"]));
  });

  it("keep_queue (refresh_expired, trusted device) drops the attention meta with the copy", async () => {
    const idb = createFakeIndexedDB();
    const offline = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage });
    await trustDevice(offline, "u1");
    const storage = offline.storageFor("u1");
    await storage.putOperations(I1, [
      { opId: "o1", deviceId: "d", seq: 1, instanceId: "inst-1", userId: "u1", type: "item.create", entityId: "i1", payload: {}, clientAt: "x", attempts: 0, enqueuedAt: Date.now() },
    ]);
    await storage.setMeta(I1, ATTENTION_META, [{ id: "a1", mine: "secret" }]);
    const metaBefore = idb.rows("mydashboard-offline", "meta").length;
    const report = await offline.onSessionEnded("u1", "refresh_expired");
    expect(report.action).toBe("keep_queue");
    expect(idb.rows("mydashboard-offline", "ops")).toHaveLength(1);
    // attention gone, queueKeptSince added: one row less than "before minus attention plus kept-since"
    const metaAfter = idb.rows("mydashboard-offline", "meta").length;
    expect(metaAfter).toBeLessThan(metaBefore + 1);
    markSignedIn("u1");
    await offline.onSignedIn("u1");
    expect(await offline.storageFor("u1").getMeta(I1, ATTENTION_META)).toBeUndefined();
  });
});

describe("F7b3-05: checklist REST names the instance it was rendered for", () => {
  const original = global.fetch;
  afterEach(() => {
    global.fetch = original;
  });

  it.each([
    ["shareChecklistTemplate", (i) => api.shareChecklistTemplate("t1", "u2", i)],
    ["unshareChecklistTemplate", (i) => api.unshareChecklistTemplate("t1", "u2", i)],
    ["restoreChecklistTemplate", (i) => api.restoreChecklistTemplate("t1", i)],
    ["restoreChecklistRun", (i) => api.restoreChecklistRun("r1", i)],
    ["getChecklistTemplateTrash", (i) => api.getChecklistTemplateTrash({}, i)],
    ["getChecklistRunTrash", (i) => api.getChecklistRunTrash({}, i)],
    ["getShareableUsers", (i) => api.getShareableUsers({ search: "a" }, i)],
  ])("%s: refused when another tab switched the instance, refused without one", async (_name, call) => {
    localStorage.setItem("dashboard_instance_id", "inst-2"); // another tab switched
    global.fetch = vi.fn(async () => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => ({}) }));
    await expect(call("inst-1")).rejects.toMatchObject({ code: INSTANCE_CHANGED });
    await expect(call(undefined)).rejects.toMatchObject({ code: INSTANCE_CHANGED });
    expect(global.fetch).not.toHaveBeenCalled();
    await call("inst-2");
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][1].headers).toMatchObject({ "X-Instance-Id": "inst-2" });
  });
});

describe("F7b3-06: trash and Undo", () => {
  it("Restore is not offered without checklists.manage", async () => {
    auth.permissions = ["checklists.view"];
    const client = {
      getChecklistTemplateTrash: vi.fn().mockResolvedValue({ items: [{ id: "t1", title: "Old trip", deletedAt: new Date().toISOString() }] }),
      getChecklistRunTrash: vi.fn().mockResolvedValue({ items: [] }),
    };
    const { factory } = gatedFactory(new FakeServer());
    render(tree(factory, <><Probe /><ChecklistTrashPage client={client} /></>));
    expect(await screen.findByText("Old trip")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Restore/ })).not.toBeInTheDocument();
    expect(client.getChecklistTemplateTrash).toHaveBeenCalledWith({}, "inst-1");
  });

  it("L0W-06: a failed reload (403) drops the list instead of keeping it", async () => {
    auth.permissions = ["checklists.view"];
    const client = {
      getChecklistTemplateTrash: vi
        .fn()
        .mockResolvedValueOnce({ items: [{ id: "t1", title: "Old trip", deletedAt: new Date().toISOString() }] })
        .mockRejectedValue(Object.assign(new Error("forbidden"), { status: 403 })),
      getChecklistRunTrash: vi.fn().mockResolvedValue({ items: [] }),
    };
    const { factory } = gatedFactory(new FakeServer());
    render(tree(factory, <><Probe /><ChecklistTrashPage client={client} /></>));
    expect(await screen.findByText("Old trip")).toBeInTheDocument();

    // back online: the trash reloads and the server refuses
    act(() => window.dispatchEvent(new Event("offline")));
    act(() => window.dispatchEvent(new Event("online")));

    await waitFor(() => expect(client.getChecklistTemplateTrash).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Old trip")).not.toBeInTheDocument());
  });

  it("Undo does not take back an op that is in a batch on the wire", async () => {
    const server = new FakeServer();
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const realPush = server.push.bind(server);
    server.push = async (scope, request) => {
      await gate;
      return realPush(scope, request);
    };
    const { factory } = gatedFactory(server);
    render(tree(factory));
    await untilReady();
    let op;
    await act(async () => {
      op = await ctx.enqueue(ops.createTemplate({ title: "Going", lines: ["a"] }).input, { delayMs: 0 });
    });
    await waitFor(() => expect(server.pushes.length).toBe(0)); // push waits at the gate (recorded after it)
    await settle();
    let taken;
    await act(async () => {
      taken = await ctx.takeBack(op);
    });
    expect(taken).toBe(false);
    release();
    await waitFor(() => expect(server.records.has(op.entityId)).toBe(true));
  });
});

describe("contract: participant names and the server snapshot of run.start", () => {
  it("displayName is nullable: trimmed name, then the e-mail, then a generic text", () => {
    const t = (_k, fallback) => fallback;
    expect(participantName({ userId: "u2", displayName: "  Ola N  " }, { t })).toBe("Ola N");
    expect(participantName({ userId: "u2", displayName: null }, { t, users: [{ id: "u2", email: "ola@example.test" }] })).toBe("ola@example.test");
    expect(participantName({ userId: "u2", displayName: "" }, { t })).toBe("Unknown user");
    expect(participantName(null, { t })).toBe("Unknown user");
  });

  it("run items come from the feed once the server has the run (it builds the snapshot itself)", () => {
    const records = [
      { id: "r1", entityType: "run", data: { templateId: "t1", title: "Run", status: "in_progress" } },
      { id: "s-a", entityType: "run_item", data: { runId: "r1", text: "Server A", position: "a", state: "unchecked" } },
      { id: "s-b", entityType: "run_item", data: { runId: "r1", text: "Server B", position: "b", state: "unchecked" } },
    ];
    // the run.start op is still queued (e.g. its result was lost) with the client's own snapshot
    const start = { opId: "o1", type: "run.start", entityId: "r1", rootId: "t1", payload: { templateId: "t1", items: [{ id: "c-1", text: "Client only", position: "a" }] } };
    const state = buildState(records, [start], "u1");
    expect(runItemsOf(state, "r1").map((i) => i.text)).toEqual(["Server A", "Server B"]);
    // before the server knows it, the client snapshot is the optimistic view
    expect(runItemsOf(buildState([], [start], "u1"), "r1").map((i) => i.text)).toEqual(["Client only"]);
  });
});
