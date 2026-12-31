import React from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import NotesPage from "../pages/NotesPage";
import { ToastProvider } from "../components/ui";
import { ApiError } from "../api/api";
import { setDraftScope } from "../utils/drafts";

import { QueryWrapper } from "./utils/queryClient";
import { mockViewport } from "./mocks/matchMedia";

const tiptap = vi.hoisted(() => ({ options: null, html: "", active: new Set(), run: null }));

function chain() {
  const proxy = new Proxy(
    {},
    {
      get: (_target, prop) => (prop === "run" ? () => tiptap.run?.() : () => proxy),
    },
  );
  return proxy;
}

vi.mock("@tiptap/react", () => ({
  useEditor: (options) => {
    tiptap.options = options;
    if (tiptap.html === "") tiptap.html = options.content;
    return {
      getHTML: () => tiptap.html,
      getAttributes: () => ({}),
      isActive: (type) => tiptap.active.has(type),
      chain,
      state: { selection: { empty: true } },
    };
  },
  EditorContent: () => <div data-testid="notes-editor" />,
}));
vi.mock("@tiptap/starter-kit", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-color", () => ({ Color: {} }));
vi.mock("@tiptap/extension-text-style", () => ({ TextStyle: {} }));
vi.mock("@tiptap/extension-link", () => ({ default: { configure: () => ({}) } }));

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: {
    getNotes: vi.fn(),
    createNote: vi.fn(),
    updateNote: vi.fn(),
    deleteNote: vi.fn(),
    shareNote: vi.fn(),
    getTrash: vi.fn(),
    restoreItem: vi.fn(),
    getShareableUsers: vi.fn(),
  },
  authMock: { permissions: ["notes.view", "notes.manage"] },
}));
vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 1, instanceId: 1 },
    hasPermission: (p) => authMock.permissions.includes(p),
  }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const NOTES = [
  { id: 10, title: "First note", content: "<p>Initial note</p>", color: "#fef3c7", ownerId: 1, updatedAt: "2026-12-14T10:00:00Z" },
  { id: 11, title: "Second note", content: "<p>Other</p>", color: "#dbeafe", ownerId: 2, updatedAt: "2026-12-13T10:00:00Z" },
];

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="location">{pathname + search + hash}</output>;
}

