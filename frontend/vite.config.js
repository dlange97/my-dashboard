import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { killSwitchPlugin, pwaOptions } from "./pwa.config.js";

// Inside Docker: VITE_PROXY_TARGET=http://nginx:80
// Outside Docker (npm run dev): falls back to http://localhost (nginx on port 80)
const proxyTarget = process.env.VITE_PROXY_TARGET || "http://localhost";

// Shared offline sync core (F7a, D0 4.3): plain source alias, no npm workspace. In the dev container the
// directory is mounted at /packages (docker-compose.yml), in the prod image it is a named build context.
const syncCoreDir = fileURLToPath(new URL("../packages/sync-core", import.meta.url));

// Client version (C32): compared with X-Min-Client-Version from the API. APP_VERSION (CI/build arg) wins.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const appVersion = (process.env.APP_VERSION || pkg.version).trim();
// Emergency kill switch (C32): APP_PWA_KILL_SWITCH=1 builds a self-unregistering sw.js and a client that
// removes every registration and cache. Runbook: docs/pwa.md.
const killSwitch = process.env.APP_PWA_KILL_SWITCH === "1";
const pwaDisabled = (mode) => mode === "desktop" || Boolean(process.env.VITEST);

// SPA routes share prefixes with API paths (/dashboard, /events/calendar, /auth/...).
// Browser navigations (Accept: text/html) get index.html; XHR/fetch go to the API.
const api = {
  target: proxyTarget,
  changeOrigin: true,
  bypass: (req) => (req.headers.accept?.includes("text/html") ? "/index.html" : undefined),
};

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    // Production builds only (dev: no SW, HMR stays intact). Desktop (Tauri) ships its assets itself (UX 3.3).
    VitePWA(pwaOptions({ disabled: pwaDisabled(mode), killSwitch })),
    // Kill switch (docs/pwa.md): our own self-destroying sw.js instead of the Workbox worker.
    ...(killSwitch && !pwaDisabled(mode) ? [killSwitchPlugin()] : []),
  ],
  define: {
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(appVersion),
    "import.meta.env.VITE_PWA_KILL_SWITCH": JSON.stringify(killSwitch ? "1" : ""),
    // Desktop (D1, Tauri): `vite build --mode desktop` (npm run build:desktop). No .env file (.env.* is ignored).
    ...(mode === "desktop" ? { "import.meta.env.VITE_PLATFORM": JSON.stringify("desktop") } : {}),
  },
  // Desktop bundle next to the web one; desktop/src-tauri/tauri.conf.json reads it (frontendDist).
  ...(mode === "desktop" ? { build: { outDir: "dist-desktop", emptyOutDir: true } } : {}),
  resolve: {
    alias: {
      "@mydashboard/sync-core": `${syncCoreDir}/src/index.ts`,
    },
  },
  // Dependencies only reached through lazy routes: pre-bundle them up front so the first visit does not
  // trigger "new dependencies optimized, reloading" (a full page reload in the middle of loading).
  optimizeDeps: {
    include: ["date-fns/locale/en-US", "date-fns/locale/pl"],
  },
  server: {
    port: 3000,
    host: process.env.DOCKER ? "0.0.0.0" : "127.0.0.1",
    // Docker Desktop on Windows/macOS: bind mounts do not deliver file events, so Vite would serve stale files.
    // Opt-in via env (set in docker-compose.yml for the dev container only); native Linux/CI are unaffected.
    watch: process.env.VITE_USE_POLLING ? { usePolling: true, interval: 1000, ignored: ["**/coverage/**", "**/dist/**"] } : undefined,
    allowedHosts: ["localhost", "127.0.0.1", ".mydashboard.local", "nginx"],
    // Serving files outside the project root: only the shared sync core, nothing else above frontend/.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), syncCoreDir] },
    proxy: {
      "/auth": api,
      "/dashboard": api,
      "/events": api,
      "/notification": api,
      "/translation": api,
      // L2: the live hub (same origin, nginx). Only the stream (GET); SSE passes the proxy unbuffered.
      "/.well-known/mercure": { target: proxyTarget, changeOrigin: true },
    },
  },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: "./src/test/setup.js",
    // Cold axe and WebCrypto runs take 5-6 s on a loaded host (F7b step 3): the 5 s default failed whole files.
    testTimeout: 15_000,
    // Node 25+ defines its own global localStorage (undefined without --localstorage-file), which hides the one of jsdom.
    poolOptions: { forks: { execArgv: ["--no-experimental-webstorage"] } },
    include: ["src/**/*.{test,spec}.{js,jsx,ts,tsx}", "../packages/sync-core/src/**/*.test.ts"],
    coverage: {
      reporter: ["text", "lcov"],
    },
  },
}));
