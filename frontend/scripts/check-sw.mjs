// Runs the BUILT service worker (dist/sw.js) in a Node sandbox with fake ServiceWorkerGlobalScope parts and
// asserts the threat-model rules (F7a, SR-C31, review I4):
//   - install precaches only build files (no API path);
//   - postMessage CACHE_URLS with API URLs (Workbox router's cache listener, not switchable in generateSW)
//     stores nothing from the API;
//   - fetch() and navigations to API paths are not answered by the worker (no respondWith: straight to the network);
//   - a navigation to an SPA route gets the precached shell;
//   - the worker never requests the refresh endpoint and never sends credentials beyond same-origin.
//   - N4: pwa.config.js has no runtimeCaching; generated API URLs and non-precached files are never answered.
// Usage: node scripts/check-sw.mjs [distDir]   (exit code 1 on any failure)
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import vm from "node:vm";
import { API_PATH_PREFIXES, pwaOptions } from "../pwa.config.js";

const dist = resolve(process.argv[2] ?? "dist");
const ORIGIN = "https://app.mydashboard.test";
const API = /^\/(auth|dashboard|events|notification|translation|api|\.well-known)(\/|$)/;
const API_URLS = ["/auth/me", "/auth/token/refresh", "/dashboard/todos", "/dashboard/checklists/sync", "/events/list", "/notification/inbox", "/translation/public/pl", "/api/x"];
const SPA_ROUTES = ["/", "/todos", "/events/calendar", "/settings/ai"];

let failures = 0;
const ok = (message) => console.log(`ok   - ${message}`);
const bad = (message) => {
  failures += 1;
  console.log(`FAIL - ${message}`);
};
const check = (condition, message) => (condition ? ok(message) : bad(message));

// ── fakes ──────────────────────────────────────────────────────────
// In a ServiceWorkerGlobalScope a relative URL resolves against the worker location; undici needs it absolute.
class SwRequest extends Request {
  constructor(input, init) {
    super(typeof input === "string" ? new URL(input, ORIGIN).href : input, init);
  }
}

const abs = (input) => new URL(typeof input === "string" ? input : input.url, ORIGIN).href;

class FakeCache {
  constructor() {
    this.entries = new Map();
  }
  async put(request, response) {
    this.entries.set(abs(request), response.clone());
  }
  async match(request, options = {}) {
    let url = abs(request);
    if (options.ignoreSearch) url = url.split("?")[0];
    for (const [key, value] of this.entries) {
      const candidate = options.ignoreSearch ? key.split("?")[0] : key;
      if (candidate === url) return value.clone();
    }
    return undefined;
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new SwRequest(url));
  }
  async delete(request) {
    return this.entries.delete(abs(request));
  }
}

const cacheStore = new Map();
const caches = {
  open: async (name) => {
    if (!cacheStore.has(name)) cacheStore.set(name, new FakeCache());
    return cacheStore.get(name);
  },
  keys: async () => [...cacheStore.keys()],
  has: async (name) => cacheStore.has(name),
  delete: async (name) => cacheStore.delete(name),
  match: async (request, options) => {
    for (const cache of cacheStore.values()) {
      const hit = await cache.match(request, options);
      if (hit) return hit;
    }
    return undefined;
  },
};

const network = [];
async function fakeFetch(input, init = {}) {
  const request = input instanceof Request ? input : new SwRequest(abs(input), init);
  network.push({ url: request.url, credentials: request.credentials });
  const type = request.url.endsWith(".js") ? "text/javascript" : "text/html";
  return new Response(`network:${request.url}`, { status: 200, headers: { "content-type": type } });
}

