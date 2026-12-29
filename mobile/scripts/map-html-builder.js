/**
 * Builds the self-contained HTML of the map WebView (G3): Leaflet from
 * node_modules (pinned devDependency) and the page script/style from
 * src/components/map/webview, all inline, no CDN. The CSP allows exactly these inline
 * blocks (sha256), OSM tiles and data:/blob: images, and nothing else.
 *
 * Used by scripts/gen-map-html.mjs (writes src/components/map/generated/mapHtml.ts) and
 * by the Jest test that fails when the committed file is out of date.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CommonJS, shared with Jest */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const TILE_ORIGIN = "https://tile.openstreetmap.org";

function read(relative) {
  return fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n");
}

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("base64");
}

function assertInlineSafe(text, closing, name) {
  if (text.toLowerCase().includes(closing)) {
    throw new Error(`${name} contains ${closing}; it cannot be inlined`);
  }
}

function buildMapHtml() {
  const leafletPkg = JSON.parse(read("node_modules/leaflet/package.json"));
  const leafletJs = read("node_modules/leaflet/dist/leaflet.js");
  // Leaflet CSS without its url(images/...) icons: the page uses vector
  // markers only, and img-src would block those relative URLs anyway.
  const leafletCss = read("node_modules/leaflet/dist/leaflet.css").replace(/url\(images\/[^)]*\)/g, "none");
  const pageJs = read("src/components/map/webview/mapPage.js");
  const pageCss = read("src/components/map/webview/mapPage.css");

  const script = `${leafletJs}\n${pageJs}`;
  const style = `${leafletCss}\n${pageCss}`;
  assertInlineSafe(script, "</script", "script");
  assertInlineSafe(style, "</style", "style");

  const scriptHash = sha256(script);
  const styleHash = sha256(style);
  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}'`,
    `style-src 'sha256-${styleHash}'`,
    `img-src ${TILE_ORIGIN} data: blob:`,
    "connect-src 'none'",
    "font-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  const html =
    "<!DOCTYPE html>\n" +
    '<html lang="en"><head>\n' +
    '<meta charset="utf-8">\n' +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">\n` +
    '<meta name="referrer" content="no-referrer">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">\n' +
    `<style>${style}</style>\n` +
    '</head><body><div id="map"></div>\n' +
    `<script>${script}</script>\n` +
    "</body></html>\n";

  return { html, csp, scriptHash, styleHash, leafletVersion: leafletPkg.version, script, style };
}

module.exports = { buildMapHtml, TILE_ORIGIN };
