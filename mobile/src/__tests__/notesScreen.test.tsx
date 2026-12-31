/**
 * F4: rich-text notes on mobile. The WebView editor is replaced by a Jest
 * stand-in (`tentapMock`); everything else is the real screen.
 */
import React from "react";
import { Alert, Linking } from "react-native";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import NotesScreen from "../screens/NotesScreen";
import RichTextView from "../components/notes/RichTextView";
import { tentapMock } from "./__mocks__/tentap-editor";
import { invalidateLive } from "../live/liveBus";
import { LIVE } from "../live/invalidate";

jest.setTimeout(60000);

let mockPermissions: string[] = [];
const mockBeforeRemove: { handler?: (e: unknown) => void } = {};
const mockDispatch = jest.fn();

jest.mock("@react-navigation/native", () => ({
  useRoute: () => ({ params: undefined }),
  useNavigation: () => ({
    navigate: jest.fn(),
    dispatch: mockDispatch,
    addListener: (_name: string, handler: (e: unknown) => void) => {
      mockBeforeRemove.handler = handler;
      return () => {
        mockBeforeRemove.handler = undefined;
      };
    },
  }),
  useFocusEffect: () => {},
}));

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    hasPermission: (p: string) => mockPermissions.includes(p),
  }),
}));

jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback }),
}));

jest.mock("../hooks/useDeleteWithUndo", () => ({
  useDeleteWithUndo: () => jest.fn(),
  fillTemplate: (s: string) => s,
}));

jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    getNotes: jest.fn(),
    updateNote: jest.fn(),
    createNote: jest.fn(),
    deleteNote: jest.fn(),
  },
}));

import api from "../api/api";

const baseNote = {
  id: 1,
  title: "Plan",
  content: "",
  color: "#fef3c7",
  ownerId: "u1",
  createdAt: "2026-12-01T10:00:00Z",
};

const RICH_HTML =
  '<h2>Plan</h2><p><strong>bold</strong> <em>it</em> <s>s</s> <code>c</code> <span style="color: #dc2626">red</span> <a href="https://example.com" target="_blank" rel="noopener noreferrer nofollow">site</a></p><ul><li><p>one</p></li></ul><blockquote><p>q</p></blockquote>';

function setNote(content: string) {
  (api.getNotes as jest.Mock).mockResolvedValue([{ ...baseNote, content }]);
  (api.updateNote as jest.Mock).mockImplementation(
    (_id: number, payload: { title: string; content: string; color: string }) =>
      Promise.resolve({ ...baseNote, ...payload }),
  );
}

async function renderScreen() {
  const utils = await render(<NotesScreen />);
  await act(async () => {
    await Promise.resolve();
  });
  return utils;
}

