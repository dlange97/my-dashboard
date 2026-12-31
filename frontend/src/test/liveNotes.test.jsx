import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import NotesPage from "../pages/NotesPage";
import { ToastProvider } from "../components/ui";
import { QueryWrapper, createTestQueryClient } from "./utils/queryClient";
import { mockViewport } from "./mocks/matchMedia";
import { setDraftScope } from "../utils/drafts";
import { LiveUpdates } from "../live/useLiveUpdates";
import { setLiveConnectionFactoryForTests, stopLive } from "../live/liveController";

/**
 * L0 on the notes editor: a background refresh never shows a skeleton,
 * updates a clean editor in place, and never overwrites (or autosaves over)
 * what the user is typing; a note deleted elsewhere keeps its editor.
 */
const tiptap = vi.hoisted(() => ({ html: "", setContent: null, focused: false }));

vi.mock("@tiptap/react", () => ({
  useEditor: (options) => {
    if (tiptap.html === "") tiptap.html = options.content;
    const chain = () =>
      new Proxy({}, { get: (_t, prop) => (prop === "run" ? () => true : () => chain()) });
    return {
      getHTML: () => tiptap.html,
      getAttributes: () => ({}),
      isActive: () => false,
      get isFocused() {
        return tiptap.focused;
      },
      chain,
      commands: { setContent: (...args) => tiptap.setContent(...args) },
      state: { selection: { empty: true } },
    };
  },
  EditorContent: () => <div data-testid="notes-editor" />,
}));
vi.mock("@tiptap/starter-kit", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-color", () => ({ Color: {} }));
vi.mock("@tiptap/extension-text-style", () => ({ TextStyle: {} }));
vi.mock("@tiptap/extension-link", () => ({ default: { configure: () => ({}) } }));

const { apiMock } = vi.hoisted(() => ({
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
}));
vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, instanceId: 1 }, hasPermission: () => true }),
  useOptionalAuth: () => ({ user: { id: 1, instanceId: 1 }, hasPermission: () => true, refreshProfile: async () => {} }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const note = (extra = {}) => ({
  id: 10,
  title: "Shopping ideas",
  content: "<p>Milk</p>",
  color: "#fef3c7",
  ownerId: 1,
  updatedAt: "2026-12-14T10:00:00Z",
  ...extra,
});

function renderNotes(client) {
  return render(
    <QueryWrapper client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/notes/10"]}>
          <Routes>
            <Route path="/notes/:noteId?" element={<NotesPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

const refetchWith = async (client, notes) => {
  apiMock.getNotes.mockResolvedValueOnce(notes);
  await act(() => client.invalidateQueries({ queryKey: ["notes"] }));
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  setDraftScope(1, 1); // AuthContext is mocked: set the drafts' session scope as it would
  tiptap.html = "";
  tiptap.focused = false;
  tiptap.setContent = vi.fn((html) => {
    tiptap.html = html;
  });
  mockViewport(1280);
  apiMock.getTrash.mockResolvedValue([]);
  apiMock.updateNote.mockImplementation(async (id, payload) => ({ id, ...payload, updatedAt: "2026-12-15T10:00:00Z" }));
});
afterEach(() => {
  delete window.matchMedia;
});

describe("Notes: invisible background refresh (L0)", () => {
  it("updates a clean, unfocused editor in place, without a skeleton or a notice", async () => {
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note()]);
    const { container } = renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");

    await refetchWith(client, [note({ title: "Shopping list", content: "<p>Milk, bread</p>", updatedAt: "2026-12-15T09:00:00Z" })]);

    await waitFor(() => expect(title).toHaveValue("Shopping list"));
    expect(screen.getByRole("textbox", { name: "Title" })).toBe(title);
    expect(tiptap.setContent).toHaveBeenCalledWith("<p>Milk, bread</p>", { emitUpdate: false });
    expect(container.querySelector(".skeleton-frame")).toBeNull();
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
    expect(apiMock.updateNote).not.toHaveBeenCalled();
  });

  it("keeps what the user is typing, pauses autosave and offers to load the other version", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note()]);
    renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");
    await user.type(title, " (draft)");

    await refetchWith(client, [note({ title: "Renamed on the phone", updatedAt: "2026-12-15T09:00:00Z" })]);

    expect(await screen.findByText(/Changed elsewhere/)).toBeInTheDocument();
    expect(title).toHaveValue("Shopping ideas (draft)");
    expect(title).toHaveFocus();
    expect(tiptap.setContent).not.toHaveBeenCalled();
    // the autosave debounce (1 s) passes: nothing is sent over the other version
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(apiMock.updateNote).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Load their version" }));
    expect(title).toHaveValue("Renamed on the phone");
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(apiMock.updateNote).not.toHaveBeenCalled();
  });

  it("'keep mine' (dismiss) resumes autosave with the local version", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note()]);
    renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");
    await user.type(title, "!");
    await refetchWith(client, [note({ title: "Other", updatedAt: "2026-12-15T09:00:00Z" })]);
    await screen.findByText(/Changed elsewhere/);

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(apiMock.updateNote).toHaveBeenCalledWith(10, expect.objectContaining({ title: "Shopping ideas!" })));
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
  });

  it("a focused clean editor is not replaced under the cursor", async () => {
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note()]);
    renderNotes(client);
    await screen.findByDisplayValue("Shopping ideas");
    tiptap.focused = true;

    await refetchWith(client, [note({ content: "<p>Changed</p>", updatedAt: "2026-12-15T09:00:00Z" })]);

    expect(await screen.findByText(/Changed elsewhere/)).toBeInTheDocument();
    expect(tiptap.setContent).not.toHaveBeenCalled();
  });

  it("our own autosave does not come back as a change from elsewhere", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValue([note()]);
    renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");
    await user.type(title, "!");
    await waitFor(() => expect(apiMock.updateNote).toHaveBeenCalledTimes(1), { timeout: 2500 });
    apiMock.getNotes.mockResolvedValue([note({ title: "Shopping ideas!", updatedAt: "2026-12-15T10:00:00Z" })]);
    await act(() => client.invalidateQueries({ queryKey: ["notes"] }));

    await screen.findByText(/Saved/);
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
    expect(title).toHaveValue("Shopping ideas!");
  });

  it("a note deleted elsewhere keeps its editor and the text, with a notice", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note(), note({ id: 11, title: "Other note" })]);
    renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");
    await user.type(title, " – keep me");

    await refetchWith(client, [note({ id: 11, title: "Other note" })]);

    expect(await screen.findByText(/This note was deleted/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Title" })).toBe(title);
    expect(title).toHaveValue("Shopping ideas – keep me");
    expect(screen.queryByText("Note not found")).not.toBeInTheDocument();
    // K31 (L0W-03): never sent, never stored; only on screen, with "Copy text"
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(apiMock.updateNote).not.toHaveBeenCalled();
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith("mydashboard_draft:"))).toEqual([]);
    expect(screen.getByRole("button", { name: "Copy text" })).toBeInTheDocument();
  });

  it("a restored draft based on an older server version asks first and sends nothing (L0W-02)", async () => {
    sessionStorage.setItem(
      "mydashboard_draft:1:1|note:10",
      JSON.stringify({
        title: "My offline title",
        content: "<p>Milk</p>",
        color: "#fef3c7",
        base: JSON.stringify(["Shopping ideas", "<p>Milk</p>", "#fef3c7"]),
      }),
    );
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note({ title: "Renamed meanwhile", updatedAt: "2026-12-15T09:00:00Z" })]);
    renderNotes(client);

    expect(await screen.findByDisplayValue("My offline title")).toBeInTheDocument();
    expect(await screen.findByText(/Changed elsewhere/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(apiMock.updateNote).not.toHaveBeenCalled();
  });

  it("a draft of another user or instance is not restored (L0W-01)", async () => {
    sessionStorage.setItem("mydashboard_draft:2:1|note:10", JSON.stringify({ title: "Someone else", content: "", color: "#fef3c7" }));
    sessionStorage.setItem("mydashboard_draft:1:9|note:10", JSON.stringify({ title: "Other instance", content: "", color: "#fef3c7" }));
    setDraftScope(1, 2);
    setDraftScope(1, 1); // signing in drops drafts of other scopes
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note()]);
    renderNotes(client);
    expect(await screen.findByDisplayValue("Shopping ideas")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Someone else")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("Other instance")).not.toBeInTheDocument();
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith("mydashboard_draft:"))).toEqual([]);
  });

  it("403 on autosave (sharing revoked): access-lost message, no retry, nothing stored (L0W-03, L0W-08)", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValue([note({ ownerId: 2 })]);
    apiMock.updateNote.mockRejectedValue(Object.assign(new Error("forbidden"), { status: 403 }));
    renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");
    await user.type(title, "!");
    await user.tab();

    expect(await screen.findByText(/You no longer have access to this note/)).toBeInTheDocument();
    expect(title).toHaveValue("Shopping ideas!");
    await user.type(title, "?");
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(apiMock.updateNote).toHaveBeenCalledTimes(1);
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith("mydashboard_draft:"))).toEqual([]);
  });
});

