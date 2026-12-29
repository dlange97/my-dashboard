import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// G2 (GEO-12, GEO-P14) and G2-fix (G23-01): no client talks to a public geocoder; everything goes through
// /events/geocode/*. Scans the web sources (comments too), the production CSP generator and, where the
// checkout has them (CI: full repository; the dev container mounts frontend/ only), mobile/src and desktop/.
const frontend = join(__dirname, "..", "..");
const repo = join(frontend, "..");
const SKIP_DIRS = new Set(["node_modules", "target", "gen", "dist", "dist-desktop", "coverage", ".expo"]);
// This file names the word in its own fixtures.
const SELF = __filename;
const TEXT_FILE = /\.(jsx?|tsx?|mjs|cjs|json|css|html|rs|toml)$/;
// G2-fix2 (F01): only the word INSIDE the argument of a negative assertion is allowed, e.g.
// `.not.toMatch(/nominatim/i)`, `.not.toContain("nominatim")`, Rust `!policy….contains("nominatim")`.
// Those assertion calls are cut out of the line and whatever is left must not mention the word; a line
// with a URL or a fetch( is never allowed, whatever else it contains.
const NEGATIVE_ASSERTIONS = [
  /\.not\.to(?:Match|Contain)\(\s*\/[^/\n]*nominatim[^/\n]*\/[a-z]*\s*\)/gi,
  /\.not\.to(?:Match|Contain)\(\s*(["'])[^"'\n]*nominatim[^"'\n]*\1\s*\)/gi,
  /!\s*[\w.()]*\.contains\(\s*"nominatim"\s*\)/gi,
];
const NEVER_ALLOWED = /https?:\/\/|fetch\s*\(/i;

/** True when the line mentions nominatim outside an allowed negative assertion. */
function isViolation(line) {
  if (!/nominatim/i.test(line)) return false;
  if (NEVER_ALLOWED.test(line)) return true;
  const rest = NEGATIVE_ASSERTIONS.reduce((text, pattern) => text.replace(pattern, ""), line);
  return /nominatim/i.test(rest);
}

function files(path) {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path)
    .filter((name) => !SKIP_DIRS.has(name))
    .flatMap((name) => files(join(path, name)));
}

/** "file:line" of every mention of nominatim that is not a negative assertion. */
function mentions(root, base = repo) {
  return files(root)
    .filter((path) => TEXT_FILE.test(path) && path !== SELF)
    .flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => isViolation(line))
        .map(({ index }) => `${relative(base, path).replace(/\\/g, "/")}:${index + 1}`),
    );
}

const mobileSrc = join(repo, "mobile", "src");
const desktopTauri = join(repo, "desktop", "src-tauri");

describe("no direct geocoder calls (G2)", () => {
  it("frontend/src does not mention nominatim", () => {
    expect(mentions(join(frontend, "src"), frontend)).toEqual([]);
  });

  it("the production CSP allows connections to this origin only", () => {
    const source = readFileSync(join(frontend, "docker", "csp-hash.mjs"), "utf8");
    expect(source).not.toMatch(/nominatim|photon/i);
    expect(source).toMatch(/"connect-src 'self'",/);
  });

  it("index.html does not mention nominatim", () => {
    expect(readFileSync(join(frontend, "index.html"), "utf8")).not.toMatch(/nominatim/i);
  });

  it.skipIf(!existsSync(mobileSrc))("mobile/src does not mention nominatim", () => {
    expect(mentions(mobileSrc)).toEqual([]);
  });

  it.skipIf(!existsSync(desktopTauri))("desktop/src-tauri (code, config, CSP) does not mention nominatim", () => {
    expect(mentions(desktopTauri)).toEqual([]);
  });

  it("the negative-assertion exception does not hide a real use", () => {
    // allowed: the word only inside the argument of a negative assertion
    expect(isViolation("expect(source).not.toMatch(/nominatim/i);")).toBe(false);
    expect(isViolation('expect(html).not.toContain("nominatim");')).toBe(false);
    expect(isViolation('assert!(!policy.to_ascii_lowercase().contains("nominatim"), "{key}: {policy}");')).toBe(false);
    // violations
    expect(isViolation('fetch("https://nominatim.openstreetmap.org/search")')).toBe(true);
    expect(isViolation('"connect-src": "\'self\' https://nominatim.openstreetmap.org"')).toBe(true);
    expect(isViolation('const host = "nominatim.example"; expect(a).not.toMatch(/x/);')).toBe(true);
    // F01: the three bypasses from the review
    expect(isViolation('if (!cache.contains(key)) fetch("https://nominatim.openstreetmap.org/search?q=" + q);')).toBe(true);
    expect(isViolation('const ok = !list.contains(x); const u = "https://nominatim.openstreetmap.org";')).toBe(true);
    expect(isViolation('expect(a).not.toMatch(/x/); fetch("https://nominatim.openstreetmap.org")')).toBe(true);
    // a URL is never allowed, not even inside an assertion
    expect(isViolation('expect(u).not.toContain("https://nominatim.openstreetmap.org");')).toBe(true);
  });
});
