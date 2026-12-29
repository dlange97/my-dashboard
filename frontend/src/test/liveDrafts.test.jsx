import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { useNoteAutosave } from "../hooks/useNoteAutosave";
import {
  clearAllDrafts,
  draftKey,
  draftScopeOf,
  endDraftScope,
  flushDrafts,
  hasDraft,
  registerDraftProvider,
  saveDraft,
  setDraftScope,
  takeDraft,
} from "../utils/drafts";

/** L0W-01 / L0W-03 (SR-L46, K31): unsaved note text never outlives its session or its access. */
const listeners = vi.hoisted(() => new Set());
const apiMock = vi.hoisted(() => ({
  me: vi.fn(),
  getMyInstances: vi.fn(),
  logout: vi.fn(),
  resolveInstanceBySubdomain: vi.fn(),
}));
vi.mock("../api/api", () => ({
  default: apiMock,
  onSessionExpired: (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  onSessionRefreshed: () => () => {},
  onInstanceAccessLost: () => () => {},
}));

const storedDrafts = () => Object.keys(sessionStorage).filter((name) => name.startsWith("mydashboard_draft:"));
const stored = (key) => sessionStorage.getItem(`mydashboard_draft:${key}`) !== null;
const profile = (id) => ({ id, email: `${id}@example.com`, roles: ["ROLE_USER"], status: "active", permissions: ["notes.view"] });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  listeners.clear();
  endDraftScope();
});

describe("drafts: session scope", () => {
  it("writes, reads and flushes only in the active scope", () => {
    setDraftScope("u1", "i1");
    const mine = draftKey(draftScopeOf("u1", "i1"), "note:5");
    const other = draftKey(draftScopeOf("u2", "i1"), "note:5");
    saveDraft(mine, { title: "A" });
    saveDraft(other, { title: "B" });
    expect(hasDraft(mine)).toBe(true);
    expect(stored(other)).toBe(false);

    const unregister = registerDraftProvider(draftKey("u1:i1", "note:6"), () => ({ title: "C" }));
    const unregisterOther = registerDraftProvider(draftKey("u2:i1", "note:6"), () => ({ title: "D" }));
    flushDrafts();
    unregister();
    unregisterOther();
    expect(takeDraft(draftKey("u1:i1", "note:6"))).toEqual({ title: "C" });
    expect(stored(draftKey("u2:i1", "note:6"))).toBe(false);
    expect(takeDraft(mine)).toEqual({ title: "A" });
    expect(takeDraft(mine)).toBeNull();
  });

  it("without a session nothing is written or read", () => {
    setDraftScope("u1", "i1");
    const key = draftKey("u1:i1", "note:5");
    saveDraft(key, { title: "A" });
    endDraftScope();
    expect(takeDraft(key)).toBeNull();
    saveDraft(draftKey("u1:i1", "note:7"), { title: "late" });
    expect(stored(draftKey("u1:i1", "note:7"))).toBe(false);
    expect(stored(key)).toBe(true); // kept for the same user (forced logout)
  });

  it("another user or another instance drops every draft of other scopes; an unscoped key is never valid", () => {
    setDraftScope("u1", "i1");
    saveDraft(draftKey("u1:i1", "note:5"), { title: "A" });
    sessionStorage.setItem("mydashboard_draft:note:5", JSON.stringify({ title: "legacy" }));
    endDraftScope();

    setDraftScope("u1", null); // same user, no instance yet: own drafts stay, foreign ones go
    expect(storedDrafts()).toEqual(["mydashboard_draft:u1:i1|note:5"]);

    setDraftScope("u1", "i2"); // instance switch
    expect(storedDrafts()).toEqual([]);

    saveDraft(draftKey("u1:i2", "note:5"), { title: "B" });
    endDraftScope();
    setDraftScope("u2", "i2"); // another user on this device
    expect(storedDrafts()).toEqual([]);
  });

  it("hasDraft sees only the active scope (L0WF-04)", () => {
    endDraftScope();
    sessionStorage.setItem("mydashboard_draft:u2:i1|note:5", "{}");
    setDraftScope("u2", "i1");
    expect(hasDraft(draftKey("u2:i1", "note:5"))).toBe(true);
    endDraftScope();
    expect(hasDraft(draftKey("u2:i1", "note:5"))).toBe(false);
  });

  it("clearAllDrafts removes everything", () => {
    setDraftScope("u1", "i1");
    saveDraft(draftKey("u1:i1", "note:5"), { title: "A" });
    clearAllDrafts();
    expect(storedDrafts()).toEqual([]);
  });
});