describe("NotesScreen rich text (F4)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    tentapMock.reset();
    mockPermissions = ["notes.view", "notes.manage"];
    mockBeforeRemove.handler = undefined;
  });

  it("loads stored HTML into the editor without flattening it", async () => {
    setNote(RICH_HTML);
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    expect(tentapMock.initialContent).toBe(RICH_HTML);
  });

  it("loads a legacy plain-text note as paragraphs", async () => {
    setNote("first line\nsecond & line 1 < 2");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    expect(tentapMock.initialContent).toBe(
      "<p>first line</p><p>second &amp; line 1 &lt; 2</p>",
    );
  });

  it("saves the edited HTML with its formatting (round trip)", async () => {
    setNote(RICH_HTML);
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    const edited = RICH_HTML + "<h1>New heading</h1><ol><li><p>1</p></li></ol>";
    await act(async () => {
      tentapMock.edit(edited);
    });
    const save = await screen.findByRole("button", { name: "Save" });
    await act(async () => {
      await fireEvent.press(save);
    });

    await waitFor(() => expect(api.updateNote).toHaveBeenCalledTimes(1));
    expect(api.updateNote).toHaveBeenCalledWith(1, {
      title: "Plan",
      content: edited,
      color: "#fef3c7",
    });
    // Saved: the Save button is gone again.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull(),
    );
  });

  it("sanitizes what the editor returns before sending it to the API", async () => {
    setNote("<p>x</p>");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    await act(async () => {
      tentapMock.edit(
        '<p onclick="x()">hi <a href="javascript:alert(1)">l</a></p><script>alert(1)</script><img src=x onerror=alert(1)><span style="position:fixed;color:#111111">c</span>',
      );
    });
    await act(async () => {
      await fireEvent.press(await screen.findByRole("button", { name: "Save" }));
    });
    await waitFor(() => expect(api.updateNote).toHaveBeenCalled());
    const sent = (api.updateNote as jest.Mock).mock.calls[0][1].content;
    expect(sent).toBe(
      '<p>hi <a>l</a></p><span style="color: #111111">c</span>',
    );
    expect(sent).not.toMatch(/script|onerror|onclick|javascript/i);
  });

  it("does not mark the note dirty when the editor only re-serialises it", async () => {
    setNote("<p>x</p>");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    await act(async () => {
      tentapMock.edit("<p>x</p>");
    });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("toolbar buttons are labelled, at least 44pt and drive the editor", async () => {
    setNote("<p>x</p>");
    await renderScreen();
    const bold = await screen.findByRole("button", { name: "Bold" });
    const flat = Object.assign({}, ...[bold.props.style].flat(Infinity).filter(Boolean));
    expect(flat.minWidth).toBeGreaterThanOrEqual(44);
    expect(flat.minHeight).toBeGreaterThanOrEqual(44);
    for (const name of [
      "Undo", "Redo", "Italic", "Strikethrough", "Inline code", "Heading 1",
      "Heading 2", "Heading 3", "Bulleted list", "Numbered list", "Quote",
      "Link", "Text colour",
    ]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    await fireEvent.press(bold);
    await fireEvent.press(screen.getByRole("button", { name: "Heading 2" }));
    await fireEvent.press(screen.getByRole("button", { name: "Undo" }));
    expect(tentapMock.calls.map((c) => c.name)).toEqual([
      "toggleBold",
      "toggleHeading",
      "undo",
    ]);
    expect(tentapMock.calls[1].args).toEqual([2]);
  });

  it("applies a text colour and validates link addresses", async () => {
    setNote("<p>x</p>");
    await renderScreen();
    await fireEvent.press(await screen.findByRole("button", { name: "Text colour" }));
    await fireEvent.press(screen.getByRole("button", { name: "Text colour #dc2626" }));
    expect(tentapMock.calls.at(-1)).toEqual({ name: "setColor", args: ["#dc2626"] });

    await fireEvent.press(screen.getByRole("button", { name: "Link" }));
    const input = screen.getByLabelText("Address (URL)");
    await fireEvent.changeText(input, "javascript:alert(1)");
    await fireEvent.press(screen.getByRole("button", { name: "Insert" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(tentapMock.calls.some((c) => c.name === "setLink")).toBe(false);

    await fireEvent.changeText(input, "https://example.com");
    await fireEvent.press(screen.getByRole("button", { name: "Insert" }));
    expect(tentapMock.calls.at(-1)).toEqual({
      name: "setLink",
      args: ["https://example.com"],
    });
  });

  it("is read-only without notes.manage: formatted render, no toolbar, no editor", async () => {
    mockPermissions = ["notes.view"];
    setNote(RICH_HTML);
    await renderScreen();
    await screen.findByText("bold");
    expect(screen.queryByTestId("tentap-richtext")).toBeNull();
    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.getByText("one")).toBeTruthy();
  });

  it("keeps notes with a code block or rule out of the editor (no data loss)", async () => {
    const html = '<p>a</p><pre><code class="language-js">x = 1</code></pre><hr>';
    setNote(html);
    await renderScreen();
    await screen.findByText(/Edit it in the web app/);
    expect(screen.queryByTestId("tentap-richtext")).toBeNull();
    expect(screen.getByText("x = 1")).toBeTruthy();

    // Title edit saves the stored content untouched.
    await fireEvent.changeText(screen.getByDisplayValue("Plan"), "Plan 2");
    await act(async () => {
      await fireEvent.press(await screen.findByRole("button", { name: "Save" }));
    });
    await waitFor(() => expect(api.updateNote).toHaveBeenCalled());
    expect((api.updateNote as jest.Mock).mock.calls[0][1]).toEqual({
      title: "Plan 2",
      content: html,
      color: "#fef3c7",
    });
  });

  it("warns about unsaved changes when leaving the screen", async () => {
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    setNote("<p>x</p>");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");

    // Clean: leaving is not blocked.
    const clean = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
    mockBeforeRemove.handler?.(clean);
    expect(clean.preventDefault).not.toHaveBeenCalled();

    await act(async () => {
      tentapMock.edit("<p>changed</p>");
    });
    await screen.findByRole("button", { name: "Save" });
    const dirty = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
    mockBeforeRemove.handler?.(dirty);
    expect(dirty.preventDefault).toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      "Unsaved changes",
      expect.any(String),
      expect.arrayContaining([
        expect.objectContaining({ text: "Keep editing" }),
        expect.objectContaining({ text: "Discard" }),
        expect.objectContaining({ text: "Save" }),
      ]),
    );

    // "Save" in the dialog saves and then leaves.
    const buttons = alertSpy.mock.calls.at(-1)?.[2] as { text: string; onPress?: () => void }[];
    await act(async () => {
      buttons.find((b) => b.text === "Save")?.onPress?.();
    });
    await waitFor(() => expect(api.updateNote).toHaveBeenCalled());
    await waitFor(() => expect(mockDispatch).toHaveBeenCalledWith(dirty.data.action));
    alertSpy.mockRestore();
  });

  it("creates new notes as paragraphs (same HTML shape as the web)", async () => {
    setNote("<p>x</p>");
    (api.createNote as jest.Mock).mockImplementation((p) =>
      Promise.resolve({ ...baseNote, id: 2, ...p }),
    );
    await renderScreen();
    // Phone layout: the create form sits behind the "New note" toggle.
    await fireEvent.press(await screen.findByText("New note"));
    await fireEvent.changeText(
      await screen.findByPlaceholderText("Start writing…"),
      "line 1\nline <2>",
    );
    await act(async () => {
      await fireEvent.press(screen.getByText("Create note"));
    });
    await waitFor(() => expect(api.createNote).toHaveBeenCalled());
    expect((api.createNote as jest.Mock).mock.calls[0][0].content).toBe(
      "<p>line 1</p><p>line &lt;2&gt;</p>",
    );
  });
});

describe("RichTextView", () => {
  it("renders formatting and opens only http(s)/mailto/tel links", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(
      <RichTextView
        html={
          '<p><a href="https://example.com">web</a> <a href="javascript:alert(1)">bad</a> <a href="tel:+48123">phone</a> <a href="/rel">rel</a></p><script>alert(1)</script>'
        }
      />,
    );
    await fireEvent.press(screen.getByText("web"));
    expect(open).toHaveBeenCalledWith("https://example.com");
    await fireEvent.press(screen.getByText("phone"));
    expect(open).toHaveBeenCalledWith("tel:+48123");
    open.mockClear();
    await fireEvent.press(screen.getByText("bad"));
    await fireEvent.press(screen.getByText("rel"));
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByText(/alert/)).toBeNull();
    open.mockRestore();
  });

  it("renders legacy plain text as paragraphs", async () => {
    await render(<RichTextView html={"one\ntwo"} />);
    expect(screen.getByText("one")).toBeTruthy();
    expect(screen.getByText("two")).toBeTruthy();
  });
});

