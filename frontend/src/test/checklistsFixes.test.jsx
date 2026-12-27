// Findings of the 2026-12-27 web test: 403 (no silent loss), "Save" with a line not yet entered, double click on
// "Start", list markers in pasted text.
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { FakeServer } from "../../../packages/sync-core/src/test/fakes";
import { ApiError, REFRESH_EXPIRED, REFRESH_OFFLINE, REFRESH_OK } from "../api/api";
import { ChecklistsProvider } from "../checklists/ChecklistsContext";
import { splitLines } from "../checklists/model";
import { createChecklistSync } from "../offline/webSync";
import { offlineData } from "../offline/offlineData";
import { createWebTransport } from "../offline/syncTransport";
import ChecklistsIndexPage from "../pages/checklists/ChecklistsIndexPage";
import ChecklistRunPage from "../pages/checklists/ChecklistRunPage";
import { ToastProvider } from "../components/ui";
import { markSignedIn } from "./utils/offlineTrust";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const auth = vi.hoisted(() => ({ logout: null, signedIn: true }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: auth.signedIn ? { id: "u1", instanceId: "inst-1" } : null,
    hasPermission: () => auth.signedIn,
    logout: auth.logout,
  }),
}));

const INST = "inst-1";
const forbidden = { ok: false, kind: "module_forbidden" };
let server;
let refuse;

function renderApp(path = "/checklists") {
  const factory = (options) => createChecklistSync({ ...options, transport: server });
  const tree = () => (
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <ChecklistsProvider factory={factory}>
          {auth.signedIn && (
            <Routes>
              <Route path="/checklists" element={<ChecklistsIndexPage />} />
              <Route path="/checklists/runs/:runId" element={<ChecklistRunPage />} />
            </Routes>
          )}
        </ChecklistsProvider>
      </MemoryRouter>
    </ToastProvider>
  );
  const view = render(tree());
  return { ...view, refresh: () => view.rerender(tree()) };
}

const sentOf = (type) => server.pushes.flatMap((p) => p.request.ops).filter((op) => op.type === type);

async function openComposer(user) {
  await user.click(await screen.findByRole("button", { name: /New list/ }));
  await user.type(screen.getByRole("textbox", { name: "List name" }), "Sea{Enter}");
}

beforeEach(() => {
  auth.signedIn = true;
  auth.logout = vi.fn();
  localStorage.clear();
  markSignedIn("u1");
  server = new FakeServer();
  refuse = false;
  const pull = server.pull.bind(server);
  const push = server.push.bind(server);
  server.pull = async (...args) => (refuse ? forbidden : pull(...args));
  server.push = async (...args) => (refuse ? forbidden : push(...args));
});

afterEach(async () => {
  await offlineData().onLogout().catch(() => {});
});

