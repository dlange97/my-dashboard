import { describe, it, expect, beforeEach } from "vitest";
import { registerDraftProvider, flushDrafts, takeDraft, hasDraft, draftKey, setDraftScope, endDraftScope } from "../utils/drafts";

describe("session-expiry drafts", () => {
  beforeEach(() => {
    sessionStorage.clear();
    endDraftScope();
    setDraftScope("u1", "i1");
  });

  it("keeps an unsaved draft across a forced logout and hands it back once", () => {
    const key = draftKey("u1:i1", "note:5");
    const unregister = registerDraftProvider(key, () => ({ title: "Plan", body: "<p>x</p>" }));
    flushDrafts();
    unregister();

    expect(hasDraft(key)).toBe(true);
    expect(takeDraft(key)).toEqual({ title: "Plan", body: "<p>x</p>" });
    expect(takeDraft(key)).toBeNull();
  });

  it("stores nothing for views without changes", () => {
    const key = draftKey("u1:i1", "todo:new");
    const unregister = registerDraftProvider(key, () => null);
    flushDrafts();
    unregister();
    expect(hasDraft(key)).toBe(false);
  });
});
