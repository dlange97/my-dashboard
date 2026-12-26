import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { createTestQueryClient } from "./utils/queryClient";
import { LIVE_ENTITY_TYPES, invalidateForChange, queryKeysForChange } from "../live/invalidate";
import { findLive, useLiveDraft } from "../live/useLiveDraft";

describe("live/invalidate: push change → query keys (no transport)", () => {
  it.each([
    ["todo", [["todos", 7]]],
    ["shoppingList", [["shopping-lists", 7]]],
    ["shoppingProduct", [["shopping-lists", 7]]],
    ["note", [["notes", 7], ["notes-trash", 7]]],
    ["event", [["events", 7]]],
    ["route", [["map-routes", 7]]],
    ["mapPoint", [["map-points", 7]]],
    ["aiIntegration", [["ai-integrations", 7]]],
    ["user", [["users", 7]]],
    ["accessRequest", [["access-requests-count", 7]]],
  ])("%s → %j", (entityType, keys) => {
    expect(queryKeysForChange({ entityType, id: 12, instanceId: 7 }, 7)).toEqual(keys);
    expect(queryKeysForChange({ entityType, id: "a1-b2", instanceId: 7 }, 7)).toEqual(keys);
  });

  it("maps a change of the instance list without an active instance", () => {
    expect(queryKeysForChange({ entityType: "instance" }, null)).toEqual([["my-instances"]]);
  });

  it("covers every declared entity type", () => {
    LIVE_ENTITY_TYPES.forEach((entityType) => expect(queryKeysForChange({ entityType, instanceId: 1 }, 1).length).toBeGreaterThan(0));
  });

  it.each([
    ["no change", null],
    ["not an object", "todo"],
    ["unknown type", { entityType: "checklistTemplate", id: 1 }],
    ["prototype key", { entityType: "constructor" }],
    ["prototype key 2", { entityType: "__proto__" }],
    ["type not a string", { entityType: ["todo"] }],
    ["bad id characters", { entityType: "todo", id: "1/../2" }],
    ["id too long", { entityType: "todo", id: "x".repeat(65) }],
    ["negative id", { entityType: "todo", id: -1 }],
    ["fractional id", { entityType: "todo", id: 1.5 }],
    ["id object", { entityType: "todo", id: { toString: () => "1" } }],
    ["another instance", { entityType: "todo", id: 1, instanceId: 8 }],
    ["missing instanceId (L0W-04)", { entityType: "todo", id: 1 }],
    ["null instanceId", { entityType: "note", id: 1, instanceId: null }],
    ["bad instanceId", { entityType: "event", id: 1, instanceId: "7/../8" }],
  ])("ignores %s", (_name, change) => {
    expect(queryKeysForChange(change, 7)).toEqual([]);
  });

  it("ignores instance-scoped changes while no instance is active", () => {
    expect(queryKeysForChange({ entityType: "todo", id: 1, instanceId: 1 }, null)).toEqual([]);
    expect(queryKeysForChange({ entityType: "todo", id: 1, instanceId: 1 }, "")).toEqual([]);
  });

  it("invalidates only the affected queries, never writes data, keeps a running fetch", async () => {
    const client = createTestQueryClient();
    client.setQueryData(["todos", 7], [{ id: 1, text: "Milk" }]);
    client.setQueryData(["notes", 7], []);
    client.setQueryData(["todos", 8], []);
    const spy = vi.spyOn(client, "invalidateQueries");

    const count = await invalidateForChange(client, { entityType: "todo", id: 1, instanceId: 7, text: "<img onerror=x>" }, 7);

    expect(count).toBe(1);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["todos", 7] }, { cancelRefetch: false });
    expect(client.getQueryState(["todos", 7]).isInvalidated).toBe(true);
    expect(client.getQueryState(["notes", 7]).isInvalidated).toBe(false);
    expect(client.getQueryState(["todos", 8]).isInvalidated).toBe(false);
    expect(client.getQueryData(["todos", 7])).toEqual([{ id: 1, text: "Milk" }]);
  });

  it("does nothing for an ignored change", async () => {
    const client = createTestQueryClient();
    const spy = vi.spyOn(client, "invalidateQueries");
    expect(await invalidateForChange(client, { entityType: "nope" }, 7)).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("live/useLiveDraft", () => {
  const toDraft = (item) => ({ name: item?.name ?? "" });

  it("follows the server while the draft is untouched", () => {
    const { result, rerender } = renderHook(({ source }) => useLiveDraft(source, toDraft), {
      initialProps: { source: { id: 1, name: "Milk" } },
    });
    expect(result.current.draft).toEqual({ name: "Milk" });
    rerender({ source: { id: 1, name: "Oat milk" } });
    expect(result.current.draft).toEqual({ name: "Oat milk" });
    expect(result.current.stale).toBe(false);
  });

  it("keeps a dirty draft and reports the newer server version", () => {
    const { result, rerender } = renderHook(({ source }) => useLiveDraft(source, toDraft), {
      initialProps: { source: { id: 1, name: "Milk" } },
    });
    act(() => result.current.setDraft({ name: "Milk 2%" }));
    rerender({ source: { id: 1, name: "Oat milk" } });
    expect(result.current.draft).toEqual({ name: "Milk 2%" });
    expect(result.current.dirty).toBe(true);
    expect(result.current.stale).toBe(true);

    act(() => result.current.reload());
    expect(result.current.draft).toEqual({ name: "Oat milk" });
    expect(result.current.stale).toBe(false);
    expect(result.current.dirty).toBe(false);
  });

  it("ignores server changes of fields the form does not edit", () => {
    const { result, rerender } = renderHook(({ source }) => useLiveDraft(source, toDraft), {
      initialProps: { source: { id: 1, name: "Milk", sharedWith: [] } },
    });
    act(() => result.current.setDraft({ name: "Milk 2%" }));
    rerender({ source: { id: 1, name: "Milk", sharedWith: [5] } });
    expect(result.current.stale).toBe(false);
    expect(result.current.draft).toEqual({ name: "Milk 2%" });
  });

  it("does not compare while paused (own save in flight)", () => {
    const { result, rerender } = renderHook(({ source, paused }) => useLiveDraft(source, toDraft, { paused }), {
      initialProps: { source: { id: 1, name: "Milk" }, paused: false },
    });
    act(() => result.current.setDraft({ name: "Milk 2%" }));
    rerender({ source: { id: 1, name: "Milk 2%" }, paused: true });
    expect(result.current.stale).toBe(false);
  });

  it("reports an item that disappeared", () => {
    const { result, rerender } = renderHook(({ source }) => useLiveDraft(source, toDraft), {
      initialProps: { source: { id: 1, name: "Milk" } },
    });
    rerender({ source: null });
    expect(result.current.removed).toBe(true);
    expect(result.current.draft).toEqual({ name: "Milk" });
  });

  it("a create form (no source) is never stale or removed", () => {
    const { result } = renderHook(() => useLiveDraft(null, toDraft));
    expect(result.current.draft).toEqual({ name: "" });
    expect(result.current.stale).toBe(false);
    expect(result.current.removed).toBe(false);
  });

  it("findLive resolves a snapshot to the cached item or flags it as removed", () => {
    const list = [{ id: 1, name: "New" }];
    expect(findLive(list, { id: 1, name: "Old" })).toEqual({ item: list[0], removed: false });
    expect(findLive(list, { id: 2, name: "Gone" })).toEqual({ item: { id: 2, name: "Gone" }, removed: true });
    expect(findLive(list, null)).toEqual({ item: null, removed: false });
    expect(findLive(list, { id: "1" }).item).toBe(list[0]);
  });
});

describe("live/useSessionWrite (SR-L36, L0W-05)", () => {
  it("drops a cache write that lands after logout / instance switch", async () => {
    const { useSessionWrite } = await import("../live/useSessionWrite");
    const { QueryWrapper } = await import("./utils/queryClient");
    const React = await import("react");
    const client = createTestQueryClient();
    const wrapper = ({ children }) => React.createElement(QueryWrapper, { client }, children);
    const { result } = renderHook(() => useSessionWrite(), { wrapper });

    result.current(["map-routes", 7], () => [{ id: 1 }]);
    expect(client.getQueryData(["map-routes", 7])).toEqual([{ id: 1 }]);

    // a slow mutation of the old session answers after clear() (logout, instance switch)
    client.clear();
    result.current(["map-routes", 7], (prev) => [...(prev ?? []), { id: 2, name: "late" }]);
    expect(client.getQueryData(["map-routes", 7])).toBeUndefined();

    // a view mounted in the new session writes normally
    const fresh = renderHook(() => useSessionWrite(), { wrapper });
    fresh.result.current(["map-routes", 7], () => [{ id: 3 }]);
    expect(client.getQueryData(["map-routes", 7])).toEqual([{ id: 3 }]);
  });
});
