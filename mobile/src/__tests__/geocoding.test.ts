/**
 * G3: client rules of the geocoding proxy (normalisation, 100-character limit,
 * result validation, attribution, reverse lookup with fallback and pause).
 */
import fs from "fs";
import path from "path";
import { parseApiError } from "../api/errors";
import {
  GEOCODE_MAX_QUERY,
  MAX_DISPLAY_NAME,
  cleanDisplayName,
  cutCodePoints,
  geocodePauseSeconds,
  isReverseGeocodingPaused,
  isSearchableQuery,
  normalizeGeocodeQuery,
  parseGeocodeAttribution,
  parseGeocodeItems,
  resetGeocodingPause,
} from "../utils/geocoding";
import { reverseGeocodeName } from "../utils/reverseGeocode";
import { ApiError } from "../api/errors";

jest.mock("../api/api", () => ({
  __esModule: true,
  default: { geocodeReverse: jest.fn() },
}));

import api from "../api/api";

const reverse = api.geocodeReverse as jest.Mock;

describe("normalizeGeocodeQuery / isSearchableQuery", () => {
  it("normalises (NFC, no control or bidi characters, collapsed spaces)", () => {
    expect(normalizeGeocodeQuery("  ul.\u0000 Kósciuszki \n\t 7‮ ")).toBe("ul. Kósciuszki 7");
  });

  it("cuts the text to the server limit of 100 characters", () => {
    const q = normalizeGeocodeQuery("Warszawa ".repeat(30));
    expect(q.length).toBeLessThanOrEqual(GEOCODE_MAX_QUERY);
    expect(GEOCODE_MAX_QUERY).toBe(100);
    expect(isSearchableQuery(q)).toBe(true);
  });

  it("cuts by code points, never inside a surrogate pair (G23-08)", () => {
    const emoji = "\u{1F30D}"; // two UTF-16 units
    const q = normalizeGeocodeQuery("Ab" + emoji.repeat(120));
    expect(Array.from(q)).toHaveLength(GEOCODE_MAX_QUERY);
    expect(q.endsWith(emoji)).toBe(true);
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(q)).toBe(false);
    expect(isSearchableQuery(q)).toBe(true);
    expect(cutCodePoints("ab\ud800cd", 10)).toBe("abcd");
  });

  it("needs 3 characters with at least 2 letters or digits", () => {
    expect(isSearchableQuery("Wa")).toBe(false);
    expect(isSearchableQuery("a..")).toBe(false);
    expect(isSearchableQuery("Łó.")).toBe(true);
    expect(isSearchableQuery("1 .")).toBe(false);
    expect(isSearchableQuery("123")).toBe(true);
  });
});

describe("cleanDisplayName (G23-03)", () => {
  it("removes control, bidi and private-use characters, line breaks become spaces", () => {
    expect(cleanDisplayName("  Rynek\u0000 Główny\n12\u202e\ue000 ")).toBe("Rynek Główny 12");
    expect(cleanDisplayName("Kraków\u2028Polska")).toBe("Kraków Polska");
  });

  it("keeps at most 255 code points and returns null when empty", () => {
    const name = cleanDisplayName("\u{1F30D}".repeat(300));
    expect(Array.from(name ?? "")).toHaveLength(MAX_DISPLAY_NAME);
    expect(MAX_DISPLAY_NAME).toBe(255);
    expect(cleanDisplayName(" \u200b\n ")).toBeNull();
    expect(cleanDisplayName(42)).toBeNull();
  });
});

describe("geocodePauseSeconds (G23-04)", () => {
  it("honours Retry-After up to 300 s, like web", () => {
    expect(geocodePauseSeconds(20)).toBe(20);
    expect(geocodePauseSeconds(3600)).toBe(300);
    expect(geocodePauseSeconds("garbage")).toBe(30);
  });
});

describe("parseGeocodeItems / parseGeocodeAttribution", () => {
  it("keeps valid places only, at most 5, names as plain cleaned text", () => {
    const items = parseGeocodeItems({
      items: [
        { lat: 52.2, lon: 21, displayName: "<img src=x onerror=alert(1)>", type: "city" },
        { lat: "NaN", lon: 21, displayName: "x", type: null },
        { lat: 91, lon: 21, displayName: "x", type: null },
        { lat: 52, lon: 21, displayName: ["array"], type: null },
        { lat: 52, lon: 21, displayName: "Bad‮type", type: "City<script>" },
        ...Array.from({ length: 6 }, (_, i) => ({ lat: 50, lon: 20, displayName: `P${i}`, type: null })),
      ],
    });
    expect(items).toHaveLength(5);
    expect(items[0]).toEqual({ lat: 52.2, lon: 21, displayName: "<img src=x onerror=alert(1)>", type: "city" });
    expect(items[1]).toEqual({ lat: 52, lon: 21, displayName: "Badtype", type: null });
    expect(parseGeocodeItems(null)).toEqual([]);
    expect(parseGeocodeItems({ items: "x" })).toEqual([]);
  });

  it("opens only the known OSM attribution page", () => {
    expect(parseGeocodeAttribution({ attribution: "Dane © OpenStreetMap contributors, ODbL", attributionUrl: "https://www.openstreetmap.org/copyright" }))
      .toEqual({ text: "Dane © OpenStreetMap contributors, ODbL", url: "https://www.openstreetmap.org/copyright" });
    expect(parseGeocodeAttribution({ attribution: "x", attributionUrl: "javascript:alert(1)" }).url).toBe(
      "https://www.openstreetmap.org/copyright",
    );
    expect(parseGeocodeAttribution({}).text).toMatch(/OpenStreetMap/);
  });
});

