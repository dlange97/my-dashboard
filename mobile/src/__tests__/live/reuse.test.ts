// L0: background refreshes keep references of unchanged data (no re-render, no marker flash).
import { reuseUnchanged, sameData } from "../../live/reuse";

describe("reuseUnchanged", () => {
  it("returns the previous array when nothing changed", () => {
    const prev = [{ id: 1, title: "a", tags: ["x"] }, { id: 2, title: "b", tags: [] }];
    const next = JSON.parse(JSON.stringify(prev));
    expect(reuseUnchanged(prev, next)).toBe(prev);
  });

  it("keeps unchanged items by id, also when the order changes or an item is added", () => {
    const a = { id: 1, title: "a" };
    const b = { id: 2, title: "b" };
    const out = reuseUnchanged([a, b], [{ id: 3, title: "c" }, { id: 2, title: "b" }, { id: 1, title: "A" }]);
    expect(out[1]).toBe(b);
    expect(out[2]).not.toBe(a);
    expect(out[2]).toEqual({ id: 1, title: "A" });
  });

  it("handles objects and first loads", () => {
    const prev = { list: [{ id: 1 }], count: 1 };
    const out = reuseUnchanged(prev, { list: [{ id: 1 }], count: 2 });
    expect(out.list).toBe(prev.list);
    expect(out.count).toBe(2);
    const first = [{ id: 1 }];
    expect(reuseUnchanged(undefined, first)).toBe(first);
    expect(sameData({ a: 1 }, { a: 1, b: undefined })).toBe(false);
  });
});