const listeners = new Map();
const scope = {
  location: new URL(`${ORIGIN}/sw.js`),
  registration: { scope: `${ORIGIN}/`, unregister: async () => true },
  clients: { claim: async () => {}, matchAll: async () => [] },
  skipWaiting: async () => {},
  addEventListener: (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  },
  removeEventListener: () => {},
  caches,
  fetch: fakeFetch,
  Request: SwRequest,
  Response,
  Headers,
  URL,
  URLSearchParams,
  Promise,
  console: { ...console, log: () => {}, debug: () => {}, groupCollapsed: () => {}, groupEnd: () => {} },
  setTimeout,
  clearTimeout,
  crypto: globalThis.crypto,
  TextEncoder,
  TextDecoder,
  Blob,
  importScripts: () => bad("sw.js calls importScripts"),
  ExtendableEvent: class ExtendableEvent {},
  FetchEvent: class FetchEvent {},
  indexedDB: undefined,
};
scope.self = scope;
scope.globalThis = scope;

async function dispatch(type, event) {
  const lifetimes = [];
  let response = null;
  const Kind = type === "fetch" ? scope.FetchEvent : scope.ExtendableEvent;
  const full = Object.assign(new Kind(), {
    type,
    ...event,
    waitUntil: (promise) => lifetimes.push(promise),
    respondWith: (promise) => {
      response = promise;
    },
  });
  for (const fn of listeners.get(type) ?? []) fn(full);
  await Promise.all(lifetimes);
  return response ? await response : null;
}

function navigation(path) {
  const request = new SwRequest(`${ORIGIN}${path}`, { headers: { accept: "text/html" } });
  Object.defineProperty(request, "mode", { value: "navigate" }); // undici refuses mode "navigate" in the constructor
  return request;
}

// ── run ────────────────────────────────────────────────────────────
const code = readFileSync(join(dist, "sw.js"), "utf8");
check(!/importScripts\s*\(/.test(code), "sw.js has no importScripts");
vm.runInNewContext(code, scope, { filename: "sw.js" });
check((listeners.get("fetch") ?? []).length > 0, "sw.js registers a fetch handler (precache + navigation route)");

await dispatch("install", {});
await dispatch("activate", {});
const precached = [];
for (const cache of cacheStore.values()) for (const url of cache.entries.keys()) precached.push(new URL(url).pathname);
check(precached.length > 0, `install precached ${precached.length} build files`);
check(precached.every((path) => !API.test(path)), "precache has no API path");
check(precached.includes("/index.html"), "precache has the app shell (index.html)");
// Code split: a lazy file outside the precache would be missing offline.
const lazyFiles = readdirSync(join(dist, "assets")).filter((name) => /\.(js|css)$/.test(name));
check(lazyFiles.length > 0 && lazyFiles.every((name) => precached.includes(`/assets/${name}`)), `precache has all ${lazyFiles.length} JS/CSS files of the build`);
// The start (entry and everything it imports statically) has neither a message catalog nor the note editor.
const startFiles = new Set();
const followStatic = (name) => {
  if (startFiles.has(name)) return;
  startFiles.add(name);
  const source = readFileSync(join(dist, "assets", name), "utf8");
  for (const [, dep] of source.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) followStatic(dep);
};
const html = readFileSync(join(dist, "index.html"), "utf8");
for (const [, name] of html.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)) followStatic(name);
check(startFiles.size > 0 && ![...startFiles].some((name) => /^(fallback\.|NoteEditor)/.test(name)), `start = ${[...startFiles].join(", ")}: no catalog, no note editor`);

const before = network.length;
const cacheSizeBefore = precached.length;
await dispatch("message", { data: { type: "CACHE_URLS", payload: { urlsToCache: API_URLS } }, ports: [] });
const cachedAfter = [];
for (const cache of cacheStore.values()) for (const url of cache.entries.keys()) cachedAfter.push(new URL(url).pathname);
check(cachedAfter.length === cacheSizeBefore, "CACHE_URLS with API URLs adds nothing to Cache Storage");
check(cachedAfter.every((path) => !API.test(path)), "Cache Storage has no API path after CACHE_URLS");
check(network.slice(before).every((r) => !API.test(new URL(r.url).pathname)), "CACHE_URLS sends no request to the API");

