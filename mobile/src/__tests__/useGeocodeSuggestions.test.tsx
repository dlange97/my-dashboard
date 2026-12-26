/**
 * G3 / GEO-P10…P13: address suggestions through the proxy. Debounce 300 ms,
 * 3 characters, one request in flight (AbortController), cache, 30/min per
 * field, Retry-After after 429/503, manual entry on geocoding_disabled.
 */
import { act, renderHook } from "@testing-library/react-native";
import { ApiError } from "../api/errors";
import { useGeocodeSuggestions } from "../hooks/useGeocodeSuggestions";
import { GEOCODE_DEBOUNCE_MS } from "../utils/geocoding";

jest.mock("../api/api", () => ({
  __esModule: true,
  default: { geocodeSearch: jest.fn() },
}));

import api from "../api/api";

const search = api.geocodeSearch as jest.Mock;
const answer = (name: string) => ({
  items: [{ lat: 52.2, lon: 21, displayName: name, type: "city" }],
  attribution: "Dane © OpenStreetMap contributors, ODbL",
  attributionUrl: "https://www.openstreetmap.org/copyright",
  datasetVersion: "release-261220",
});

async function tick(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

function setup(initial = "", enabled = true) {
  return renderHook(({ text, on }: { text: string; on: boolean }) => useGeocodeSuggestions(text, { enabled: on, lang: "pl" }), {
    initialProps: { text: initial, on: enabled },
  });
}

describe("useGeocodeSuggestions", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    search.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("waits 300 ms after the last keystroke and asks once", async () => {
    search.mockResolvedValue(answer("Warszawa"));
    const { result, rerender } = setup();
    for (const text of ["W", "Wa", "War", "Wars"]) {
      rerender({ text, on: true });
      await tick(100);
    }
    expect(search).not.toHaveBeenCalled();
    await tick(GEOCODE_DEBOUNCE_MS - 100);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith({ q: "Wars", lang: "pl" }, expect.any(AbortSignal));
    expect(result.current.status).toBe("ready");
    expect(result.current.places[0].displayName).toBe("Warszawa");
    expect(result.current.attribution.url).toBe("https://www.openstreetmap.org/copyright");
  });

  it("sends nothing below 3 characters or when disabled (no events.manage)", async () => {
    const { rerender } = setup("Wa");
    await tick(2000);
    rerender({ text: "Warszawa", on: false });
    await tick(2000);
    expect(search).not.toHaveBeenCalled();
  });

  it("trims the text to 100 characters before sending", async () => {
    search.mockResolvedValue(answer("x"));
    setup(`  ${"a".repeat(150)}  `);
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search.mock.calls[0][0].q).toHaveLength(100);
  });

  it("aborts the superseded request and ignores its late answer", async () => {
    const signals: AbortSignal[] = [];
    let resolveFirst: (v: unknown) => void = () => {};
    search.mockImplementationOnce((_p: unknown, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    });
    search.mockImplementationOnce((_p: unknown, signal: AbortSignal) => {
      signals.push(signal);
      return Promise.resolve(answer("Kraków"));
    });
    const { result, rerender } = setup("Warszawa");
    await tick(GEOCODE_DEBOUNCE_MS);
    rerender({ text: "Kraków", on: true });
    expect(signals[0].aborted).toBe(true);
    await tick(GEOCODE_DEBOUNCE_MS);
    await act(async () => {
      resolveFirst(answer("Warszawa"));
    });
    expect(result.current.places.map((p) => p.displayName)).toEqual(["Kraków"]);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("does not ask again for a text it already has (cache)", async () => {
    search.mockImplementation(async (p: { q: string }) => answer(p.q));
    const { result, rerender } = setup("Gdańsk");
    await tick(GEOCODE_DEBOUNCE_MS);
    rerender({ text: "Gdynia", on: true });
    await tick(GEOCODE_DEBOUNCE_MS);
    rerender({ text: "Gdańsk", on: true });
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(2);
    expect(result.current.places[0].displayName).toBe("Gdańsk");
  });

  it("sends at most 30 requests per minute from one field", async () => {
    search.mockImplementation(async (p: { q: string }) => answer(p.q));
    const { result, rerender } = setup();
    for (let i = 0; i < 31; i++) {
      rerender({ text: `Ulica ${i}`, on: true });
      await tick(GEOCODE_DEBOUNCE_MS);
    }
    expect(search).toHaveBeenCalledTimes(30);
    expect(result.current.status).toBe("rate_limited");
    expect(result.current.retryInSeconds).toBeGreaterThan(0);
    await tick(60_000);
    rerender({ text: "Ulica nowa", on: true });
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(31);
  });

  it("on 429 waits for Retry-After without retrying by itself", async () => {
    search.mockRejectedValueOnce(new ApiError({ status: 429, code: "rate_limited", message: "x", retryAfter: 20 }));
    search.mockResolvedValue(answer("Łódź"));
    const { result, rerender } = setup("Łódź");
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(result.current.status).toBe("rate_limited");
    expect(result.current.retryInSeconds).toBe(20);
    await tick(5000);
    expect(search).toHaveBeenCalledTimes(1); // no automatic retry
    rerender({ text: "Łódź Kaliska", on: true });
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(1); // still paused
    expect(result.current.status).toBe("rate_limited");
    await tick(15_000);
    rerender({ text: "Łódź Fabryczna", on: true });
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("ready");
  });

  it("on 503 geocoding_unavailable falls back to manual entry and honours Retry-After", async () => {
    search.mockRejectedValueOnce(new ApiError({ status: 503, code: "geocoding_unavailable", message: "x", retryAfter: 10 }));
    const { result, rerender } = setup("Poznań");
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(result.current.status).toBe("unavailable");
    expect(result.current.places).toEqual([]);
    rerender({ text: "Poznań Główny", on: true });
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("on 503 geocoding_disabled turns suggestions off for good", async () => {
    search.mockRejectedValue(new ApiError({ status: 503, code: "geocoding_disabled", message: "x" }));
    const { result, rerender } = setup("Toruń");
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(result.current.status).toBe("disabled");
    rerender({ text: "Toruń Rynek", on: true });
    await tick(120_000);
    expect(search).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("disabled");
  });

  it("on 403 stops asking; on 400 does not resend the same text", async () => {
    search.mockRejectedValueOnce(new ApiError({ status: 400, code: "query_too_short", message: "x" }));
    const first = setup("a1b");
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(first.result.current.status).toBe("invalid");
    first.rerender({ text: "a1b ", on: true }); // same normalised text
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(1);

    search.mockReset();
    search.mockRejectedValueOnce(new ApiError({ status: 403, message: "x" }));
    const second = setup("Sopot");
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(second.result.current.status).toBe("forbidden");
    second.rerender({ text: "Sopot molo", on: true });
    await tick(GEOCODE_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(1);
  });
});