function Editor({ scope }) {
  const autosave = useNoteAutosave({
    draftKey: draftKey(scope, "note:n1"),
    getPayload: () => ({ title: "secret text of A" }),
    save: vi.fn(),
    paused: true, // "changed elsewhere": nothing is sent, leaving keeps a draft
  });
  return (
    <button type="button" onClick={autosave.markDirty}>
      type
    </button>
  );
}

function Probe() {
  const { user, logout, login } = useAuth();
  return (
    <>
      <span data-testid="who">{user?.id ?? "nobody"}</span>
      {user?.instanceId && <Editor scope={draftScopeOf(user.id, user.instanceId)} />}
      <button type="button" onClick={logout}>
        logout
      </button>
      <button type="button" onClick={() => login({ user: profile("u-2"), instanceId: "inst-1" })}>
        login-b
      </button>
    </>
  );
}

async function signedInAs(id) {
  localStorage.setItem("dashboard_user", JSON.stringify({ ...profile(id), instanceId: "inst-1" }));
  localStorage.setItem("dashboard_instance_id", "inst-1");
  apiMock.me.mockResolvedValue({ user: profile(id) });
  apiMock.logout.mockResolvedValue(null);
  apiMock.getMyInstances.mockResolvedValue([{ id: "inst-1" }]);
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await screen.findByRole("button", { name: "type" });
}

describe("drafts and the session (AuthContext)", () => {
  it("an explicit logout leaves no draft, also from the editor it unmounts (L0W-01 PoC)", async () => {
    const user = userEvent.setup();
    await signedInAs("u-1");
    await user.click(screen.getByRole("button", { name: "type" }));
    // a draft stored earlier in this session (e.g. a failed save)
    saveDraft(draftKey("u-1:inst-1", "note:n2"), { title: "older" });
    expect(storedDrafts()).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "logout" }));

    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts()).toEqual([]);
  });

  it("a forced logout keeps the draft for the same user; another user's login drops it", async () => {
    const user = userEvent.setup();
    await signedInAs("u-1");
    await user.click(screen.getByRole("button", { name: "type" }));

    act(() => listeners.forEach((listener) => listener({ code: "refresh_expired" })));
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts()).toEqual(["mydashboard_draft:u-1:inst-1|note:n1"]);
    expect(sessionStorage.getItem("mydashboard_draft:u-1:inst-1|note:n1")).toContain("secret text of A");

    await user.click(screen.getByRole("button", { name: "login-b" }));
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("u-2"));
    expect(storedDrafts()).toEqual([]);
    expect(takeDraft("u-1:inst-1|note:n1")).toBeNull();
  });
});

