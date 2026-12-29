// The checklist feed is downloaded only where checklists are shown. A device without "this is my device" keeps no
// cursor, so every page load that pulls costs one of the 60 full downloads per hour (checklist_reset).
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { FakeServer } from "../../../packages/sync-core/src/test/fakes";
import api, { ApiError } from "../api/api";
import { ChecklistsProvider, useChecklists } from "../checklists/ChecklistsContext";
import { ops } from "../checklists/model";
import ChecklistsSummary from "../components/checklists/ChecklistsSummary";
import TodoLinkBadges from "../components/todolist/TodoLinkBadges";
import { ToastProvider } from "../components/ui";
import { emitLive } from "../live/liveStore";
import { createOfflineData, offlineData } from "../offline/offlineData";
import { createChecklistSync } from "../offline/webSync";
import ChecklistRunPage from "../pages/checklists/ChecklistRunPage";
import ChecklistsIndexPage from "../pages/checklists/ChecklistsIndexPage";
import { createFakeIndexedDB } from "./mocks/fakeIndexedDB";
import { markSignedIn, trustDevice } from "./utils/offlineTrust";
import { QueryWrapper } from "./utils/queryClient";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
const trusted = vi.hoisted(() => ({ offline: null }));
// the app-wide offline data on a trusted device (encrypted IndexedDB) instead of the memory-only one of jsdom
vi.mock("../offline/offlineData", async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, offlineData: () => trusted.offline ?? original.offlineData() };
});
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: "inst-1" }, hasPermission: () => true }),
}));

const I1 = { userId: "u1", instanceId: "inst-1" };
const I2 = { userId: "u1", instanceId: "inst-2" };

let ctx;
let server;
function Probe() {
  ctx = useChecklists();
  return null;
}

function show(children = null, { path = "/", strict = false } = {}) {
  const factory = (options) => createChecklistSync({ ...options, transport: server });
  const Mode = strict ? React.StrictMode : React.Fragment;
  return render(
    <Mode>
      <QueryWrapper>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <ChecklistsProvider factory={factory}>
              <Probe />
              {children}
            </ChecklistsProvider>
          </MemoryRouter>
        </ToastProvider>
      </QueryWrapper>
    </Mode>,
  );
}

const settle = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
});
const untilReady = () => waitFor(() => expect(ctx?.ready).toBe(true));
const runOnServer = (id = "r1", title = "Trip") => {
  server.serverEdit("inst-1", id, { templateId: "t1", title, status: "in_progress", startedByUserId: "u1", startedAt: "2026-12-29T10:00:00Z", deletedAt: null }, "run", "t1");
  server.serverEdit("inst-1", `${id}-i1`, { runId: id, text: "Passport", required: true, position: "a", state: "checked", adHoc: false }, "run_item", "t1");
  server.serverEdit("inst-1", `${id}-i2`, { runId: id, text: "Tickets", required: true, position: "b", state: "unchecked", adHoc: false }, "run_item", "t1");
};
const restRun = (extra = {}) => ({ id: "r1", title: "Trip", status: "in_progress", itemCount: 5, checkedCount: 2, skippedCount: 1, ...extra });
const page = (items, total = items.length) => ({ items, pagination: { page: 1, perPage: 100, total, totalPages: 1 } });

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  markSignedIn("u1");
  ctx = null;
  server = new FakeServer();
});

afterEach(async () => {
  await offlineData().onLogout().catch(() => {});
  trusted.offline = null;
});

describe("no download outside the checklist screens", () => {
  it("loading any other screen again and again pulls nothing", async () => {
    runOnServer();
    for (let i = 0; i < 12; i += 1) {
      const view = show(<p>Notes</p>);
      await untilReady();
      await settle();
      view.unmount();
    }
    expect(server.pulls).toHaveLength(0);
    expect(server.pushes).toHaveLength(0);
  });

  it("a checklist screen downloads once, also in StrictMode, and shows no false empty state first", async () => {
    runOnServer();
    const original = server.pull.bind(server);
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    vi.spyOn(server, "pull").mockImplementation(async (...args) => {
      await gate;
      return original(...args);
    });
    show(<ChecklistsIndexPage />, { strict: true });
    await untilReady();
    await settle();
    expect(screen.queryByText("No checklists yet")).not.toBeInTheDocument();
    await act(async () => release());
    expect(await screen.findByText("Trip")).toBeInTheDocument();
    await settle();
    expect(server.pulls.filter((p) => p.cursor === null)).toHaveLength(1);
    expect(server.pulls).toHaveLength(1);
  });

  it("the run page does not say 'not found' while the first download is running", async () => {
    runOnServer();
    const original = server.pull.bind(server);
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    vi.spyOn(server, "pull").mockImplementation(async (...args) => {
      await gate;
      return original(...args);
    });
    show(<Routes><Route path="/checklists/runs/:runId" element={<ChecklistRunPage />} /></Routes>, { path: "/checklists/runs/r1" });
    await untilReady();
    await settle();
    expect(screen.queryByText(/^Not found/)).not.toBeInTheDocument();
    await act(async () => release());
    expect(await screen.findByText("Passport")).toBeInTheDocument();
  });

  it("the first download that fails ends the skeleton (the sync status says why)", async () => {
    server.failures.push({ ok: false, kind: "rate_limited", retryAfter: 600 });
    show(<ChecklistsIndexPage />);
    expect(await screen.findByRole("heading", { name: "My lists" })).toBeInTheDocument();
    expect(ctx.status.state).toBe("retrying");
    expect(screen.getByText("Your checklists could not be loaded")).toBeInTheDocument();
    expect(screen.queryByText("No checklists yet")).toBeNull();
  });

  it("coming back to checklists brings what changed meanwhile, without a second full download", async () => {
    runOnServer();
    let visible;
    function Switch() {
      const [on, setOn] = React.useState(true);
      visible = setOn;
      return on ? <ChecklistsIndexPage /> : <p>Notes</p>;
    }
    show(<Switch />);
    expect(await screen.findByText("Trip")).toBeInTheDocument();
    act(() => visible(false));
    runOnServer("r2", "Camping");
    act(() => emitLive("checklist", { instanceId: "inst-1" }));
    await settle();
    expect(server.pulls).toHaveLength(1);
    act(() => visible(true));
    expect(await screen.findByText("Camping")).toBeInTheDocument();
    expect(server.pulls.filter((p) => p.cursor === null)).toHaveLength(1);
  });
});

