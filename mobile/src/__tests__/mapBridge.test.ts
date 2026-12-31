/**
 * G3 / GEO-42: native side of the map WebView bridge. Messages from the page
 * are validated by schema (unknown or malformed ones are dropped), every
 * navigation is blocked, and nothing escapes to Linking.
 */
import { Linking } from "react-native";
import {
  MAP_ORIGIN_WHITELIST,
  OSM_COPYRIGHT_URL,
  layersMessage,
  mapId,
  parseMapMessage,
  shouldStartLoad,
  toMapMarker,
} from "../components/map/mapBridge";
import { routesToLines } from "../components/map/routeLines";

// The real react-native-webview logic that applies originWhitelist before
// onShouldStartLoadWithRequest (only the package root is mocked in Jest).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createOnShouldStartLoadWithRequest } = require("react-native-webview/src/WebViewShared");

const msg = (o: unknown) => JSON.stringify(o);

describe("parseMapMessage (WebView → RN)", () => {
  it("accepts exactly the known messages", () => {
    expect(parseMapMessage(msg({ v: 1, type: "ready" }))).toEqual({ type: "ready" });
    expect(parseMapMessage(msg({ v: 1, type: "press", lat: 52.1, lon: 21.2 }))).toEqual({ type: "press", lat: 52.1, lon: 21.2 });
    expect(parseMapMessage(msg({ v: 1, type: "select", kind: "point", id: "12" }))).toEqual({ type: "select", kind: "point", id: "12" });
  });

  it.each([
    ["unknown type", msg({ v: 1, type: "navigate", url: "https://evil.example" })],
    ["no version", msg({ type: "ready" })],
    ["other version", msg({ v: 2, type: "ready" })],
    ["extra key", msg({ v: 1, type: "press", lat: 1, lon: 2, token: "x" })],
    ["extra key on ready", msg({ v: 1, type: "ready", html: "<b>x</b>" })],
    ["lat out of range", msg({ v: 1, type: "press", lat: 91, lon: 2 })],
    ["lon out of range", msg({ v: 1, type: "press", lat: 1, lon: -181 })],
    ["lat as string", msg({ v: 1, type: "press", lat: "52", lon: 21 })],
    ["NaN as string", msg({ v: 1, type: "press", lat: "NaN", lon: 21 })],
    ["missing lon", msg({ v: 1, type: "press", lat: 1 })],
    ["unknown kind", msg({ v: 1, type: "select", kind: "user", id: "1" })],
    ["id with markup", msg({ v: 1, type: "select", kind: "event", id: "<img src=x>" })],
    ["numeric id", msg({ v: 1, type: "select", kind: "event", id: 5 })],
    ["array", msg([{ v: 1, type: "ready" }])],
    ["null", "null"],
    ["not JSON", "{type:ready"],
    ["empty", ""],
    ["too long", msg({ v: 1, type: "ready", pad: "x".repeat(600) })],
  ])("drops %s", (_name, raw) => {
    expect(parseMapMessage(raw)).toBeNull();
  });

  it("drops non-string payloads", () => {
    expect(parseMapMessage(undefined)).toBeNull();
    expect(parseMapMessage({ v: 1, type: "ready" })).toBeNull();
    expect(parseMapMessage(42)).toBeNull();
  });
});

