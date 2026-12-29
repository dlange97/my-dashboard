// F7b krok 5 (re-review F7b4): meta guard after keep_queue (H4-05), Undo without checklists.manage and the
// restore after "Move to trash" only once the delete was sent (H4-02).
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { SyncEngine } from "@mydashboard/sync-core";
import { FakeServer } from "../../../packages/sync-core/src/test/fakes";
import { ATTENTION_META, ChecklistsProvider } from "../checklists/ChecklistsContext";
import { createChecklistSync } from "../offline/webSync";
import { createOfflineData, offlineData } from "../offline/offlineData";
import { DATA_DB } from "../offline/encryptedStorage";
import ChecklistRunPage from "../pages/checklists/ChecklistRunPage";
import ChecklistTemplatePage from "../pages/checklists/ChecklistTemplatePage";
import ChecklistsIndexPage from "../pages/checklists/ChecklistsIndexPage";
import { ToastProvider } from "../components/ui";
import { markSignedIn, trustDevice } from "./utils/offlineTrust";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const restoreSpy = vi.hoisted(() => vi.fn());
vi.mock("../api/api", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, default: { ...actual.default, restoreChecklistTemplate: (...args) => restoreSpy(...args) } };
});

const auth = vi.hoisted(() => ({ permissions: ["checklists.view", "checklists.manage"] }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: "inst-1" }, hasPermission: (p) => auth.permissions.includes(p) }),
}));

const I1 = { userId: "u1", instanceId: "inst-1" };

/** Meta a scope may keep after keep_queue: the queue's own bookkeeping only (C36). */
const QUEUE_META = new Set(["deviceId", "seq", "queueKeptSince", "createdAt", "clockHighWater", "resetRequired"]);

describe("H4-05: after keep_queue only queue meta stays", () => {
  it("guard: a new app meta key that copies server data fails this test until it is in APP_SCOPE_META", async () => {
    localStorage.clear();
    const idb = createFakeIndexedDB();
    const offline = createOfflineData({ indexedDB: idb, crypto: window.crypto, localStorage });
    await trustDevice(offline, "u1");
    const storage = offline.storageFor("u1");
    const server = new FakeServer();
    server.serverEdit("inst-1", "t1", { title: "Trip" }, "template", "t1");
    const engine = new SyncEngine({ scope: I1, storage, transport: server, session: { currentUserId: () => "u1" } });
    await engine.init();
    await engine.enqueue({ type: "item.create", entityId: "i1", payload: { templateId: "t1", text: "x", position: "a" }, rootId: "t1" });
    server.failures.push({ ok: false, kind: "transient" }); // the op stays queued
    await engine.sync();
    await engine.stop();
    const engine2 = new SyncEngine({ scope: I1, storage, transport: server, session: { currentUserId: () => "u1" } });
    await engine2.init();
    await engine2.sync(); // cursor, lastSyncAt, records
    await engine2.enqueue({ type: "item.create", entityId: "i2", payload: { templateId: "t1", text: "y", position: "b" }, rootId: "t1" });
    await engine2.stop();
    await storage.setMeta(I1, ATTENTION_META, [{ id: "a1", mine: "x" }]);
    const metaIds = () => idb.rows(DATA_DB, "meta").filter((row) => row.scope === "u1|inst-1").map((row) => row.id);
    expect(metaIds()).toEqual(expect.arrayContaining(["cursor", "lastSyncAt", ATTENTION_META]));

    const report = await offline.onSessionEnded("u1", "refresh_expired");
    expect(report.action).toBe("keep_queue");
    const left = metaIds();
    expect(left.filter((id) => !QUEUE_META.has(id))).toEqual([]);
    expect(idb.rows(DATA_DB, "ops").length).toBeGreaterThan(0);
  });
});

describe("H4-02: inverse ops respect permissions and order", () => {
  let server;
  const factory = (options) => createChecklistSync({ ...options, transport: server });
  const renderAt = (path) =>
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <ChecklistsProvider factory={factory}>
            <main>
              <Routes>
                <Route path="/checklists" element={<ChecklistsIndexPage />} />
                <Route path="/checklists/runs/:runId" element={<ChecklistRunPage />} />
                <Route path="/checklists/:templateId" element={<ChecklistTemplatePage />} />
              </Routes>
            </main>
          </ChecklistsProvider>
        </MemoryRouter>
      </ToastProvider>,
    );

  beforeEach(() => {
    localStorage.clear();
    markSignedIn("u1");
    restoreSpy.mockReset();
    auth.permissions = ["checklists.view", "checklists.manage"];
    server = new FakeServer();
    server.serverEdit("inst-1", "t1", { title: "Trip", ownerUserId: "u1", deletedAt: null, shareCount: 0, activeRunCount: 0 }, "template", "t1");
    server.serverEdit("inst-1", "i1", { templateId: "t1", text: "Passport", required: true, position: "a" }, "item", "t1");
    server.serverEdit("inst-1", "r1", { templateId: "t1", title: "Trip run", status: "in_progress", deletedAt: null }, "run", "t1");
    server.serverEdit("inst-1", "ri1", { runId: "r1", text: "Passport", required: true, position: "a", state: "checked" }, "run_item", "t1");
  });

  afterEach(async () => {
    await offlineData().onLogout().catch(() => {});
  });

  it("view only: Finish shows a note instead of Undo (run.reopen needs checklists.manage)", async () => {
    auth.permissions = ["checklists.view"];
    const user = userEvent.setup();
    renderAt("/checklists/runs/r1");
    await screen.findByRole("checkbox", { name: /Passport/ });
    await user.click(screen.getAllByRole("button", { name: /^Finish/ })[0]);
    expect(await screen.findByText(/Only people who manage checklists can reopen it/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("with manage: Finish still offers Undo", async () => {
    const user = userEvent.setup();
    renderAt("/checklists/runs/r1");
    await screen.findByRole("checkbox", { name: /Passport/ });
    await user.click(screen.getAllByRole("button", { name: /^Finish/ })[0]);
    expect(await screen.findByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("Undo of Move to trash does not restore while the delete has not been sent", async () => {
    const user = userEvent.setup();
    renderAt("/checklists/t1");
    await screen.findByRole("heading", { level: 1, name: "Trip" });
    // the server is unreachable from now on: the delete leaves once (attempts > 0), then waits for a retry
    for (let i = 0; i < 10; i += 1) server.failures.push({ ok: false, kind: "transient" });
    await user.click(screen.getByRole("button", { name: /Actions for checklist/ }));
    await user.click(await screen.findByRole("menuitem", { name: /Move to trash/ }));
    const confirm = screen.queryByRole("dialog");
    if (confirm) await user.click(within(confirm).getByRole("button", { name: "Move to trash" }));
    const undo = await screen.findByRole("button", { name: "Undo" });
    // let the delayed delete go out (and fail)
    await waitFor(() => expect(server.pushes.some((p) => p.request.ops.some((op) => op.type === "template.delete"))).toBe(true), { timeout: 12_000 });
    await user.click(undo);
    expect(await screen.findByText(/hasn't been sent yet/)).toBeInTheDocument();
    expect(restoreSpy).not.toHaveBeenCalled();
  }, 20_000);
});