describe("403 for checklists", () => {
  it("says there is no access instead of 'no lists', and offers to sign in again", async () => {
    refuse = true;
    const user = userEvent.setup();
    renderApp();
    expect(await screen.findByText("No access to checklists")).toBeInTheDocument();
    expect(screen.queryByText("No checklists yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New list|New checklist/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
  });

  it("shows what was saved but refused by the server, so it can be copied", async () => {
    const user = userEvent.setup();
    renderApp();
    await openComposer(user);
    await user.keyboard("Towel{Enter}");
    refuse = true;
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("No access to checklists")).toBeInTheDocument();
    expect(screen.getByText("Towel")).toBeInTheDocument();
  });

  it("a save after access is lost keeps the editor open; the draft returns after signing in again", async () => {
    const user = userEvent.setup();
    const view = renderApp();
    await openComposer(user);
    await user.keyboard("Towel{Enter}");
    refuse = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByText("No access to checklists")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("textbox", { name: "List name" })).toHaveValue("Sea");
    expect(screen.getByDisplayValue("Towel")).toBeInTheDocument();
    expect(screen.getByText(/Not saved: no access/)).toBeInTheDocument();
    expect(sentOf("template.create")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Sign in again" }));
    auth.signedIn = false;
    view.refresh();
    refuse = false;
    auth.signedIn = true;
    view.refresh();
    expect(await screen.findByRole("textbox", { name: "List name" })).toHaveValue("Sea");
  });

  it("renews the session once before the refusal counts", async () => {
    const page = { changes: [], hasMore: false, cursor: "1" };
    const error = new ApiError({ status: 403, code: "forbidden", message: "" });
    const client = { checklistsChanges: vi.fn().mockRejectedValueOnce(error).mockResolvedValue(page), checklistsSync: vi.fn().mockRejectedValue(error) };
    const renew = vi.fn().mockResolvedValue(REFRESH_OK);
    const transport = createWebTransport({ client, renew });
    const scope = { userId: "u1", instanceId: INST };
    expect(await transport.pull(scope, null, 10)).toEqual({ ok: true, data: page });
    expect(await transport.push(scope, { cursor: null, ops: [] })).toEqual({ ok: false, kind: "module_forbidden" });
    expect(renew).toHaveBeenCalledTimes(2);
    expect(client.checklistsSync).toHaveBeenCalledTimes(2);
    renew.mockResolvedValueOnce(REFRESH_OFFLINE).mockResolvedValueOnce(REFRESH_EXPIRED);
    expect((await transport.push(scope, { cursor: null, ops: [] })).kind).toBe("transient");
    expect((await transport.push(scope, { cursor: null, ops: [] })).kind).toBe("unauthorized");
  });
});

describe("Save with a line not yet entered", () => {
  it("one click saves it; pressing a button does not take the focus from the line first", async () => {
    const user = userEvent.setup();
    renderApp();
    await openComposer(user);
    await user.keyboard("Towel");
    const save = screen.getByRole("button", { name: "Save and start" });
    expect(fireEvent.mouseDown(save)).toBe(false); // default prevented: no blur, no shift of the buttons
    await user.click(save);
    await waitFor(() => expect(sentOf("template.create")).toHaveLength(1));
    expect(sentOf("template.create")[0].payload.items.map((i) => i.text)).toEqual(["Towel"]);
    await waitFor(() => expect(sentOf("run.start")).toHaveLength(1));
  });

  it("keeps an edit of an existing row", async () => {
    const user = userEvent.setup();
    renderApp();
    await openComposer(user);
    await user.keyboard("Towel{Enter}");
    await user.type(screen.getByDisplayValue("Towel"), "s");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sentOf("template.create")).toHaveLength(1));
    expect(sentOf("template.create")[0].payload.items.map((i) => i.text)).toEqual(["Towels"]);
  });
});

describe("double click on Start", () => {
  it("the second click does not tick a row of the new screen", async () => {
    server.serverEdit(INST, "r1", { templateId: "t1", title: "Run", status: "in_progress", deletedAt: null }, "run", "t1");
    server.serverEdit(INST, "ri1", { runId: "r1", text: "Passport", required: true, position: "a", state: "unchecked" }, "run_item", "t1");
    renderApp("/checklists/runs/r1");
    const box = await screen.findByRole("checkbox", { name: /Passport/ });
    fireEvent.click(box, { detail: 2 });
    fireEvent.click(screen.getByText("Passport"), { detail: 2 });
    expect(box).not.toBeChecked();
    fireEvent.click(box, { detail: 1 });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /Passport/ })).toBeChecked());
  });
});

describe("pasted lists", () => {
  it("loses the list markers, keeps texts that only look like them", () => {
    expect(splitLines("- kubek\n* łyżka\n• talerz\n[ ] mydło\n- [x] ręcznik\n-5 stopni\n# Kuchnia\n[ ]\n- ")).toEqual(["kubek", "łyżka", "talerz", "mydło", "ręcznik", "-5 stopni", "# Kuchnia"]);
  });
});
