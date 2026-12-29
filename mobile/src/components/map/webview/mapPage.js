/*
 * Page script of the map WebView (G3). It is NOT bundled by Metro: the
 * generator (scripts/map-html-builder.js) inlines it after Leaflet into the
 * HTML of src/components/map/generated/mapHtml.ts, and the CSP of that page allows only
 * this exact script (sha256).
 *
 * Trust boundary: everything that arrives from the native side is DATA. It is
 * validated here (schema, ranges, sizes) and rendered only through Leaflet
 * vector layers and `textContent`; no HTML, no URLs, no eval. The page makes
 * no requests other than OSM tiles (connect-src 'none') and holds no tokens.
 *
 * In Jest the validators are exported through `module.exports` (the WebView
 * has no `module`, so the guard at the bottom is a no-op there).
 */
(function (root) {
  "use strict";

  const PROTOCOL_VERSION = 1;
  const MAX_RAW_LENGTH = 2000000;
  const MAX_MARKERS = 2000;
  const MAX_LINES = 500;
  const MAX_POINTS_PER_LINE = 10000;
  const MAX_POINTS_TOTAL = 100000;
  const MAX_TITLE_LENGTH = 200;
  const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
  const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
  const KINDS = { event: true, point: true };
  const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  // Control characters, bidi overrides and isolates (titles are display text).
  // eslint-disable-next-line no-control-regex
  const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function hasOnlyKeys(obj, allowed) {
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      if (allowed.indexOf(keys[i]) === -1) return false;
    }
    return true;
  }

  function isLat(value) {
    return typeof value === "number" && isFinite(value) && value >= -90 && value <= 90;
  }

  function isLon(value) {
    return typeof value === "number" && isFinite(value) && value >= -180 && value <= 180;
  }

  function cleanText(value) {
    if (typeof value !== "string") return "";
    return value.replace(UNSAFE_TEXT, "").trim().slice(0, MAX_TITLE_LENGTH);
  }

  function cleanColor(value, fallback) {
    return typeof value === "string" && COLOR_PATTERN.test(value) ? value : fallback;
  }

  function parseCoord(value) {
    if (!isPlainObject(value) || !hasOnlyKeys(value, ["lat", "lon"])) return null;
    if (!isLat(value.lat) || !isLon(value.lon)) return null;
    return { lat: value.lat, lon: value.lon };
  }

  function parseSelected(value) {
    if (value === null || value === undefined) return null;
    if (!isPlainObject(value) || !hasOnlyKeys(value, ["kind", "id"])) return undefined;
    if (!KINDS[value.kind] || typeof value.id !== "string" || !ID_PATTERN.test(value.id)) return undefined;
    return { kind: value.kind, id: value.id };
  }

  function parseMarker(value) {
    if (!isPlainObject(value) || !hasOnlyKeys(value, ["kind", "id", "lat", "lon", "title", "color"])) return null;
    if (!KINDS[value.kind]) return null;
    if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) return null;
    if (!isLat(value.lat) || !isLon(value.lon)) return null;
    return {
      kind: value.kind,
      id: value.id,
      lat: value.lat,
      lon: value.lon,
      title: cleanText(value.title),
      color: cleanColor(value.color, "#4f46e5"),
    };
  }

  function parseLine(value, budget) {
    if (!isPlainObject(value) || !hasOnlyKeys(value, ["id", "color", "coords"])) return null;
    if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) return null;
    if (!Array.isArray(value.coords) || value.coords.length < 2 || value.coords.length > MAX_POINTS_PER_LINE) return null;
    if (value.coords.length > budget.left) return null;
    const coords = [];
    for (let i = 0; i < value.coords.length; i++) {
      const pair = value.coords[i];
      if (!Array.isArray(pair) || pair.length !== 2 || !isLat(pair[0]) || !isLon(pair[1])) return null;
      coords.push([pair[0], pair[1]]);
    }
    budget.left -= coords.length;
    return { id: value.id, color: cleanColor(value.color, "#2563eb"), coords: coords };
  }

  /**
   * Validates one message from the native side. Returns the normalised
   * message or null (unknown type, wrong version, extra keys, out of range).
   */
  function parseHostMessage(raw) {
    if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_RAW_LENGTH) return null;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!isPlainObject(msg) || msg.v !== PROTOCOL_VERSION) return null;

    if (msg.type === "view") {
      if (!hasOnlyKeys(msg, ["v", "type", "lat", "lon", "zoom"])) return null;
      if (!isLat(msg.lat) || !isLon(msg.lon)) return null;
      if (typeof msg.zoom !== "number" || !isFinite(msg.zoom) || msg.zoom < 1 || msg.zoom > 19) return null;
      return { type: "view", lat: msg.lat, lon: msg.lon, zoom: Math.round(msg.zoom) };
    }

    if (msg.type === "options") {
      if (!hasOnlyKeys(msg, ["v", "type", "interactive", "tapToPick"])) return null;
      if (typeof msg.interactive !== "boolean" || typeof msg.tapToPick !== "boolean") return null;
      return { type: "options", interactive: msg.interactive, tapToPick: msg.tapToPick };
    }

    if (msg.type === "layers") {
      if (!hasOnlyKeys(msg, ["v", "type", "markers", "lines", "picked", "selected"])) return null;
      if (!Array.isArray(msg.markers) || msg.markers.length > MAX_MARKERS) return null;
      if (!Array.isArray(msg.lines) || msg.lines.length > MAX_LINES) return null;
      const markers = [];
      for (let i = 0; i < msg.markers.length; i++) {
        const marker = parseMarker(msg.markers[i]);
        if (marker) markers.push(marker);
      }
      const lines = [];
      const budget = { left: MAX_POINTS_TOTAL };
      for (let j = 0; j < msg.lines.length; j++) {
        const line = parseLine(msg.lines[j], budget);
        if (line) lines.push(line);
      }
      const picked = msg.picked === null || msg.picked === undefined ? null : parseCoord(msg.picked);
      if (msg.picked && !picked) return null;
      const selected = parseSelected(msg.selected);
      if (selected === undefined) return null;
      return { type: "layers", markers: markers, lines: lines, picked: picked, selected: selected };
    }

    return null;
  }

  function roundCoord(value) {
    return Math.round(value * 1e6) / 1e6;
  }

  // ── Runtime (only inside the WebView, where Leaflet is loaded) ──────────

  function start(L, doc, win) {
    const bridge = win.ReactNativeWebView;
    function send(message) {
      message.v = PROTOCOL_VERSION;
      if (bridge && typeof bridge.postMessage === "function") {
        bridge.postMessage(JSON.stringify(message));
      }
    }

    const state = { interactive: true, tapToPick: false };
    const map = L.map(doc.getElementById("map"), {
      attributionControl: false, // rendered natively (fixed OSM link, Linking)
      zoomControl: true,
      worldCopyJump: false,
      maxBounds: [[-90, -180], [90, 180]],
      maxBoundsViscosity: 1,
    }).setView([52.2297, 21.0122], 6);

    L.tileLayer(TILE_URL, {
      maxZoom: 19,
      minZoom: 1,
      noWrap: true,
      referrerPolicy: "no-referrer",
      // No prefetch beyond the view (tile usage policy).
      keepBuffer: 1,
      updateWhenIdle: true,
    }).addTo(map);

    const markerLayer = L.layerGroup().addTo(map);
    const lineLayer = L.layerGroup().addTo(map);
    const pickedLayer = L.layerGroup().addTo(map);

    function applyOptions() {
      const handlers = ["dragging", "touchZoom", "doubleClickZoom", "scrollWheelZoom", "boxZoom", "keyboard"];
      for (let i = 0; i < handlers.length; i++) {
        const handler = map[handlers[i]];
        if (!handler) continue;
        if (state.interactive) handler.enable();
        else handler.disable();
      }
      const zoomEl = doc.querySelector(".leaflet-control-zoom");
      if (zoomEl) zoomEl.style.display = state.interactive ? "" : "none";
    }

    function tooltipElement(text) {
      const el = doc.createElement("span");
      el.textContent = text; // never innerHTML
      return el;
    }

    function renderLayers(msg) {
      markerLayer.clearLayers();
      lineLayer.clearLayers();
      pickedLayer.clearLayers();

      for (let j = 0; j < msg.lines.length; j++) {
        const line = msg.lines[j];
        L.polyline(line.coords, { color: line.color, weight: 3, interactive: false }).addTo(lineLayer);
      }

      for (let i = 0; i < msg.markers.length; i++) {
        (function (m) {
          const isSelected = !!msg.selected && msg.selected.kind === m.kind && msg.selected.id === m.id;
          const circle = L.circleMarker([m.lat, m.lon], {
            radius: isSelected ? 12 : 9,
            color: "#ffffff",
            weight: 2,
            fillColor: m.color,
            fillOpacity: 0.95,
            bubblingMouseEvents: false,
          });
          circle.on("click", function () {
            send({ type: "select", kind: m.kind, id: m.id });
          });
          if (isSelected && m.title) {
            circle.bindTooltip(tooltipElement(m.title), { direction: "top", permanent: true, offset: [0, -10] });
          }
          circle.addTo(markerLayer);
        })(msg.markers[i]);
      }

      if (msg.picked) {
        L.circleMarker([msg.picked.lat, msg.picked.lon], {
          radius: 10,
          color: "#ffffff",
          weight: 3,
          fillColor: "#dc2626",
          fillOpacity: 1,
          interactive: false,
        }).addTo(pickedLayer);
      }
    }

    map.on("click", function (e) {
      if (!state.interactive || !state.tapToPick) return;
      const p = e.latlng.wrap();
      const lat = roundCoord(p.lat);
      const lon = roundCoord(p.lng);
      if (!isLat(lat) || !isLon(lon)) return;
      send({ type: "press", lat: lat, lon: lon });
    });

    function onMessage(event) {
      const msg = parseHostMessage(event && event.data);
      if (!msg) return; // unknown or malformed: ignored
      if (msg.type === "view") map.setView([msg.lat, msg.lon], msg.zoom, { animate: false });
      else if (msg.type === "options") {
        state.interactive = msg.interactive;
        state.tapToPick = msg.tapToPick;
        applyOptions();
      } else if (msg.type === "layers") renderLayers(msg);
    }
    // Android delivers postMessage on document, iOS on window.
    doc.addEventListener("message", onMessage);
    win.addEventListener("message", onMessage);

    // Defence in depth: no link in this page may navigate.
    doc.addEventListener(
      "click",
      function (e) {
        let t = e.target;
        while (t && t !== doc) {
          if (t.tagName === "A") {
            e.preventDefault();
            return;
          }
          t = t.parentNode;
        }
      },
      true,
    );
    win.open = function () {
      return null;
    };

    send({ type: "ready" });
  }

  const exported = { parseHostMessage: parseHostMessage, roundCoord: roundCoord, start: start, PROTOCOL_VERSION: PROTOCOL_VERSION };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  } else if (root && root.L && root.document) {
    start(root.L, root.document, root);
  }
})(typeof window !== "undefined" ? window : this);
