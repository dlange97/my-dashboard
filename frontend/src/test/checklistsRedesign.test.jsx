// Checklist redesign (iteration 1): start / continue, quick composer, editor in place, run screen. Real sync stack on
// the FakeServer of sync-core, as in checklistsScreens.test.jsx.
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { FakeServer } from "../../../packages/sync-core/src/test/fakes";
import { ChecklistsProvider } from "../checklists/ChecklistsContext";
import { createChecklistSync } from "../offline/webSync";
import { offlineData } from "../offline/offlineData";
import ChecklistsIndexPage from "../pages/checklists/ChecklistsIndexPage";
import ChecklistRunPage from "../pages/checklists/ChecklistRunPage";
import ChecklistTemplatePage from "../pages/checklists/ChecklistTemplatePage";
import { ToastProvider } from "../components/ui";
import { markSignedIn } from "./utils/offlineTrust";
import { axe } from "./utils/axe";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const auth = vi.hoisted(() => ({ permissions: [] }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: "inst-1", firstName: "Anna" }, hasPermission: (p) => auth.permissions.includes(p) }),
}));

const INST = "inst-1";
let server;

function seed() {
  server.serverEdit(INST, "t1", { title: "Trip", ownerUserId: "u1", deletedAt: null, shareCount: 0, version: 1 }, "template", "t1");
  server.serverEdit(INST, "s1", { templateId: "t1", title: "Documents", position: "a" }, "section", "t1");
  server.serverEdit(INST, "i1", { templateId: "t1", sectionId: "s1", text: "Passport", required: true, position: "a" }, "item", "t1");
  server.serverEdit(INST, "i2", { templateId: "t1", sectionId: "s1", text: "Tickets", required: true, position: "b" }, "item", "t1");
}

function seedRun() {
  server.serverEdit(INST, "r1", { templateId: "t1", templateTitle: "Trip", title: "Trip: May", status: "in_progress", startedByUserId: "u1", deletedAt: null }, "run", "t1");
  server.serverEdit(INST, "ri1", { runId: "r1", text: "Passport", required: true, position: "a", state: "unchecked", adHoc: false }, "run_item", "t1");
  server.serverEdit(INST, "ri2", { runId: "r1", text: "Tickets", required: true, position: "b", state: "unchecked", adHoc: false }, "run_item", "t1");
  // added on the go (the real server sets adHoc itself)
  server.serverEdit(INST, "ri3", { runId: "r1", text: "Umbrella", required: false, position: "c", state: "unchecked", adHoc: true }, "run_item", "t1");
}

function renderApp(path) {
  const factory = (options) => createChecklistSync({ ...options, transport: server });
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <ChecklistsProvider factory={factory}>
          <Link to="/elsewhere">away</Link>
          <Link to="/checklists">start</Link>
          <main>
            <Routes>
              <Route path="/elsewhere" element={<p>elsewhere</p>} />
              <Route path="/checklists" element={<ChecklistsIndexPage />} />
              <Route path="/checklists/runs/:runId" element={<ChecklistRunPage />} />
              <Route path="/checklists/:templateId" element={<ChecklistTemplatePage />} />
            </Routes>
          </main>
        </ChecklistsProvider>
      </MemoryRouter>
    </ToastProvider>,
  );
}

const sent = () => server.pushes.flatMap((p) => p.request.ops);
const sentOf = (type) => sent().filter((op) => op.type === type);

beforeEach(() => {
  auth.permissions = ["checklists.view", "checklists.manage"];
  localStorage.clear();
  sessionStorage.clear();
  markSignedIn("u1");
  server = new FakeServer();
  seed();
});

afterEach(async () => {
  await offlineData().onLogout().catch(() => {});
});