describe("Notes: live events (L2, K31)", () => {
  let connection = null;
  beforeEach(() => {
    setLiveConnectionFactoryForTests((handlers) => {
      connection = { handlers, start: vi.fn(), stop: vi.fn(), renew: vi.fn(), nudge: vi.fn() };
      return connection;
    });
  });
  afterEach(() => {
    stopLive();
    setLiveConnectionFactoryForTests(null);
  });

  it("E6 while editing a shared note: refetch, 'no longer have access', text to copy, nothing saved or stored", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note({ ownerId: 2 })]);
    render(
      <QueryWrapper client={client}>
        <LiveUpdates />
      </QueryWrapper>,
    );
    renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");
    await user.type(title, " – mine");
    await waitFor(() => expect(connection).not.toBeNull());

    apiMock.getNotes.mockResolvedValue([]);
    act(() =>
      connection.handlers.onEnvelope({
        v: 1,
        eventId: "01940000-0000-7000-8000-0000000000e6",
        event: "ResourceAccessRevoked",
        resourceType: "note",
        resourceId: "10",
        version: 4,
        instanceId: "1",
        actorId: null,
        occurredAt: "2026-12-26T10:00:00Z",
      }),
    );

    expect(await screen.findByText(/no longer have access/)).toBeInTheDocument();
    expect(title).toHaveValue("Shopping ideas – mine");
    expect(screen.getByRole("button", { name: "Copy text" })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(apiMock.updateNote).not.toHaveBeenCalled();
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith("mydashboard_draft:"))).toEqual([]);
  });

  it("E2 from someone else while typing: the draft stays and the notice offers their version (K30)", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getNotes.mockResolvedValueOnce([note({ version: 1 })]);
    render(
      <QueryWrapper client={client}>
        <LiveUpdates />
      </QueryWrapper>,
    );
    renderNotes(client);
    const title = await screen.findByDisplayValue("Shopping ideas");
    await user.type(title, "!");
    await waitFor(() => expect(connection).not.toBeNull());
    apiMock.getNotes.mockResolvedValue([note({ version: 2, title: "Theirs" })]);
    act(() =>
      connection.handlers.onEnvelope({
        v: 1,
        eventId: "01940000-0000-7000-8000-0000000000e2",
        event: "ResourceUpdated",
        resourceType: "note",
        resourceId: "10",
        version: 2,
        instanceId: "1",
        actorId: "2",
        occurredAt: "2026-12-26T10:00:00Z",
      }),
    );
    expect(await screen.findByRole("button", { name: "Load their version" })).toBeInTheDocument();
    expect(title).toHaveValue("Shopping ideas!");
  });
});