describe("navigation guard", () => {
  it("allows only the inline document itself", () => {
    expect(shouldStartLoad({ url: "about:blank" })).toBe(true);
    for (const url of [
      "https://evil.example",
      "http://tile.openstreetmap.org/1/1/1.png",
      "https://www.openstreetmap.org/copyright",
      "javascript:alert(1)",
      "file:///data/data/com.mydashboard.mobile/",
      "data:text/html,<script>alert(1)</script>",
      "intent://scan/#Intent;scheme=zxing;end",
      "geo:52,21",
      "about:blank#x",
      "",
    ]) {
      expect(shouldStartLoad({ url })).toBe(false);
    }
    expect(shouldStartLoad({})).toBe(false);
  });

  it("blocks https://evil.example without opening it elsewhere (whitelist + guard as wired)", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const canOpen = jest.spyOn(Linking, "canOpenURL").mockResolvedValue(true);
    const loadRequest = jest.fn();
    const handler = createOnShouldStartLoadWithRequest(loadRequest, MAP_ORIGIN_WHITELIST, shouldStartLoad);

    handler({ nativeEvent: { url: "https://evil.example/x", lockIdentifier: 1 } });
    handler({ nativeEvent: { url: "intent://evil#Intent;end", lockIdentifier: 2 } });
    handler({ nativeEvent: { url: "about:blank", lockIdentifier: 3 } });
    await Promise.resolve();

    expect(loadRequest).toHaveBeenNthCalledWith(1, false, "https://evil.example/x", 1);
    expect(loadRequest).toHaveBeenNthCalledWith(2, false, "intent://evil#Intent;end", 2);
    expect(loadRequest).toHaveBeenNthCalledWith(3, true, "about:blank", 3);
    expect(canOpen).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
    canOpen.mockRestore();
  });

  it("documents why a narrow originWhitelist is not used: it hands blocked URLs to Linking", async () => {
    const canOpen = jest.spyOn(Linking, "canOpenURL").mockResolvedValue(true);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const handler = createOnShouldStartLoadWithRequest(jest.fn(), ["about:blank"], shouldStartLoad);
    handler({ nativeEvent: { url: "https://evil.example", lockIdentifier: 1 } });
    await new Promise((resolve) => setImmediate(resolve));
    expect(open).toHaveBeenCalledWith("https://evil.example");
    canOpen.mockRestore();
    open.mockRestore();
  });

  it("keeps the attribution link fixed", () => {
    expect(OSM_COPYRIGHT_URL).toBe("https://www.openstreetmap.org/copyright");
  });
});

describe("RN → WebView data", () => {
  it("passes titles as data only (the page renders them with textContent)", () => {
    const marker = toMapMarker({
      kind: "event",
      id: 7,
      lat: "52.1",
      lon: 21,
      title: "<img src=x onerror=alert(1)>‮gnp.exe",
      color: "#4f46e5",
    });
    expect(marker).toEqual({
      kind: "event",
      id: "7",
      lat: 52.1,
      lon: 21,
      title: "<img src=x onerror=alert(1)>gnp.exe",
      color: "#4f46e5",
    });
    const parsed = JSON.parse(layersMessage({ markers: [marker!], lines: [], picked: null, selected: null }));
    expect(parsed).toEqual({
      v: 1,
      type: "layers",
      markers: [marker],
      lines: [],
      picked: null,
      selected: null,
    });
  });

  it("leaves out markers with invalid ids or coordinates", () => {
    expect(toMapMarker({ kind: "point", id: "a b", lat: 1, lon: 1, color: "#000000" })).toBeNull();
    expect(toMapMarker({ kind: "point", id: "1", lat: 95, lon: 1, color: "#000000" })).toBeNull();
    expect(toMapMarker({ kind: "point", id: "1", lat: "x", lon: 1, color: "#000000" })).toBeNull();
    expect(toMapMarker({ kind: "point", id: "1", lat: 1, lon: 1, color: "red;stroke:url(x)" })?.color).toBe("#4f46e5");
    expect(mapId(1.5)).toBeNull();
  });

  it("drops route points out of range and sanitises the colour", () => {
    const lines = routesToLines([
      { id: "1", name: "r", eventId: null, color: "javascript:x", coordinates: [{ lat: 52, lng: 21 }, { lat: 999, lng: 1 }, { lat: 52.1, lng: 21.1 }] },
      { id: "2", name: "short", eventId: null, coordinates: [{ lat: 52, lng: 21 }] },
    ]);
    expect(lines).toEqual([{ id: "1", color: "#2563eb", coords: [[52, 21], [52.1, 21.1]] }]);
  });
});
