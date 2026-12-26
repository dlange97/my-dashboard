/**
 * G3 / GEO-42: page script of the map WebView (runs inside the WebView; here
 * with a fake Leaflet and DOM). Messages from the native side are validated
 * and rendered as data: titles via textContent, never innerHTML.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const page = require("../components/map/webview/mapPage.js");

type Handler = (...args: unknown[]) => void;

function fakeEnv() {
  const posted: Array<Record<string, unknown>> = [];
  const listeners: Record<string, Handler> = {};
  const winListeners: Record<string, Handler> = {};
  const tooltips: unknown[] = [];
  const circles: Array<{ ll: unknown; opts: Record<string, unknown>; handlers: Record<string, Handler> }> = [];
  const polylines: Array<{ coords: unknown; opts: Record<string, unknown> }> = [];
  const mapHandlers: Record<string, Handler> = {};
  let tile: { url: string; opts: Record<string, unknown> } | null = null;
  let mapOptions: Record<string, unknown> = {};

  const handler = () => ({ enable: jest.fn(), disable: jest.fn() });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const map: any = {
    on: (ev: string, fn: Handler) => {
      mapHandlers[ev] = fn;
      return map;
    },
    setView: jest.fn(() => map),
    dragging: handler(),
    touchZoom: handler(),
    doubleClickZoom: handler(),
    scrollWheelZoom: handler(),
    boxZoom: handler(),
    keyboard: handler(),
  };
  const group = () => {
    const g = { layers: [] as unknown[], addTo: () => g, clearLayers: () => (g.layers = []) };
    return g;
  };
  const L = {
    map: jest.fn((_el: unknown, opts: Record<string, unknown>) => {
      mapOptions = opts;
      return map;
    }),
    tileLayer: jest.fn((url: string, opts: Record<string, unknown>) => {
      tile = { url, opts };
      return { addTo: () => undefined };
    }),
    layerGroup: jest.fn(group),
    polyline: jest.fn((coords: unknown, opts: Record<string, unknown>) => {
      const p = { coords, opts, addTo: (g: { layers: unknown[] }) => g.layers.push(p) };
      polylines.push(p);
      return p;
    }),
    circleMarker: jest.fn((ll: unknown, opts: Record<string, unknown>) => {
      const c = {
        ll,
        opts,
        handlers: {} as Record<string, Handler>,
        on(ev: string, fn: Handler) {
          c.handlers[ev] = fn;
          return c;
        },
        bindTooltip(content: unknown) {
          tooltips.push(content);
          return c;
        },
        addTo: (g: { layers: unknown[] }) => g.layers.push(c),
      };
      circles.push(c);
      return c;
    }),
  };
  const createElement = (tag: string) => {
    const el: Record<string, unknown> = { tagName: tag.toUpperCase(), textContent: "" };
    Object.defineProperty(el, "innerHTML", {
      get: () => "",
      set: () => {
        throw new Error("innerHTML must not be used");
      },
    });
    return el;
  };
  const doc = {
    getElementById: () => ({}),
    querySelector: () => null,
    createElement,
    addEventListener: (type: string, fn: Handler) => {
      listeners[type] = fn;
    },
  };
  const win = {
    ReactNativeWebView: { postMessage: (s: string) => posted.push(JSON.parse(s)) },
    addEventListener: (type: string, fn: Handler) => {
      winListeners[type] = fn;
    },
    open: () => ({}),
  };
  page.start(L, doc, win);
  const send = (data: unknown) => listeners.message({ data: typeof data === "string" ? data : JSON.stringify(data) });
  return { posted, listeners, winListeners, tooltips, circles, polylines, mapHandlers, map, win, get tile() { return tile; }, get mapOptions() { return mapOptions; }, send };
}

const marker = (over: Record<string, unknown> = {}) => ({
  kind: "event",
  id: "1",
  lat: 52.2,
  lon: 21,
  title: "Meetup",
  color: "#4f46e5",
  ...over,
});
const layers = (over: Record<string, unknown> = {}) => ({
  v: 1,
  type: "layers",
  markers: [],
  lines: [],
  picked: null,
  selected: null,
  ...over,
});

describe("map page: parseHostMessage (RN → WebView)", () => {
  it.each([
    ["unknown type", { v: 1, type: "html", html: "<img src=x onerror=alert(1)>" }],
    ["script type", { v: 1, type: "eval", code: "alert(1)" }],
    ["wrong version", { v: 3, type: "view", lat: 1, lon: 1, zoom: 5 }],
    ["extra key", { v: 1, type: "view", lat: 1, lon: 1, zoom: 5, url: "https://x" }],
    ["bad zoom", { v: 1, type: "view", lat: 1, lon: 1, zoom: 40 }],
    ["string coordinate", { v: 1, type: "view", lat: "1", lon: 1, zoom: 5 }],
    ["options not boolean", { v: 1, type: "options", interactive: "yes", tapToPick: false }],
    ["markers not an array", layers({ markers: "x" })],
    ["too many markers", layers({ markers: Array.from({ length: 2001 }, (_, i) => marker({ id: String(i) })) })],
    ["invalid picked point", layers({ picked: { lat: 100, lon: 0 } })],
    ["invalid selection", layers({ selected: { kind: "event", id: "<b>" } })],
  ])("rejects %s", (_name, message) => {
    expect(page.parseHostMessage(JSON.stringify(message))).toBeNull();
  });

  it("rejects non-JSON and oversized input", () => {
    expect(page.parseHostMessage("<script>alert(1)</script>")).toBeNull();
    expect(page.parseHostMessage(undefined)).toBeNull();
    expect(page.parseHostMessage("x".repeat(2_000_001))).toBeNull();
  });

  it("drops invalid markers and lines, cleans titles and colours", () => {
    const parsed = page.parseHostMessage(
      JSON.stringify(
        layers({
          markers: [
            marker({ title: "A‮b\u0007", color: "red" }),
            marker({ id: "x y" }),
            marker({ lat: 91 }),
            marker({ extra: 1 }),
          ],
          lines: [
            { id: "r", color: "#16a34a", coords: [[52, 21], [52.1, 21.1]] },
            { id: "short", color: "#16a34a", coords: [[52, 21]] },
            { id: "bad", color: "#16a34a", coords: [[52, 21], [52, "x"]] },
          ],
        }),
      ),
    );
    expect(parsed.markers).toEqual([{ kind: "event", id: "1", lat: 52.2, lon: 21, title: "Ab", color: "#4f46e5" }]);
    expect(parsed.lines).toEqual([{ id: "r", color: "#16a34a", coords: [[52, 21], [52.1, 21.1]] }]);
  });
});

describe("map page runtime", () => {
  it("announces itself and uses OSM tiles without subdomains, no Leaflet attribution HTML", () => {
    const env = fakeEnv();
    expect(env.posted).toEqual([{ type: "ready", v: 1 }]);
    expect(env.tile?.url).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(env.tile?.opts.referrerPolicy).toBe("no-referrer");
    expect(env.mapOptions.attributionControl).toBe(false);
  });

  it("renders a hostile title only as textContent", () => {
    const env = fakeEnv();
    const title = '<img src=x onerror="window.ReactNativeWebView.postMessage(1)">';
    env.send(layers({ markers: [marker({ title })], selected: { kind: "event", id: "1" } }));
    expect(env.tooltips).toHaveLength(1);
    const el = env.tooltips[0] as { tagName: string; textContent: string };
    expect(typeof el).toBe("object");
    expect(el.tagName).toBe("SPAN");
    expect(el.textContent).toBe(title);
  });

  it("ignores unknown or malformed messages", () => {
    const env = fakeEnv();
    env.send({ v: 1, type: "html", html: "<b>x</b>" });
    env.send("not json");
    env.send({ v: 1, type: "view", lat: 1, lon: 1, zoom: 5, extra: true });
    expect(env.map.setView).toHaveBeenCalledTimes(1); // only the initial view
    expect(env.circles).toHaveLength(0);
  });

  it("reports taps only in pick mode, rounded to 6 decimals and wrapped", () => {
    const env = fakeEnv();
    const tap = (lat: number, lng: number) =>
      env.mapHandlers.click({ latlng: { wrap: () => ({ lat, lng: ((lng + 540) % 360) - 180 }) } });
    tap(52.1234567, 21.7654321);
    expect(env.posted).toHaveLength(1);
    env.send({ v: 1, type: "options", interactive: true, tapToPick: true });
    tap(52.1234567, 381.7654321);
    expect(env.posted[1]).toEqual({ type: "press", lat: 52.123457, lon: 21.765432, v: 1 });
    env.send({ v: 1, type: "options", interactive: false, tapToPick: true });
    tap(1, 1);
    expect(env.posted).toHaveLength(2);
  });

  it("reports marker taps as select with the marker id", () => {
    const env = fakeEnv();
    env.send(layers({ markers: [marker({ kind: "point", id: "42" })] }));
    env.circles[0].handlers.click();
    expect(env.posted[1]).toEqual({ type: "select", kind: "point", id: "42", v: 1 });
  });

  it("listens on window and document, stops link navigation and window.open", () => {
    const env = fakeEnv();
    expect(env.winListeners.message).toBeDefined();
    const preventDefault = jest.fn();
    const doc = {};
    env.listeners.click({ target: { tagName: "SPAN", parentNode: { tagName: "A", parentNode: doc } }, preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(env.win.open()).toBeNull();
  });
});
