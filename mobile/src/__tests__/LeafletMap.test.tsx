/**
 * G3 / GEO-42/43: the map WebView is locked down (props), talks only through
 * validated messages and opens the attribution with a fixed URL.
 */
import React from "react";
import { Linking } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import LeafletMap from "../components/map/LeafletMap";
import { MAP_HTML } from "../components/map/generated/mapHtml";
import { mockWebViews } from "./__mocks__/react-native-webview";

function lastWebView() {
  return mockWebViews[mockWebViews.length - 1];
}

const markers = [
  { kind: "event" as const, id: "1", lat: 52.2, lon: 21, title: "<img src=x onerror=alert(1)>", color: "#4f46e5" },
];

describe("LeafletMap", () => {
  it("renders a hardened WebView with the bundled page", async () => {
    await render(<LeafletMap center={{ lat: 52, lon: 21 }} zoom={6} testID="m" />);
    const p = lastWebView().props;
    expect(p.source).toEqual({ html: MAP_HTML }); // no baseUrl, no remote URI
    expect(p.originWhitelist).toEqual(["*"]);
    expect(p.javaScriptCanOpenWindowsAutomatically).toBe(false);
    expect(p.setSupportMultipleWindows).toBe(false);
    expect(p.allowFileAccess).toBe(false);
    expect(p.allowFileAccessFromFileURLs).toBe(false);
    expect(p.allowUniversalAccessFromFileURLs).toBe(false);
    expect(p.mixedContentMode).toBe("never");
    expect(p.geolocationEnabled).toBe(false);
    expect(p.domStorageEnabled).toBe(false);
    expect(p.webviewDebuggingEnabled).toBe(false);
    expect(p.injectedJavaScript).toBeUndefined();
    expect(p.injectedJavaScriptBeforeContentLoaded).toBeUndefined();
    // Tile cache stays on (tile usage policy), no incognito.
    expect(p.cacheEnabled).not.toBe(false);
    expect(p.incognito).toBeUndefined();
    expect(p.cacheMode).toBeUndefined();
    expect(String(p.applicationNameForUserAgent)).toMatch(/^MyDashboard-mobile\/[0-9A-Za-z.-]+$/);
  });

  it("blocks every navigation except the inline document", async () => {
    await render(<LeafletMap center={{ lat: 52, lon: 21 }} zoom={6} />);
    const guard = lastWebView().props.onShouldStartLoadWithRequest as (r: { url: string }) => boolean;
    expect(guard({ url: "https://evil.example" })).toBe(false);
    expect(guard({ url: "https://www.openstreetmap.org/copyright" })).toBe(false);
    expect(guard({ url: "about:blank" })).toBe(true);
  });

  it("sends view, options and layers as JSON data after the page is ready", async () => {
    await render(<LeafletMap center={{ lat: 52, lon: 21 }} zoom={7} markers={markers} picked={{ lat: 52.1, lon: 21.1 }} />);
    const web = lastWebView();
    expect(web.posted).toEqual([]);
    await act(async () => web.emit(JSON.stringify({ v: 1, type: "ready" })));
    const sent = web.posted.map((m) => JSON.parse(m));
    expect(sent.map((m) => m.type).sort()).toEqual(["layers", "options", "view"]);
    expect(sent.find((m) => m.type === "view")).toEqual({ v: 1, type: "view", lat: 52, lon: 21, zoom: 7 });
    expect(sent.find((m) => m.type === "options")).toEqual({ v: 1, type: "options", interactive: true, tapToPick: false });
    const layers = sent.find((m) => m.type === "layers");
    expect(layers.markers[0].title).toBe("<img src=x onerror=alert(1)>");
    expect(layers.picked).toEqual({ lat: 52.1, lon: 21.1 });
  });

  it("reports taps only when picking, and selections only for markers on the map", async () => {
    const onPress = jest.fn();
    const onSelect = jest.fn();
    const { rerender } = await render(<LeafletMap center={{ lat: 52, lon: 21 }} zoom={6} markers={markers} onSelect={onSelect} />);
    const web = lastWebView();
    await act(async () => {
      web.emit(JSON.stringify({ v: 1, type: "press", lat: 1, lon: 2 }));
      web.emit(JSON.stringify({ v: 1, type: "select", kind: "event", id: "999" }));
      web.emit(JSON.stringify({ v: 1, type: "select", kind: "point", id: "1" }));
      web.emit(JSON.stringify({ v: 1, type: "select", kind: "event", id: "1", extra: 1 }));
      web.emit(JSON.stringify({ v: 1, type: "openUrl", url: "https://evil.example" }));
      web.emit("<script>");
    });
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => web.emit(JSON.stringify({ v: 1, type: "select", kind: "event", id: "1" })));
    expect(onSelect).toHaveBeenCalledWith({ kind: "event", id: "1" });

    await rerender(<LeafletMap center={{ lat: 52, lon: 21 }} zoom={6} markers={markers} onPress={onPress} />);
    await act(async () => web.emit(JSON.stringify({ v: 1, type: "press", lat: 52.5, lon: 21.5 })));
    expect(onPress).toHaveBeenCalledWith({ lat: 52.5, lon: 21.5 });

    await rerender(<LeafletMap center={{ lat: 52, lon: 21 }} zoom={6} onPress={onPress} interactive={false} />);
    await act(async () => web.emit(JSON.stringify({ v: 1, type: "press", lat: 1, lon: 1 })));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("shows the OSM attribution and opens only the fixed copyright page", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const { getByText } = await render(<LeafletMap center={{ lat: 52, lon: 21 }} zoom={6} />);
    await fireEvent.press(getByText("© OpenStreetMap contributors"));
    expect(open).toHaveBeenCalledWith("https://www.openstreetmap.org/copyright");
    open.mockRestore();
  });
});
