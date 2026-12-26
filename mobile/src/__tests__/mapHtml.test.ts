/**
 * G3 / GEO-42: the map page is bundled (Leaflet inline, no CDN) and locked by
 * a hash-based CSP that allows only OSM tiles and data:/blob: images.
 */
import crypto from "crypto";
import { LEAFLET_VERSION, MAP_CSP, MAP_HTML } from "../components/map/generated/mapHtml";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildMapHtml } = require("../../scripts/map-html-builder.js");

const sha256 = (text: string) => crypto.createHash("sha256").update(text, "utf8").digest("base64");

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
      const [name, ...values] = d.split(/\s+/);
      return [name, values];
    }),
  );
}

describe("map WebView HTML", () => {
  it("is up to date with src/components/map/webview and the pinned Leaflet (npm run gen:map)", () => {
    const built = buildMapHtml();
    expect(MAP_HTML).toBe(built.html);
    expect(MAP_CSP).toBe(built.csp);
    expect(LEAFLET_VERSION).toBe("1.9.4");
  });

  it("carries the CSP in a meta tag", () => {
    expect(MAP_HTML).toContain(`<meta http-equiv="Content-Security-Policy" content="${MAP_CSP}">`);
    expect(MAP_HTML.indexOf("Content-Security-Policy")).toBeLessThan(MAP_HTML.indexOf("<script"));
  });

  it("allows only OSM tiles, data: and blob: images and the exact inline blocks", () => {
    const d = directives(MAP_CSP);
    expect(d["default-src"]).toEqual(["'none'"]);
    expect(d["img-src"]).toEqual(["https://tile.openstreetmap.org", "data:", "blob:"]);
    expect(d["connect-src"]).toEqual(["'none'"]);
    expect(d["frame-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'none'"]);
    expect(d["form-action"]).toEqual(["'none'"]);
    expect(MAP_CSP).not.toMatch(/unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic|\*/);

    const scripts = [...MAP_HTML.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0][1]).toBe(""); // no src, no attributes
    expect(d["script-src"]).toEqual([`'sha256-${sha256(scripts[0][2])}'`]);

    const styles = [...MAP_HTML.matchAll(/<style>([\s\S]*?)<\/style>/g)];
    expect(styles).toHaveLength(1);
    expect(d["style-src"]).toEqual([`'sha256-${sha256(styles[0][1])}'`]);
  });

  it("loads nothing from the network except tiles", () => {
    expect(MAP_HTML).not.toMatch(/<script[^>]+src=/i);
    expect(MAP_HTML).not.toMatch(/<link\b/i);
    expect(MAP_HTML).not.toMatch(/<iframe\b/i);
    expect(MAP_HTML).not.toMatch(/unpkg|cdnjs|jsdelivr|googleapis/i);
    expect(MAP_HTML).not.toContain("{s}.tile.openstreetmap.org");
    expect(MAP_HTML).toContain("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(MAP_HTML).toContain('<meta name="referrer" content="no-referrer">');
  });
});
