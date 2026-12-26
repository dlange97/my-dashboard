import { describe, it, expect, vi, afterEach } from "vitest";
import {
  cleanDisplayName,
  isSearchableQuery,
  normalizeGeocodeQuery,
  safeAttributionUrl,
  sanitizeGeocodeItem,
} from "../utils/geocoding";
import api, { parseApiError } from "../api/api";
import { hasValidCoords } from "../components/events/coords";
import { hasValidCoords as mapHasValidCoords } from "../components/events/map/mapConfig";

describe("geocoding helpers (G2)", () => {
  it("normalizes like the server: NFC, no controls or bidi, single spaces, 100 code points", () => {
    expect(normalizeGeocodeQuery("  Krako\u0301w\t\u202Eul.\u200B  Długa ")).toBe("Kraków ul. Długa");
    expect(Array.from(normalizeGeocodeQuery("😀".repeat(150)))).toHaveLength(100);
  });

  it("needs 3 characters with 2 letters or digits", () => {
    expect(isSearchableQuery("Wa")).toBe(false);
    expect(isSearchableQuery("a--")).toBe(false);
    expect(isSearchableQuery("ul.")).toBe(true);
    expect(isSearchableQuery("1--")).toBe(false);
  });

  it("cleans a display_name for saving (≤ 255, no line breaks or controls)", () => {
    expect(cleanDisplayName("a\nb\r\nc\u0000d")).toBe("a b cd");
    expect(cleanDisplayName("x".repeat(300))).toHaveLength(255);
    expect(cleanDisplayName(" \u202E ")).toBeNull();
  });

  it("validates items again on the client", () => {
    expect(sanitizeGeocodeItem({ lat: 52, lon: 21, displayName: "W", type: "city" })).toEqual({ lat: 52, lon: 21, displayName: "W", type: "city" });
    expect(sanitizeGeocodeItem({ lat: 52, lon: 21, displayName: "W", type: "<script>" })).toMatchObject({ type: null });
    expect(sanitizeGeocodeItem({ lat: null, lon: 21, displayName: "W" })).toBeNull();
    expect(sanitizeGeocodeItem({ lat: 91, lon: 21, displayName: "W" })).toBeNull();
    expect(sanitizeGeocodeItem({ lat: 52, lon: 21, displayName: "\u202E" })).toBeNull();
  });

  it("accepts only https openstreetmap.org attribution links", () => {
    const fallback = "https://www.openstreetmap.org/copyright";
    expect(safeAttributionUrl("https://www.openstreetmap.org/copyright")).toBe(fallback);
    expect(safeAttributionUrl("https://osmfoundation.openstreetmap.org/wiki/Licence")).toBe("https://osmfoundation.openstreetmap.org/wiki/Licence");
    for (const bad of ["javascript:alert(1)", "http://www.openstreetmap.org/copyright", "https://evil.example/openstreetmap.org", "https://openstreetmap.org.evil.example/", "https://u:p@www.openstreetmap.org/", "data:text/html,x", null]) {
      expect(safeAttributionUrl(bad)).toBe(fallback);
    }
  });

  it("treats null coordinates (a location typed by hand) as no coordinates", () => {
    for (const check of [hasValidCoords, mapHasValidCoords]) {
      expect(check({ display_name: "Dom", lat: null, lon: null })).toBe(false);
      expect(check({ lat: "", lon: "" })).toBe(false);
      expect(check({ lat: 0, lon: 0 })).toBe(true);
    }
  });

  it("reads Retry-After of a 503 too", () => {
    expect(parseApiError(503, { code: "geocoding_unavailable" }, "", "7").retryAfter).toBe(7);
    expect(parseApiError(503, { code: "geocoding_disabled" }).retryAfter).toBeNull();
    expect(parseApiError(500, {}, "", "7").retryAfter).toBeNull();
  });
});

describe("geocoding API client (G2)", () => {
  afterEach(() => vi.restoreAllMocks());

  const ok = (body) => ({ ok: true, status: 200, statusText: "OK", headers: new Headers(), json: async () => body });

  it("calls our proxy only, with an encoded q and the abort signal", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(ok({ items: [] }));
    const controller = new AbortController();
    await api.geocodeSearch({ q: "ul. Długa 5&limit=50", lang: "en" }, controller.signal);
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url).toMatch(/\/events\/geocode\/search\?q=ul\.\+D%C5%82uga\+5%26limit%3D50&lang=en$/);
    expect(options.signal).toBe(controller.signal);
    expect(options.method).toBe("GET");
  });

  it("rounds reverse coordinates to 5 decimals", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(ok({ item: null }));
    await api.geocodeReverse({ lat: 50.0612345678, lon: 19.9367891234 });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/events\/geocode\/reverse\?lat=50\.06123&lon=19\.93679&lang=pl$/);
  });

  it("maps 503 with Retry-After to an ApiError the UI can pause on", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 503,
      statusText: "Service Unavailable",
      headers: new Headers({ "Retry-After": "4" }),
      json: async () => ({ code: "geocoding_unavailable", title: "Unavailable" }),
    });
    await expect(api.geocodeSearch({ q: "Wars" })).rejects.toMatchObject({ status: 503, code: "geocoding_unavailable", retryAfter: 4 });
  });
});

describe("reverse geocoding pause (G2-fix, G23-05)", () => {
  it("is lifted when the query cache is cleared (logout, instance switch)", async () => {
    const { createQueryClient } = await import("../api/queryClient");
    const pause = await import("../utils/reverseGeocodePause");
    pause.disableReverseGeocode();
    expect(pause.isReverseGeocodePaused()).toBe(true);
    createQueryClient().clear();
    expect(pause.isReverseGeocodePaused()).toBe(false);
  });

  it("honours Retry-After with a 300 s cap", async () => {
    const pause = await import("../utils/reverseGeocodePause");
    pause.resetReverseGeocodePause();
    pause.pauseReverseGeocode(10_000, 0);
    expect(pause.isReverseGeocodePaused(299_000)).toBe(true);
    expect(pause.isReverseGeocodePaused(301_000)).toBe(false);
    pause.resetReverseGeocodePause();
  });
});
