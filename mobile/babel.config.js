const path = require("path");

module.exports = function (api) {
  api.cache.never();

  const isTest = process.env.NODE_ENV === "test";

  return {
    // Resolve the preset that ships with the installed Expo SDK, whether npm
    // hoisted it or nested it under expo/node_modules.
    presets: [
      require.resolve("babel-preset-expo", {
        paths: [path.dirname(require.resolve("expo/package.json"))],
      }),
    ],
    plugins: [...(isTest ? [] : ["react-native-reanimated/plugin"])],
  };
};
