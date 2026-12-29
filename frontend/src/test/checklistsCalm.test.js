// Quiet synchronisation: quick rounds are invisible, lasting states and problems are shown.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCalmSummary } from "../checklists/useCalm";

const of = (kind, extra = {}) => ({ kind, pending: kind === "synced" ? 0 : 1, retryInS: null, ...extra });
const pass = (ms) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = () => renderHook(({ summary }) => useCalmSummary(summary), { initialProps: { summary: of("synced") } });

describe("useCalmSummary", () => {
  it("never shows a quick synchronisation", () => {
    const { result, rerender } = setup();
    rerender({ summary: of("syncing") });
    pass(600);
    expect(result.current.kind).toBe("synced");
    rerender({ summary: of("synced") });
    pass(5000);
    expect(result.current.kind).toBe("synced");
  });

  it("shows a slow one after a second and keeps it at least a second", () => {
    const { result, rerender } = setup();
    rerender({ summary: of("syncing") });
    pass(1000);
    expect(result.current.kind).toBe("syncing");
    pass(100);
    rerender({ summary: of("synced") });
    pass(800);
    expect(result.current.kind).toBe("syncing");
    pass(200);
    expect(result.current.kind).toBe("synced");
  });

  it("does not alternate between retrying and syncing", () => {
    const { result, rerender } = setup();
    rerender({ summary: of("retrying", { retryInS: 3 }) });
    pass(1000);
    rerender({ summary: of("syncing") });
    expect(result.current.kind).toBe("retrying");
  });

  it.each(["offline", "attention", "paused", "limit"])("shows %s at once", (kind) => {
    const { result, rerender } = setup();
    rerender({ summary: of(kind) });
    expect(result.current.kind).toBe(kind);
  });
});