for (const path of API_URLS) {
  const viaFetch = await dispatch("fetch", { request: new SwRequest(`${ORIGIN}${path}`, { credentials: "include" }) });
  check(viaFetch === null, `fetch ${path}: not answered by the worker (network)`);
  const viaNavigation = await dispatch("fetch", { request: navigation(path) });
  const expectShell = path.startsWith("/events/"); // /events/* is also an SPA route prefix (documented)
  if (expectShell) check(viaNavigation !== null, `navigation ${path}: SPA shell (SPA route prefix, by design)`);
  else check(viaNavigation === null, `navigation ${path}: not answered by the worker (no SPA shell for API paths)`);
}
for (const path of SPA_ROUTES) {
  const sent = network.length;
  const answer = await dispatch("fetch", { request: navigation(path) });
  const body = answer ? await answer.text() : null;
  // The fake network answered the install with "network:<url>": the shell must be the precached index.html.
  check(body === `network:${ORIGIN}/index.html` && network.length === sent, `navigation ${path}: precached shell, no network request`);
}


// N4: the configuration itself has no runtime caching rule (a rule added later would cache whatever it matches).
const workbox = pwaOptions().workbox ?? {};
check(
  workbox.runtimeCaching === undefined || (Array.isArray(workbox.runtimeCaching) && workbox.runtimeCaching.length === 0),
  "pwa.config.js: workbox.runtimeCaching is empty",
);
check(!("additionalManifestEntries" in workbox) || (workbox.additionalManifestEntries ?? []).every((e) => !API.test(typeof e === "string" ? e : e.url)), "pwa.config.js: no API path in additionalManifestEntries");
check(API_PATH_PREFIXES.every((prefix) => API.test(prefix)), "every API prefix of pwa.config.js is covered by this check");

// N4: generated API URLs (every prefix x typical suffixes, query strings) and same-origin files that are not
// precached: the worker answers none of them (no runtime route anywhere).
const SUFFIXES = ["", "/", "/x", "/me", "/token/refresh", "/checklists/changes?cursor=abc", "/a/b/c.json", "/public/pl?v=1"];
const generated = API_PATH_PREFIXES.flatMap((prefix) => SUFFIXES.map((suffix) => `${prefix}${suffix}`));
let unanswered = 0;
for (const path of generated) if ((await dispatch("fetch", { request: new SwRequest(`${ORIGIN}${path}`) })) === null) unanswered += 1;
check(unanswered === generated.length, `fetch of ${generated.length} generated API URLs: none answered by the worker`);
const random = Array.from({ length: 20 }, (_, i) => `/assets/not-precached-${i}-${Math.random().toString(36).slice(2)}.${["js", "css", "png", "json"][i % 4]}`);
let randomUnanswered = 0;
for (const path of random) if ((await dispatch("fetch", { request: new SwRequest(`${ORIGIN}${path}`) })) === null) randomUnanswered += 1;
check(randomUnanswered === random.length, `fetch of ${random.length} same-origin files outside the precache: none answered (no runtime caching)`);
const crossOrigin = await dispatch("fetch", { request: new SwRequest("https://tiles.example.test/1/2/3.png") });
check(crossOrigin === null, "cross-origin fetch: not answered by the worker");
const allCached = [];
for (const cache of cacheStore.values()) for (const url of cache.entries.keys()) allCached.push(new URL(url).pathname);
check(allCached.every((path) => !API.test(path)), "after all requests Cache Storage still has no API path");
check(!network.some((r) => new URL(r.url).pathname === "/auth/token/refresh"), "the worker never requested the refresh endpoint");
check(network.every((r) => r.credentials !== "include"), "the worker never sent credentials: include");

if (failures) {
  console.log(`RESULT: ${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("RESULT: all checks passed");