describe("start screen", () => {
  it("starts a list with one click (a double click starts it once)", async () => {
    const user = userEvent.setup();
    renderApp("/checklists");
    await user.dblClick(await screen.findByRole("button", { name: "Start: Trip" }));
    expect(await screen.findByRole("heading", { level: 1, name: /^Trip · / })).toBeInTheDocument();
    await waitFor(() => expect(sentOf("run.start")).toHaveLength(1));
    expect(sentOf("run.start")[0].payload.items.map((i) => i.text)).toEqual(["Passport", "Tickets"]);
  });

  it("a running list offers Continue; a second copy only from the menu", async () => {
    seedRun();
    const user = userEvent.setup();
    renderApp("/checklists");
    expect(await screen.findByRole("link", { name: "Continue: Trip" })).toHaveAttribute("href", "/checklists/runs/r1");
    expect(screen.queryByRole("button", { name: "Start: Trip" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: 'Actions for checklist "Trip"' }));
    await user.click(await screen.findByRole("menuitem", { name: "Start a second copy" }));
    await waitFor(() => expect(sentOf("run.start")).toHaveLength(1));
  });

  it("view only: no composer, no ready-made lists, no Start", async () => {
    auth.permissions = ["checklists.view"];
    renderApp("/checklists");
    await screen.findByRole("link", { name: "Trip" });
    expect(screen.queryByRole("button", { name: /New list/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Packing" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Start/ })).not.toBeInTheDocument();
  });

  it("N opens the composer; typed lines and # sections are saved in one operation and started", async () => {
    const user = userEvent.setup();
    renderApp("/checklists");
    await screen.findByRole("link", { name: "Trip" });
    await user.keyboard("n");
    const name = await screen.findByRole("textbox", { name: "List name" });
    expect(name).toHaveFocus();
    await user.type(name, "Sea{Enter}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Type an item and press Enter" })).toHaveFocus());
    await user.keyboard("Towel{Enter}# Kitchen{Enter}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: 'Add item to "Kitchen"' })).toHaveFocus());
    await user.keyboard("Coffee{Enter}Mugs");
    await user.click(screen.getByRole("button", { name: "Save and start" })); // "Mugs" is added on blur
    await waitFor(() => expect(sentOf("run.start")).toHaveLength(1));
    const [created] = sentOf("template.create");
    expect(created.payload.title).toBe("Sea");
    expect(created.payload.sections.map((s) => s.title)).toEqual(["Kitchen"]);
    expect(created.payload.items.map((i) => [i.text, Boolean(i.sectionId)])).toEqual([["Towel", false], ["Coffee", true], ["Mugs", true]]);
    expect(sentOf("run.start")[0].payload.items.map((i) => i.text)).toEqual(["Towel", "Coffee", "Mugs"]);
  });

  it("nothing is queued or stored while typing; the draft survives leaving the screen and can be restored", async () => {
    const user = userEvent.setup();
    renderApp("/checklists");
    await screen.findByRole("link", { name: "Trip" });
    await user.click(screen.getByRole("button", { name: "Packing" }));
    expect(screen.getByRole("textbox", { name: "List name" })).toHaveValue("Packing");
    expect(screen.getAllByRole("textbox", { name: "Item text" })).toHaveLength(8);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain("Packing");
    expect(sent()).toHaveLength(0);

    await user.click(screen.getByRole("link", { name: "away" }));
    await user.click(screen.getByRole("link", { name: "start" }));
    expect(await screen.findByRole("textbox", { name: "List name" })).toHaveValue("Packing");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "List name" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("textbox", { name: "List name" })).toHaveValue("Packing");
  });

  it("saving without a name or items explains why", async () => {
    const user = userEvent.setup();
    renderApp("/checklists");
    await screen.findByRole("link", { name: "Trip" });
    await user.click(screen.getByRole("button", { name: /New list/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name.")).toBeInTheDocument();
    expect(sent()).toHaveLength(0);
  });
});

describe("editor in place (saved list)", () => {
  it("Enter inserts below, blur saves with expected, Esc restores, the menu moves and marks optional", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/t1");
    await screen.findByRole("heading", { level: 1, name: "Trip" });
    const passport = screen.getByDisplayValue("Passport");
    await user.type(passport, "{Enter}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: 'Add item to "Documents"' })).toHaveFocus());
    await user.keyboard("Visa{Enter}");
    await waitFor(() => expect(sentOf("item.create")).toHaveLength(1));
    const [visa] = sentOf("item.create");
    expect(visa.payload).toMatchObject({ text: "Visa", sectionId: "s1" });
    expect(visa.payload.position > "a" && visa.payload.position < "b").toBe(true);

    const tickets = screen.getByDisplayValue("Tickets");
    await user.type(tickets, " x{Escape}");
    expect(tickets).toHaveValue("Tickets");
    await user.type(tickets, " 2");
    await user.tab();
    await waitFor(() => expect(sentOf("item.update")).toHaveLength(1));
    expect(sentOf("item.update")[0]).toMatchObject({ payload: { text: "Tickets 2" }, expected: { text: "Tickets" } });

    await user.click(screen.getByRole("button", { name: 'Actions for item "Tickets 2"' }));
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    await waitFor(() => expect(sentOf("item.move")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: 'Actions for item "Passport"' }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark as optional" }));
    await waitFor(() => expect(sent().some((op) => op.payload?.required === false)).toBe(true));
  });

  it("a note and a section rename are saved; deleting a section asks with the number of items", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/t1");
    await screen.findByRole("heading", { level: 1, name: "Trip" });
    await user.click(screen.getByRole("button", { name: 'Actions for item "Passport"' }));
    await user.click(await screen.findByRole("menuitem", { name: "Note" }));
    await user.type(screen.getByRole("textbox", { name: 'Note for "Passport"' }), "Drawer");
    await user.tab();
    await waitFor(() => expect(sentOf("item.update")[0]?.payload).toEqual({ note: "Drawer" }));

    const section = screen.getByRole("textbox", { name: "Section name" });
    await user.clear(section);
    await user.type(section, "Papers{Enter}");
    await waitFor(() => expect(sentOf("section.update")[0]?.expected).toEqual({ title: "Documents" }));

    await user.click(screen.getByRole("button", { name: 'Actions for section "Papers"' }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete section" }));
    const dialog = await screen.findByRole("dialog", { name: 'Delete section "Papers" and its items (2)?' });
    expect(sentOf("section.delete")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Delete section" }));
    await waitFor(() => expect(sentOf("section.delete")).toHaveLength(1));
  });

  it("an edit that someone else overtook stays a conflict at the row, with a way to keep mine", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/t1");
    await screen.findByRole("heading", { level: 1, name: "Trip" });
    const passport = screen.getByDisplayValue("Passport");
    await user.type(passport, " new");
    server.serverEdit(INST, "i1", { text: "Theirs" });
    await user.tab();
    await user.click(await screen.findByRole("button", { name: "Use mine" }));
    await waitFor(() => expect(server.records.get("i1").fields.text).toBe("Passport new"));
  });

  it("view only: plain rows, no editor", async () => {
    auth.permissions = ["checklists.view"];
    renderApp("/checklists/t1");
    await screen.findByText("Passport");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Actions for item/ })).not.toBeInTheDocument();
  });
});

describe("run screen", () => {
  beforeEach(seedRun);

  it("a ticked item drops to Done, focus goes to the next open one, and the list can be finished", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/runs/r1");
    const passport = await screen.findByRole("checkbox", { name: /Passport/ });
    passport.focus();
    await user.keyboard(" ");
    expect(screen.queryByRole("button", { name: /^.?.?Done \(/ })).not.toBeInTheDocument(); // not yet moved
    expect(await screen.findByRole("button", { name: /Done \(1\)/ }, { timeout: 2000 })).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /Tickets/ })).toHaveFocus());
    expect(screen.getByText("Done 1 of 3")).toBeInTheDocument();

    await user.keyboard(" ");
    expect(await screen.findByRole("heading", { name: "All done" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Finish list" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Checklists" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("adds an item, deletes it again and renames from the menu", async () => {
    const user = userEvent.setup();
    renderApp("/checklists/runs/r1");
    await screen.findByRole("checkbox", { name: /Passport/ });
    await user.type(screen.getByRole("textbox", { name: "Add item..." }), "Hat{Enter}");
    await waitFor(() => expect(sentOf("run_item.create")).toHaveLength(1));
    await user.click(await screen.findByRole("button", { name: "Actions: Umbrella" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("checkbox", { name: /Umbrella/ })).not.toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: 'Actions for "Trip: May"' }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: /Name/ });
    await user.clear(field);
    await user.type(field, "June{Enter}");
    expect(await screen.findByRole("heading", { level: 1, name: "June" })).toBeInTheDocument();
  });

  it.each(["/checklists", "/checklists/t1", "/checklists/runs/r1"])("%s has no axe violations", async (path) => {
    const view = renderApp(path);
    await screen.findAllByText(/Trip|Passport/);
    expect(await axe(view.container)).toHaveNoViolations();
  });
});
