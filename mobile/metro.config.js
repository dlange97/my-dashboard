// Metro: the shared offline sync core (packages/sync-core, plain TypeScript without dependencies) is part of the
// bundle as source, like the web (frontend/vite.config.js alias). No npm workspace: mobile keeps its own lockfile.
// Layout: <repo>/mobile and <repo>/packages. The Metro container mounts packages next to /app (/packages), so the
// relative path is the same on the host and in Docker.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const syncCore = path.resolve(__dirname, "../packages/sync-core");

config.watchFolders = [...(config.watchFolders ?? []), syncCore];
config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules ?? {}),
  "@mydashboard/sync-core": syncCore,
};
// sync-core has no dependencies; anything it might import resolves from the app's node_modules only.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = config;
