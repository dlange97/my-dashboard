// C-web: checklist screens on the real sync stack (sync-core + webSync + ChecklistsProvider) against the
// in-memory FakeServer of sync-core. Only the transport is fake: queue, coalescing, cursor and storage are real.
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { FakeServer } from "../../../packages/sync-core/src/test/fakes";
import { ChecklistsProvider } from "../checklists/ChecklistsContext";
import { createChecklistSync } from "../offline/webSync";
import { offlineData } from "../offline/offlineData";
import ChecklistsIndexPage from "../pages/checklists/ChecklistsIndexPage";
import ChecklistRunPage from "../pages/checklists/ChecklistRunPage";
import ChecklistTemplatePage from "../pages/checklists/ChecklistTemplatePage";
import ChecklistTrashPage from "../pages/checklists/ChecklistTrashPage";
import { SyncStatusChip } from "../components/checklists/SyncStatus";
import { AccessLostDialog, SignOutDialog } from "../components/checklists/ChecklistDialogs";
import ShareChecklistDialog from "../components/checklists/ShareChecklistDialog";
import { ApiError } from "../api/api";
import { ToastProvider } from "../components/ui";
import { markSignedIn } from "./utils/offlineTrust";
import { axe } from "./utils/axe";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const auth = vi.hoisted(() => ({ permissions: ["checklists.view", "checklists.manage"] }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", instanceId: "inst-1", firstName: "Anna" },
    hasPermission: (p) => auth.permissions.includes(p),
  }),
}));

const INST = "inst-1";
let server;

function seed() {
  server.serverEdit(INST, "t1", { title: "Trip", ownerUserId: "u1", deletedAt: null, shareCount: 0, version: 1 }, "template", "t1");
  server.serverEdit(INST, "s1", { templateId: "t1", title: "Documents", position: "a" }, "section", "t1");
  server.serverEdit(INST, "i1", { templateId: "t1", sectionId: "s1", text: "Passport", required: true, position: "a" }, "item", "t1");
  server.serverEdit(INST, "i2", { templateId: "t1", sectionId: "s1", text: "Tickets", required: true, position: "b" }, "item", "t1");
  server.serverEdit(INST, "r1", { templateId: "t1", templateTitle: "Trip", title: "Trip: May", status: "in_progress", startedByUserId: "u1", deletedAt: null }, "run", "t1");
  server.serverEdit(INST, "ri1", { runId: "r1", sectionId: "s1", sectionTitle: "Documents", text: "Passport", required: true, position: "a", state: "unchecked", adHoc: false }, "run_item", "t1");
  server.serverEdit(INST, "ri2", { runId: "r1", sectionId: "s1", sectionTitle: "Documents", text: "Tickets", required: true, position: "b", state: "unchecked", adHoc: false }, "run_item", "t1");
}

function renderApp(path, extra = null) {
  const factory = (options) => createChecklistSync({ ...options, transport: server });
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <ChecklistsProvider factory={factory}>
          <SyncStatusChip />
          <AccessLostDialog />
          {extra}
          <main>
            <Routes>
              <Route path="/checklists" element={<ChecklistsIndexPage />} />
              <Route path="/checklists/trash" element={<ChecklistTrashPage />} />
              <Route path="/checklists/runs/:runId" element={<ChecklistRunPage />} />
              <Route path="/checklists/:templateId" element={<ChecklistTemplatePage />} />
            </Routes>
          </main>
        </ChecklistsProvider>
      </MemoryRouter>
    </ToastProvider>,
  );
}

const lastPushOps = () => server.pushes.flatMap((p) => p.request.ops);

beforeEach(() => {
  auth.permissions = ["checklists.view", "checklists.manage"];
  localStorage.clear();
  markSignedIn("u1");
  server = new FakeServer();
  seed();
});

afterEach(async () => {
  await offlineData().onLogout().catch(() => {});
});

