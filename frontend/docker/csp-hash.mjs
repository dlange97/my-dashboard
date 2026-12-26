// Prints the nginx snippet with the production Content-Security-Policy of the SPA (W5).
// Inline <script> blocks of the built index.html (the pre-paint theme/language script) are allowed
// by their sha256 hash, so script-src needs neither 'unsafe-inline' nor 'unsafe-eval'.
//   node docker/csp-hash.mjs dist/index.html > csp.conf
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const html = readFileSync(process.argv[2] ?? "dist/index.html", "utf8");
const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(([, body]) => `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);

const policy = [
  "default-src 'self'",
  `script-src 'self' ${hashes.join(" ")}`.trim(),
  // React inline style attributes and the map library need inline styles (not scripts).
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://*.tile.opentopomap.org https://server.arcgisonline.com",
  // G2 (GEO-12, GEO-P14): geocoding goes through our API (/events/geocode/*); no external geocoder host.
  "connect-src 'self'",
  "font-src 'self'",
  // PWA (F7a, SR-C51): the service worker and the manifest come from this origin only (explicit, so a
  // future change of script-src / default-src cannot widen them).
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

process.stdout.write(`# Generated at build time by docker/csp-hash.mjs (${hashes.length} inline script hash(es)).\n`);
process.stdout.write(`add_header Content-Security-Policy "${policy}" always;\n`);