describe("parseApiError keeps Retry-After for 503", () => {
  it("reads it from the header", () => {
    expect(parseApiError(503, { code: "geocoding_unavailable" }, "", "7").retryAfter).toBe(7);
    expect(parseApiError(503, { code: "geocoding_disabled" }).retryAfter).toBeNull();
  });
});

describe("reverseGeocodeName", () => {
  beforeEach(() => {
    reverse.mockReset();
    resetGeocodingPause();
    jest.useRealTimers();
  });

  it("returns the cleaned name of the place", async () => {
    reverse.mockResolvedValue({ item: { lat: 52.2, lon: 21, displayName: "Plac Defilad 1\u0007", type: "house" } });
    await expect(reverseGeocodeName(52.2, 21, { lang: "pl" })).resolves.toBe("Plac Defilad 1");
    expect(reverse).toHaveBeenCalledWith({ lat: 52.2, lon: 21, lang: "pl" }, expect.any(AbortSignal));
  });

  it("falls back (null) when nothing is near or the budget runs out", async () => {
    reverse.mockResolvedValueOnce({ item: null });
    await expect(reverseGeocodeName(52.2, 21)).resolves.toBeNull();
    reverse.mockImplementationOnce(
      (_p: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new ApiError({ status: 0, message: "aborted" })))),
    );
    await expect(reverseGeocodeName(52.2, 21, { budgetMs: 20 })).resolves.toBeNull();
  });

  it("pauses further lookups after 429/503 and when geocoding is disabled", async () => {
    reverse.mockRejectedValueOnce(new ApiError({ status: 503, code: "geocoding_unavailable", message: "x", retryAfter: 30 }));
    await expect(reverseGeocodeName(52.2, 21)).resolves.toBeNull();
    expect(isReverseGeocodingPaused()).toBe(true);
    await expect(reverseGeocodeName(52.2, 21)).resolves.toBeNull();
    expect(reverse).toHaveBeenCalledTimes(1);

    resetGeocodingPause();
    reverse.mockRejectedValueOnce(new ApiError({ status: 503, code: "geocoding_disabled", message: "x" }));
    await reverseGeocodeName(52.2, 21);
    // Paused for the maximum (300 s, G23-04), not longer.
    expect(isReverseGeocodingPaused(Date.now() + 4 * 60_000)).toBe(true);
    expect(isReverseGeocodingPaused(Date.now() + 6 * 60_000)).toBe(false);

    resetGeocodingPause();
    reverse.mockRejectedValueOnce(new ApiError({ status: 429, code: "rate_limited", message: "x", retryAfter: 5 }));
    await reverseGeocodeName(52.2, 21);
    expect(isReverseGeocodingPaused()).toBe(true);
    expect(isReverseGeocodingPaused(Date.now() + 6000)).toBe(false);
  });

  it("does not call the API for invalid points", async () => {
    await expect(reverseGeocodeName(91, 0)).resolves.toBeNull();
    expect(reverse).not.toHaveBeenCalled();
  });
});

describe("no direct geocoder calls in the app (K22/K23, GEO-12)", () => {
  const root = path.resolve(__dirname, "../..");
  // Built from parts so this file does not match itself.
  const forbidden = new RegExp(["nomi", "natim"].join(""), "i");
  const google = /maps\.googleapis|google\.com\/maps|maps\.google\.|react-native-maps|googleMapsApiKey|PROVIDER_GOOGLE/i;

  function files(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "node_modules" ? [] : files(full);
      return /\.(ts|tsx|js|mjs|json)$/.test(entry.name) ? [full] : [];
    });
  }

  const sources = [
    ...files(path.join(root, "src")),
    ...files(path.join(root, "scripts")),
    path.join(root, "app.json"),
    path.join(root, "package.json"),
    path.join(root, "App.tsx"),
  ].filter((f) => fs.existsSync(f) && f !== __filename);

  it("has no reference to the public geocoder", () => {
    const hits = sources.filter((f) => forbidden.test(fs.readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });

  it("has no Google Maps SDK, key or link", () => {
    const hits = sources.filter((f) => google.test(fs.readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