describe("a queue waiting on a trusted device leaves from any screen", () => {
  const trust = async () => {
    trusted.offline = createOfflineData({ indexedDB: createFakeIndexedDB(), crypto: window.crypto, localStorage });
    await trustDevice(trusted.offline, "u1");
  };
  const queueOn = async (scope, title) => {
    const { registry, dispose } = createChecklistSync({ userId: "u1", transport: new FakeServer(), currentUserId: () => "u1" });
    const engine = await registry.engineFor(scope);
    await engine.enqueue(ops.createTemplate({ title, lines: ["x"] }).input);
    await dispose();
  };

  it("of the active and of another instance", async () => {
    await trust();
    await queueOn(I1, "Here");
    await queueOn(I2, "There");
    show(<p>Notes</p>);
    await waitFor(() => expect(server.pushes.map((p) => p.scope.instanceId).sort()).toEqual(["inst-1", "inst-2"]));
    await waitFor(() => expect(ctx.status.pending).toBe(0));
  });

  it("without a queue the trusted device pulls nothing either", async () => {
    await trust();
    show(<p>Notes</p>);
    await untilReady();
    await settle();
    expect(server.pulls).toHaveLength(0);
  });

  it("P-01: a kept copy is refreshed on any screen with one incremental pull", async () => {
    await trust();
    runOnServer();
    const first = show(<ChecklistsIndexPage />);
    expect(await screen.findByText("Trip")).toBeInTheDocument();
    await settle();
    first.unmount();
    await settle();
    server.pulls.length = 0;
    show(<p>Notes</p>);
    await waitFor(() => expect(server.pulls).toHaveLength(1));
    expect(server.pulls[0].cursor).not.toBeNull();
    await settle();
    expect(server.pulls).toHaveLength(1);
  });
});

describe("dashboard tile and task badges", () => {
  it("the tile reads the runs in progress over REST and follows the live hint", async () => {
    const get = vi.spyOn(api, "getChecklistRunsInProgress").mockResolvedValue(page([restRun()]));
    show(<ChecklistsSummary />);
    expect(await screen.findByRole("link", { name: "Trip" })).toHaveAttribute("href", "/checklists/runs/r1");
    expect(screen.getByText("Done 3 of 5")).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("inst-1");
    get.mockResolvedValue(page([restRun({ checkedCount: 4 })]));
    act(() => emitLive("checklist", { instanceId: "inst-2" }));
    await settle();
    expect(get).toHaveBeenCalledTimes(1);
    act(() => emitLive("checklist", { instanceId: "inst-1" }));
    expect(await screen.findByText("Done 5 of 5")).toBeInTheDocument();
    expect(server.pulls).toHaveLength(0);
  });

  it("a failing request shows the error of the tile, not an empty list", async () => {
    vi.spyOn(api, "getChecklistRunsInProgress").mockRejectedValue(new ApiError({ status: 403, message: "no" }));
    show(<ChecklistsSummary />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Nothing in progress.")).not.toBeInTheDocument();
  });

  it("with a local copy the tile uses it and keeps it fresh with incremental pulls only", async () => {
    runOnServer();
    const get = vi.spyOn(api, "getChecklistRunsInProgress").mockResolvedValue(page([]));
    let toTile;
    function Switch() {
      const [tile, setTile] = React.useState(false);
      toTile = () => setTile(true);
      return tile ? <ChecklistsSummary /> : <ChecklistsIndexPage />;
    }
    show(<Switch />);
    await screen.findByText("Trip");
    await settle();
    runOnServer("r2", "Camping");
    act(() => toTile());
    expect(await screen.findByRole("link", { name: "Camping" })).toBeInTheDocument();
    expect(screen.getAllByText("Done 1 of 2")).toHaveLength(2);
    expect(get).not.toHaveBeenCalled();
    expect(server.pulls.filter((p) => p.cursor === null)).toHaveLength(1);
  });

  it("many task badges share one request and download no feed", async () => {
    const get = vi.spyOn(api, "getChecklistRunsInProgress").mockResolvedValue(page([restRun(), restRun({ id: "r2", itemCount: 7 })]));
    show(
      <>
        <TodoLinkBadges todo={{ id: 1, hasChecklistRun: true, checklistRunId: "r1" }} />
        <TodoLinkBadges todo={{ id: 2, hasChecklistRun: true, checklistRunId: "r2" }} />
      </>,
    );
    expect(await screen.findByText("3/5")).toBeInTheDocument();
    expect(screen.getByText("3/7")).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
    expect(server.pulls).toHaveLength(0);
  });
});