describe("NotesScreen live refresh (L0)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    tentapMock.reset();
    mockPermissions = ["notes.view", "notes.manage"];
  });

  it("a clean note shows the newer server version in place: no spinner, no editor remount", async () => {
    setNote("<p>old</p>");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    const editorBefore = screen.getByTestId("tentap-richtext");
    (api.getNotes as jest.Mock).mockResolvedValue([{ ...baseNote, content: "<p>new from the web</p>", updatedAt: "2026-12-25T10:00:00Z" }]);
    await act(async () => {
      invalidateLive([LIVE.notes]);
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(screen.getByTestId("tentap-richtext")).toBe(editorBefore);
    expect(tentapMock.calls.find((c) => c.name === "setContent")?.args[0]).toBe("<p>new from the web</p>");
    expect(screen.queryByTestId("note-remote-changed")).toBeNull();
  });

  it("an edited note keeps the draft and shows a subtle notice instead of overwriting it", async () => {
    setNote("<p>old</p>");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    await act(async () => {
      tentapMock.edit("<p>my draft</p>");
    });
    (api.getNotes as jest.Mock).mockResolvedValue([{ ...baseNote, content: "<p>changed elsewhere</p>", updatedAt: "2026-12-25T10:00:00Z" }]);
    await act(async () => {
      invalidateLive([LIVE.notes]);
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(tentapMock.calls.some((c) => c.name === "setContent")).toBe(false);
    expect(await screen.findByTestId("note-remote-changed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("the title being typed is not overwritten by a background refresh", async () => {
    setNote("<p>x</p>");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    const title = screen.getByDisplayValue("Plan");
    await fireEvent(title, "focus");
    await fireEvent.changeText(title, "Plan B");
    (api.getNotes as jest.Mock).mockResolvedValue([{ ...baseNote, title: "Other title", content: "<p>x</p>", updatedAt: "2026-12-25T10:00:00Z" }]);
    await act(async () => {
      invalidateLive([LIVE.notes]);
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(screen.getByDisplayValue("Plan B")).toBeTruthy();
    expect(screen.getByTestId("note-remote-changed")).toBeTruthy();
  });
});

describe("NotesScreen lost access (K31)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    tentapMock.reset();
    mockPermissions = ["notes.view", "notes.manage"];
  });

  it("an edited note that disappears: the text can be copied, nothing is saved", async () => {
    setNote("<p>old</p>");
    await renderScreen();
    await screen.findByTestId("tentap-richtext");
    await act(async () => {
      tentapMock.edit("<p>my draft</p>");
    });
    (api.getNotes as jest.Mock).mockResolvedValue([]);
    await act(async () => {
      invalidateLive([LIVE.notes]);
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(screen.getByTestId("note-lost")).toBeTruthy();
    expect(screen.getByText(/my draft/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(api.updateNote).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(/my draft/)).toBeNull();
  });
});
