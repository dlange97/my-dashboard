// PWA configuration (F7a, K12/K19). Kept apart from vite.config.js so tests can assert it (SR-C31).
//
// Rules (threat model SR-C31/C32):
// - precache = the app shell only: hashed build assets, index.html, manifest, icons;
// - NO runtimeCaching at all: API responses (/auth, /dashboard, /events, /notification, /translation, /api,
//   /.well-known/mercure) never enter Cache Storage, and the SW never touches cookies, Authorization or the refresh endpoint;
// - no automatic skipWaiting / clientsClaim: the app asks the user ("Refresh" toast) and then messages
//   SKIP_WAITING itself (C32, UX 2.8);
// - the Workbox runtime is inlined: no importScripts at all, not even same-origin.

/** Paths owned by the API gateway. Navigations to them are not answered with the SPA shell by the SW. */
// L2 (SR-L42): the live hub (/.well-known/mercure) is an API path too: never answered or cached by the SW.
export const API_PATH_PREFIXES = ["/auth", "/dashboard", "/events", "/notification", "/translation", "/api", "/.well-known"];

// /events/* is ALSO an SPA route prefix (/events, /events/calendar, /events/map): those navigations keep
// the shell fallback. Every other API prefix is excluded from the navigation fallback.
export const NAVIGATE_FALLBACK_DENYLIST = [/^\/(auth|dashboard|notification|translation|api|\.well-known)(\/|$)/];

export const MANIFEST = {
  id: "/",
  name: "MyDashboard",
  short_name: "MyDashboard",
  description: "MyDashboard",
  start_url: "/",
  scope: "/",
  display: "standalone",
  orientation: "any",
  // tokens.css: --color-bg (light) and --color-primary.
  background_color: "#f8fafc",
  theme_color: "#4f46e5",
  icons: [
    { src: "/pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/pwa-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};

/**
 * Emergency worker (APP_PWA_KILL_SWITCH=1, docs/pwa.md). Replaces vite-plugin-pwa's selfDestroying, whose
 * activate handler neither uses waitUntil nor awaits the cache deletion (review I5). Order: every cache is
 * deleted, then the registration, then the open windows reload into the kill-switch build (whose page removes
 * any remaining registration itself). No fetch handler: every request goes to the network.
 */
export const KILL_SWITCH_SW = `// MyDashboard kill switch: this service worker removes itself.
self.addEventListener("install", () => {
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await self.caches.keys();
      await Promise.all(names.map((name) => self.caches.delete(name)));
      await self.registration.unregister();
      const windows = await self.clients.matchAll({ type: "window" });
      windows.forEach((client) => {
        if (typeof client.navigate === "function") client.navigate(client.url);
      });
    })(),
  );
});
`;

/** Vite plugin of the kill-switch build: emits KILL_SWITCH_SW as /sw.js (Workbox is disabled then). */
export function killSwitchPlugin() {
  return {
    name: "mydashboard-pwa-kill-switch",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "sw.js", source: KILL_SWITCH_SW });
    },
  };
}

export function pwaOptions({ disabled = false, killSwitch = false } = {}) {
  return {
    // Kill switch: no Workbox worker and no manifest; killSwitchPlugin() emits the self-destroying sw.js.
    disable: disabled || killSwitch,
    strategies: "generateSW",
    registerType: "prompt",
    // Registration is ours (src/pwa/serviceWorker.js): literal /sw.js, scope /, updateViaCache "none".
    injectRegister: false,
    filename: "sw.js",
    manifestFilename: "manifest.webmanifest",
    // The glob below already precaches icons; the plugin would list them (and the manifest) twice.
    includeManifestIcons: false,
    manifest: MANIFEST,
    devOptions: { enabled: false },
    workbox: {
      mode: "production",
      globPatterns: ["**/*.{js,css,html,png,svg,ico,woff,woff2}"],
      // Hashed file names already bust the cache.
      dontCacheBustURLsMatching: /^assets\//,
      maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      navigateFallback: "/index.html",
      navigateFallbackDenylist: NAVIGATE_FALLBACK_DENYLIST,
      runtimeCaching: [],
      skipWaiting: false,
      clientsClaim: false,
      cleanupOutdatedCaches: true,
      inlineWorkboxRuntime: true,
      navigationPreload: false,
      sourcemap: false,
    },
  };
}