function renderAt(path) {
  return render(
    <QueryWrapper>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/notes/:noteId?" element={<NotesPage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

describe("NotesPage", () => {
  it("encodes a legacy ?noteId= value instead of injecting path, query or hash (N-2)", async () => {
    renderAt("/notes?noteId=..%2F..%2Fusers%3Fx%3D1%23h");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/notes/..%2F..%2Fusers%3Fx%3D1%23h"));
    expect(screen.getByTestId("location").textContent).not.toMatch(/[?#]/);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    setDraftScope(1, 1); // L0W-01: AuthContext sets the session scope of drafts (mocked here)
    tiptap.html = "";
    tiptap.active = new Set();
    authMock.permissions = ["notes.view", "notes.manage"];
    mockViewport(1280);
    apiMock.getNotes.mockResolvedValue(structuredClone(NOTES));
    apiMock.getTrash.mockResolvedValue([]);
    apiMock.updateNote.mockImplementation(async (id, payload) => ({ id, ...payload }));
  });
  afterEach(() => {
    vi.useRealTimers();
    delete window.matchMedia;
  });

  it("lists notes as links and opens the newest one on wide screens", async () => {
    renderAt("/notes");
    expect(await screen.findByDisplayValue("First note")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Notes" });
    expect(within(nav).getByRole("link", { name: /First note/ })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: /Second note, Blue/ })).toHaveAttribute("href", "/notes/11");
  });

  it("never deletes with one click: the menu asks for confirmation with the title (P0)", async () => {
    const user = userEvent.setup();
    apiMock.deleteNote.mockResolvedValue(null);
    renderAt("/notes/10");
    await screen.findByDisplayValue("First note");

    await user.click(screen.getByRole("link", { name: /First note/ }));
    expect(apiMock.deleteNote).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Note actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete note…" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete note “First note”?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(apiMock.deleteNote).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Note actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete note…" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete note" }));

    // K6: the note goes to the trash at once; Undo restores it.
    await waitFor(() => expect(apiMock.deleteNote).toHaveBeenCalledWith(10));
    apiMock.restoreItem.mockResolvedValue({});
    const toast = (await screen.findByText("Moved “First note” to the trash for 30 days.")).closest(".toast");
    await user.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(apiMock.restoreItem).toHaveBeenCalledWith("/dashboard/notes", 10));
  });

  it("loads the trash (full note contents) only after it is opened", async () => {
    const user = userEvent.setup();
    apiMock.getTrash.mockResolvedValue([{ id: 20, title: "Trashed note" }]);
    renderAt("/notes/10");
    await screen.findByDisplayValue("First note");
    expect(apiMock.getTrash).not.toHaveBeenCalled();

    await user.click(screen.getByText("Trash (30 days)"));
    expect(await screen.findByText("Trashed note")).toBeInTheDocument();
    expect(apiMock.getTrash).toHaveBeenCalledTimes(1);
  });

  it("autosaves 1 s after typing stops and announces the status", async () => {
    const user = userEvent.setup();
    renderAt("/notes/10");
    const title = await screen.findByDisplayValue("First note");
    await user.clear(title);
    await user.type(title, "Renamed");
    tiptap.html = "<p>Updated body</p>";
    act(() => tiptap.options.onUpdate());

    expect(apiMock.updateNote).not.toHaveBeenCalled();
    await waitFor(
      () =>
        expect(apiMock.updateNote).toHaveBeenCalledWith(10, {
          title: "Renamed",
          content: "<p>Updated body</p>",
          color: "#fef3c7",
        }),
      { timeout: 2500 },
    );
    expect(await screen.findByText(/^Saved · /)).toBeInTheDocument();
    expect(screen.getByText(/^Saved · /).closest("[aria-live='polite']")).not.toBeNull();
    expect(apiMock.updateNote).toHaveBeenCalledTimes(1);
  });

  it("saves on blur and shows 'Not saved – Try again' on failure, then asks before leaving", async () => {
    const user = userEvent.setup();
    apiMock.updateNote.mockRejectedValueOnce(new ApiError({ status: 0, message: "offline" }));
    renderAt("/notes/10");
    const title = await screen.findByDisplayValue("First note");
    await user.type(title, "!");
    await user.tab();

    expect(await screen.findByText(/Not saved/)).toBeInTheDocument();
    expect(sessionStorage.getItem("mydashboard_draft:1:1|note:10")).toContain("First note!");

    await user.click(screen.getByRole("link", { name: /Second note/ }));
    const dialog = await screen.findByRole("dialog", { name: "You have unsaved changes" });
    await user.click(within(dialog).getByRole("button", { name: "Try saving again" }));
    await waitFor(() => expect(apiMock.updateNote).toHaveBeenLastCalledWith(10, expect.objectContaining({ title: "First note!" })));
    expect(await screen.findByDisplayValue("Second note")).toBeInTheDocument();
  });

  it("restores a draft kept after a failed save or forced logout", async () => {
    sessionStorage.setItem(
      "mydashboard_draft:1:1|note:10",
      JSON.stringify({
        title: "Draft title",
        content: "<p>draft</p>",
        color: "#fef3c7",
        // L0W-02: taken from the version the server still has → no "changed elsewhere" notice
        base: JSON.stringify(["First note", "<p>Initial note</p>", "#fef3c7"]),
      }),
    );
    renderAt("/notes/10");
    expect(await screen.findByDisplayValue("Draft title")).toBeInTheDocument();
    // The toast comes from a mount effect of the editor: it may land after the draft title is on screen.
    expect(await screen.findByText("Restored your unsaved changes.")).toBeInTheDocument();
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
  });

  it("has an accessible formatting toolbar with aria-pressed and arrow keys", async () => {
    const user = userEvent.setup();
    tiptap.active = new Set(["bold"]);
    renderAt("/notes/10");
    const toolbar = await screen.findByRole("toolbar", { name: "Formatting" });
    const bold = within(toolbar).getByRole("button", { name: "Bold" });
    expect(bold).toHaveAttribute("aria-pressed", "true");
    expect(within(toolbar).getByRole("button", { name: "Italic" })).toHaveAttribute("aria-pressed", "false");
    expect(bold).toHaveAttribute("tabindex", "0");

    bold.focus();
    await user.keyboard("{ArrowRight}");
    expect(within(toolbar).getByRole("button", { name: "Italic" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(within(toolbar).getByLabelText("Text colour")).toHaveFocus();
  });

  it("creates an empty note at once and focuses its title", async () => {
    const user = userEvent.setup();
    apiMock.createNote.mockResolvedValue({ id: 12, title: "Untitled", content: "", color: "#fef3c7", ownerId: 1, updatedAt: "2026-12-15T10:00:00Z" });
    renderAt("/notes/10");
    await screen.findByDisplayValue("First note");
    await user.click(screen.getByRole("button", { name: "New note" }));
    const title = await screen.findByDisplayValue("Untitled");
    await waitFor(() => expect(title).toHaveFocus());
    expect(apiMock.createNote).toHaveBeenCalledWith({ title: "Untitled", content: "", color: "#fef3c7" });
  });

  it("is read-only without notes.manage", async () => {
    authMock.permissions = ["notes.view"];
    renderAt("/notes/10");
    expect(await screen.findByRole("heading", { level: 2, name: "First note" })).toBeInTheDocument();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New note" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Note actions" })).not.toBeInTheDocument();
    expect(tiptap.options.editable).toBe(false);
  });

  it("shows not found for an unknown note", async () => {
    renderAt("/notes/999");
    expect(await screen.findByRole("heading", { name: "Note not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /All notes/ })).toHaveAttribute("href", "/notes");
  });
});