describe("checklist screens on sync-core (FakeServer)", () => {
  it("index lists the run in progress and the template from the change feed", async () => {
    renderApp("/checklists");
    expect(await screen.findByRole("heading", { level: 1, name: "Checklists" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /Trip: May/ })).toHaveAttribute("href", "/checklists/runs/r1");
    expect(screen.getByRole("link", { name: /^Trip\b(?!:)/ })).toHaveAttribute("href", "/checklists/t1");
  });

  it("ticking and skipping in a run sends set_state with `expected` and survives the round trip", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/runs/r1");
    const passport = await screen.findByRole("checkbox", { name: /Passport/ });
    await user.click(passport);
    expect(passport).toBeChecked(); // optimistic
    await user.click(screen.getByRole("button", { name: "Skip: Tickets" }));
    expect(screen.getByRole("button", { name: "Skip: Tickets" })).toHaveAttribute("aria-pressed", "true");

    await waitFor(() => expect(lastPushOps().map((op) => [op.type, op.entityId, op.payload.state, op.expected?.state])).toEqual(
      expect.arrayContaining([
        ["run_item.set_state", "ri1", "checked", "unchecked"],
        ["run_item.set_state", "ri2", "skipped", "unchecked"],
      ]),
    ));
    await waitFor(() => expect(server.records.get("ri1").fields.state).toBe("checked"));
    expect(screen.getByRole("checkbox", { name: /Passport/ })).toBeChecked(); // server state now
  });

  it("a conflict keeps the server state and explains it as plain text (UX 2.3)", async () => {
    const user = userEvent.setup();
    // someone else skipped Passport; this tab still shows it unchecked until its next pull
    renderApp("/checklists/runs/r1");
    const passport = await screen.findByRole("checkbox", { name: /Passport/ });
    server.serverEdit(INST, "ri1", { state: "skipped" });
    await user.click(passport);
    expect(await screen.findByText(/Marked as Skipped meanwhile/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Skip: Passport" })).toHaveAttribute("aria-pressed", "true"));
    expect(server.records.get("ri1").fields.state).toBe("skipped");
  });

  it.each([
    ["/checklists/runs/r1", 'Actions for run "Trip: May"', /Abandon run/],
    ["/checklists/t1", 'Actions for checklist "Trip"', /Move to trash/],
  ])("the actions menu on %s is an icon button with the label as its name only", async (path, name, item) => {
    const user = userEvent.setup();
    renderApp(path);
    const trigger = await screen.findByRole("button", { name });
    expect(trigger).not.toHaveTextContent(/Actions for/);
    expect(trigger.querySelector("svg")).not.toBeNull();
    await user.click(trigger);
    expect(await screen.findByRole("menuitem", { name: item })).toBeInTheDocument();
  });

  it("finishing with required items missing asks first and focuses the safe choice", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/runs/r1");
    await screen.findByRole("checkbox", { name: /Passport/ });
    await user.click(screen.getByRole("button", { name: /^Finish/ }));
    const dialog = await screen.findByRole("dialog", { name: "2 required items are not done" });
    expect(within(dialog).getByRole("button", { name: "Back to the list" })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Back to the list" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(lastPushOps().some((op) => op.type === "run.complete")).toBe(false);
  });

  it("view-only users see no editing actions on the template", async () => {
    auth.permissions = ["checklists.view"];
    renderApp("/checklists/t1");
    expect(await screen.findByRole("heading", { level: 1, name: "Trip" })).toBeInTheDocument();
    expect(screen.getByText(/View only/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start a run" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete "Passport"/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Add section/ })).not.toBeInTheDocument();
  });

  it("access_revoked with unsent work lists the user's texts (UX 2.4)", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/t1");
    await screen.findByRole("heading", { level: 1, name: "Trip" });
    // the next round: the server did not process the op (deferred) and its feed says access was revoked
    const realPush = server.push.bind(server);
    server.push = async (scope, request) => {
      server.push = realPush;
      server.revokeAccess(INST, "t1");
      const page = (await server.pull(scope, request.cursor, 500)).data;
      return { ok: true, data: { results: [], deferred: request.ops.map((op) => op.opId), ...page } };
    };
    const add = screen.getAllByRole("textbox", { name: /Add item to/ })[0];
    await user.type(add, "Charger{Enter}");
    const dialog = await screen.findByRole("dialog", { name: /no longer have access/ }, { timeout: 8000 });
    expect(within(dialog).getByText("Charger")).toBeInTheDocument();
  });

  it("the trash needs a connection", async () => {
    const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    renderApp("/checklists/trash");
    expect(await screen.findByText("The trash is available when you're online.")).toBeInTheDocument();
    onLine.mockRestore();
  });

  it.each(["light", "dark"])("index and run have no axe violations in the %s theme", async (theme) => {
    document.documentElement.dataset.theme = theme;
    const first = renderApp("/checklists");
    await screen.findByRole("link", { name: /Trip: May/ });
    expect(await axe(first.container)).toHaveNoViolations();
    first.unmount();
    const second = renderApp("/checklists/runs/r1");
    await screen.findByRole("checkbox", { name: /Passport/ });
    expect(await axe(second.container)).toHaveNoViolations();
  });
});

describe("sign-out with unsent changes (U2 2.5, O-6)", () => {
  it("offline: focus on Cancel, discarding is explicit", async () => {
    const user = userEvent.setup();
    const onSignOut = vi.fn();
    const onCancel = vi.fn();
    renderApp("/checklists", <SignOutDialog open pending={3} online={false} onCancel={onCancel} onSignOut={onSignOut} />);
    const dialog = await screen.findByRole("dialog", { name: "You have 3 unsynced changes" });
    expect(within(dialog).getByRole("button", { name: /Cancel/ })).toHaveFocus();
    await user.click(within(dialog).getByRole("button", { name: "Sign out and discard changes" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});

describe("sharing (UX 1.8, C-backend errors)", () => {
  const template = { id: "t1", title: "Trip", ownerUserId: "u1", shareCount: 0, participants: [] };
  const people = [{ id: "u2", firstName: "Ola", lastName: "Nowak" }];

  async function shareWith(error) {
    const user = userEvent.setup();
    const client = {
      getShareableUsers: vi.fn().mockResolvedValue({ items: people }),
      shareChecklistTemplate: error ? vi.fn().mockRejectedValue(error) : vi.fn().mockResolvedValue({}),
      unshareChecklistTemplate: vi.fn(),
    };
    renderApp("/checklists", <ShareChecklistDialog template={template} onClose={() => {}} client={client} />);
    const dialog = await screen.findByRole("dialog", { name: 'Share "Trip"' });
    await user.click(await within(dialog).findByRole("radio", { name: "Ola Nowak" }));
    await user.click(within(dialog).getByRole("button", { name: "Share" }));
    expect(client.shareChecklistTemplate).toHaveBeenCalledWith("t1", "u2", "inst-1");
    return dialog;
  }

  it("422 share_target_invalid explains who can receive it", async () => {
    const dialog = await shareWith(new ApiError({ status: 422, code: "share_target_invalid", message: "x" }));
    expect(await within(dialog).findByText(/can't receive the checklist/)).toBeInTheDocument();
  });

  it("503 says nothing was shared", async () => {
    const dialog = await shareWith(new ApiError({ status: 503, code: "auth_unavailable", message: "x" }));
    expect(await within(dialog).findByText(/Nothing was shared/)).toBeInTheDocument();
  });

  it("success is announced in the status region", async () => {
    const dialog = await shareWith(null);
    expect(await within(dialog).findByText("Shared with Ola Nowak.")).toBeInTheDocument();
    expect(within(dialog).getByText("Shared with Ola Nowak.")).toHaveAttribute("role", "status");
  });
});