describe("autosave after access loss (L0W-03, K31)", () => {
  it.each([404, 403])("after %i: no more saves, nothing stored, text only in memory", async (status) => {
    setDraftScope("u1", "i1");
    const key = draftKey("u1:i1", "note:n1");
    const save = vi.fn().mockRejectedValue(Object.assign(new Error("gone"), { status }));
    const { result, unmount } = renderHook(() =>
      useNoteAutosave({ draftKey: key, getPayload: () => ({ title: "text" }), save }),
    );
    act(() => result.current.markDirty());
    await act(() => result.current.flush());
    expect(result.current.lost).toBe(status);
    expect(stored(key)).toBe(false);

    act(() => result.current.markDirty());
    await act(() => result.current.flush());
    expect(save).toHaveBeenCalledTimes(1);

    flushDrafts(); // forced logout meanwhile
    unmount();
    expect(stored(key)).toBe(false);
  });

  it("persist: false stores nothing on unmount", () => {
    setDraftScope("u1", "i1");
    const key = draftKey("u1:i1", "note:n1");
    const { result, unmount } = renderHook(() =>
      useNoteAutosave({ draftKey: key, getPayload: () => ({ title: "text" }), save: vi.fn(), paused: true, persist: false }),
    );
    act(() => result.current.markDirty());
    unmount();
    expect(stored(key)).toBe(false);
  });

  it("a draft carries the server version it was based on (L0W-02)", async () => {
    setDraftScope("u1", "i1");
    const key = draftKey("u1:i1", "note:n1");
    const { result, unmount } = renderHook(() =>
      useNoteAutosave({
        draftKey: key,
        getPayload: () => ({ title: "text" }),
        save: vi.fn(),
        paused: true,
        draftMeta: () => ({ base: "v1" }),
      }),
    );
    act(() => result.current.markDirty());
    unmount();
    expect(takeDraft(key)).toEqual({ title: "text", base: "v1" });
  });
});

describe("forced logout: drafts follow the session-end policy (L0WF-01, SR-C36)", () => {
  const WIPE = ["refresh_revoked", "refresh_reused", "account_inactive", "refresh_invalid", "client_type_mismatch", "something_new", null];
  const KEEP = ["refresh_expired", "transient"];

  async function dirtyEditor() {
    const user = userEvent.setup();
    await signedInAs("u-1");
    await user.click(screen.getByRole("button", { name: "type" }));
    // a draft stored earlier in this session (e.g. a failed save)
    saveDraft(draftKey("u-1:inst-1", "note:n2"), { title: "older" });
  }

  it.each(WIPE)("this tab, code %s: no draft is written and older ones go", async (code) => {
    await dirtyEditor();
    const peer = new BroadcastChannel("mydashboard-auth");
    const messages = [];
    peer.onmessage = (event) => messages.push(event.data);

    act(() => listeners.forEach((listener) => listener({ code })));

    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts()).toEqual([]);
    // the other tabs get the code, so they apply the same rule
    await waitFor(() => expect(messages).toContainEqual(expect.objectContaining({ type: "logout", reason: "expired", code })));
    peer.close();
  });

  it.each(KEEP)("this tab, code %s (plain end): the draft stays for the same user", async (code) => {
    await dirtyEditor();
    act(() => listeners.forEach((listener) => listener({ code })));
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts().sort()).toEqual(["mydashboard_draft:u-1:inst-1|note:n1", "mydashboard_draft:u-1:inst-1|note:n2"]);
  });

  it("this tab, refresh_missing: kept only when the cookie really expired", async () => {
    await dirtyEditor();
    localStorage.setItem("dashboard_refresh_expires_at", String(Date.now() - 1000));
    act(() => listeners.forEach((listener) => listener({ code: "refresh_missing" })));
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts()).toHaveLength(2);
  });

  it("this tab, refresh_missing long before the expiry: wipe", async () => {
    await dirtyEditor();
    localStorage.setItem("dashboard_refresh_expires_at", String(Date.now() + 10 * 24 * 3600 * 1000));
    act(() => listeners.forEach((listener) => listener({ code: "refresh_missing" })));
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts()).toEqual([]);
  });

  it.each([...WIPE, undefined])("other tab, code %s from the peer: no draft is written (fail closed)", async (code) => {
    await dirtyEditor();
    const peer = new BroadcastChannel("mydashboard-auth");
    peer.postMessage(code === undefined ? { type: "logout", reason: "expired" } : { type: "logout", reason: "expired", code });
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts()).toEqual([]);
    peer.close();
  });

  it.each(KEEP)("other tab, code %s from the peer (plain end): the draft stays", async (code) => {
    await dirtyEditor();
    const peer = new BroadcastChannel("mydashboard-auth");
    peer.postMessage({ type: "logout", reason: "expired", code });
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("nobody"));
    expect(storedDrafts()).toContain("mydashboard_draft:u-1:inst-1|note:n1");
    peer.close();
  });
});
