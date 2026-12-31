/**
 * Category hint hook: debounce 400 ms, minimum 2 characters, cancelling the
 * previous request, per-name cache, no calls when disabled, 403/429 handling.
 */
import { act, renderHook } from "@testing-library/react-native";
import { ApiError } from "../api/errors";
import { SUGGEST_DEBOUNCE_MS, normalizeSuggestName, useCategorySuggestion } from "../hooks/useCategorySuggestion";
import { clearSession, setInstanceId } from "../api/session";
import { MAX_RATE_LIMIT_PAUSE_S, getSuggestPausedUntil, resetSuggestPause } from "../utils/suggestPause";

jest.mock("../api/api", () => ({
  __esModule: true,
  default: { suggestCategory: jest.fn() },
}));

import api from "../api/api";

const suggest = api.suggestCategory as jest.Mock;
const ok = (category: string | null, source = "dictionary") => ({ category, source, confidence: "high" });

async function tick(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

describe("useCategorySuggestion", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    suggest.mockReset();
    resetSuggestPause();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("waits 400 ms after the last keystroke and then asks once", async () => {
    suggest.mockResolvedValue(ok("dairy"));
    const { result, rerender } = await renderHook(({ name }: { name: string }) => useCategorySuggestion(name, true), {
      initialProps: { name: "ml" },
    });
    await tick(300);
    await rerender({ name: "mle" });
    await tick(300);
    await rerender({ name: "mleko" });
    await tick(SUGGEST_DEBOUNCE_MS - 1);
    expect(suggest).not.toHaveBeenCalled();
    await tick(1);
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(suggest).toHaveBeenCalledWith("mleko", expect.any(AbortSignal));
    expect(result.current.suggestion).toBe("dairy");
  });

  it("does not call below 2 characters (trimmed)", async () => {
    await renderHook(() => useCategorySuggestion("  m ", true));
    await tick(2000);
    expect(suggest).not.toHaveBeenCalled();
  });

  it("makes no request without permission (disabled)", async () => {
    await renderHook(() => useCategorySuggestion("mleko", false));
    await tick(2000);
    expect(suggest).not.toHaveBeenCalled();
  });

  it("aborts the superseded request and ignores its answer", async () => {
    const signals: AbortSignal[] = [];
    let resolveFirst: (v: unknown) => void = () => {};
    suggest.mockImplementationOnce((_n: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    });
    suggest.mockImplementationOnce((_n: string, signal: AbortSignal) => {
      signals.push(signal);
      return Promise.resolve(ok("meat"));
    });
    const { result, rerender } = await renderHook(({ name }: { name: string }) => useCategorySuggestion(name, true), {
      initialProps: { name: "mleko" },
    });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(signals[0].aborted).toBe(false);
    await rerender({ name: "kurczak" });
    expect(signals[0].aborted).toBe(true);
    await tick(SUGGEST_DEBOUNCE_MS);
    await act(async () => {
      resolveFirst(ok("dairy"));
    });
    expect(result.current.suggestion).toBe("meat");
  });

  it("caches the answer per normalised name", async () => {
    suggest.mockResolvedValue(ok("dairy"));
    const { result, rerender } = await renderHook(({ name }: { name: string }) => useCategorySuggestion(name, true), {
      initialProps: { name: "Mleko" },
    });
    await tick(SUGGEST_DEBOUNCE_MS);
    await rerender({ name: "kefir" });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(suggest).toHaveBeenCalledTimes(2);
    await rerender({ name: "  MLEKO  " });
    await tick(0);
    expect(result.current.suggestion).toBe("dairy");
    expect(suggest).toHaveBeenCalledTimes(2);
    expect(normalizeSuggestName("  MLEKO  3 ")).toBe("mleko 3");
  });

  it("treats source none and unknown keys as no suggestion", async () => {
    suggest.mockResolvedValueOnce(ok(null, "none"));
    const { result, rerender } = await renderHook(({ name }: { name: string }) => useCategorySuggestion(name, true), {
      initialProps: { name: "xyz" },
    });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(result.current.suggestion).toBeNull();
    suggest.mockResolvedValueOnce(ok("<img src=x onerror=alert(1)>"));
    await rerender({ name: "abc" });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(result.current.suggestion).toBeNull();
    expect(result.current.problem).toBeNull();
  });

  it("pauses requests after 429 for Retry-After and reports it", async () => {
    suggest.mockRejectedValueOnce(new ApiError({ status: 429, message: "slow down", retryAfter: 20 }));
    const { result, rerender } = await renderHook(({ name }: { name: string }) => useCategorySuggestion(name, true), {
      initialProps: { name: "mleko" },
    });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(result.current.problem).toBe("rate_limited");
    suggest.mockResolvedValue(ok("meat"));
    await rerender({ name: "kurczak" });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(result.current.problem).toBe("rate_limited");
    await tick(20000);
    await rerender({ name: "szynka" });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(suggest).toHaveBeenCalledTimes(2);
    expect(result.current.suggestion).toBe("meat");
  });

  it("stops asking after 403 and does not throw", async () => {
    suggest.mockRejectedValueOnce(new ApiError({ status: 403, message: "no" }));
    const { result, rerender } = await renderHook(({ name }: { name: string }) => useCategorySuggestion(name, true), {
      initialProps: { name: "mleko" },
    });
    await tick(SUGGEST_DEBOUNCE_MS);
    expect(result.current.problem).toBe("unavailable");
    await rerender({ name: "kurczak" });
    await tick(2000);
    expect(suggest).toHaveBeenCalledTimes(1);
  });

  it("does not log the typed name", async () => {
    const spies = (["log", "info", "error", "debug"] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    suggest.mockRejectedValue(new ApiError({ status: 500, message: "boom" }));
    await renderHook(() => useCategorySuggestion("SENTINEL-name", true));
    await tick(SUGGEST_DEBOUNCE_MS);
    for (const spy of spies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain("SENTINEL");
      spy.mockRestore();
    }
  });

  describe("429 pause outlives the hook (F-4)", () => {
    const limited = (retryAfter?: number) => new ApiError({ status: 429, message: "slow down", retryAfter });

    it("stays in force after unmount and remount (form closed and reopened)", async () => {
      suggest.mockRejectedValueOnce(limited(20));
      const first = await renderHook(() => useCategorySuggestion("mleko", true));
      await tick(SUGGEST_DEBOUNCE_MS);
      expect(first.result.current.problem).toBe("rate_limited");
      await first.unmount();

      suggest.mockResolvedValue(ok("meat"));
      const second = await renderHook(() => useCategorySuggestion("kurczak", true));
      await tick(SUGGEST_DEBOUNCE_MS);
      expect(suggest).toHaveBeenCalledTimes(1);
      expect(second.result.current.problem).toBe("rate_limited");
      await second.unmount();

      await tick(20_000);
      const third = await renderHook(() => useCategorySuggestion("szynka", true));
      await tick(SUGGEST_DEBOUNCE_MS);
      expect(suggest).toHaveBeenCalledTimes(2);
      expect(third.result.current.suggestion).toBe("meat");
    });

    it("caps a huge Retry-After at 120 s", async () => {
      suggest.mockRejectedValueOnce(limited(86_400));
      const before = Date.now();
      await renderHook(() => useCategorySuggestion("mleko", true));
      await tick(SUGGEST_DEBOUNCE_MS);
      expect(getSuggestPausedUntil()).toBeLessThanOrEqual(Date.now() + MAX_RATE_LIMIT_PAUSE_S * 1000);
      expect(getSuggestPausedUntil()).toBeGreaterThan(before + 100_000);
    });

    it("uses 30 s without a usable Retry-After", async () => {
      suggest.mockRejectedValueOnce(limited(undefined));
      await renderHook(() => useCategorySuggestion("mleko", true));
      await tick(SUGGEST_DEBOUNCE_MS);
      const left = getSuggestPausedUntil() - Date.now();
      expect(left).toBeGreaterThan(29_000);
      expect(left).toBeLessThanOrEqual(30_000);
    });

    it("is cleared on logout and when the instance changes", async () => {
      suggest.mockRejectedValue(limited(60));
      await renderHook(() => useCategorySuggestion("mleko", true));
      await tick(SUGGEST_DEBOUNCE_MS);
      expect(getSuggestPausedUntil()).toBeGreaterThan(Date.now());
      await act(async () => {
        await clearSession();
      });
      expect(getSuggestPausedUntil()).toBe(0);

      suggest.mockRejectedValue(limited(60));
      await renderHook(() => useCategorySuggestion("ser", true));
      await tick(SUGGEST_DEBOUNCE_MS);
      expect(getSuggestPausedUntil()).toBeGreaterThan(Date.now());
      await act(async () => {
        await setInstanceId("other-instance");
      });
      expect(getSuggestPausedUntil()).toBe(0);
    });
  });
});
