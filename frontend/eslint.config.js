import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";

// Baseline introduced in F1: only react-hooks/rules-of-hooks is an error.
// Pre-existing findings are reported as warnings so CI stays green; tighten
// rules to "error" once the code base is cleaned up (F2).
const warnAll = (rules) =>
  Object.fromEntries(
    Object.entries(rules).map(([name, value]) => [
      name,
      (Array.isArray(value) ? value[0] : value) === "off" ||
      (Array.isArray(value) ? value[0] : value) === 0
        ? value
        : Array.isArray(value)
          ? ["warn", ...value.slice(1)]
          : "warn",
    ]),
  );

export default [
  { ignores: ["dist/**", "dist-desktop/**", "coverage/**", "node_modules/**"] },
  {
    files: ["**/*.{js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser },
    },
    settings: { react: { version: "19" } },
    plugins: {
      react,
      "react-hooks": reactHooks,
      "jsx-a11y": jsxA11y,
    },
    rules: {
      ...warnAll(js.configs.recommended.rules),
      ...warnAll(jsxA11y.flatConfigs.recommended.rules),
      "no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "react/jsx-uses-vars": "error",
      "react/jsx-uses-react": "error",
      "no-undef": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    // SR-14: product names and categories are text only, never markup.
    files: ["src/components/shoppinglist/**/*.{js,jsx}"],
    rules: { "react/no-danger": "error" },
  },
  {
    // SR-C30 (F7a): offline/PWA modules and everything checklists build on render text only.
    files: ["src/offline/**/*.{js,jsx}", "src/pwa/**/*.{js,jsx}", "src/components/pwa/**/*.{js,jsx}"],
    rules: { "react/no-danger": "error" },
  },
  {
    // G2 (GEO-12): geocoding only through our API, never a public geocoder from the browser.
    // The test noNominatim.test.js scans the whole of src/ (comments included) as well.
    files: ["src/**/*.{js,jsx}"],
    ignores: ["src/test/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "Literal[value=/nominatim/i]", message: "Geocode through api.geocodeSearch / api.geocodeReverse (G2)." },
        { selector: "TemplateElement[value.raw=/nominatim/i]", message: "Geocode through api.geocodeSearch / api.geocodeReverse (G2)." },
      ],
    },
  },
  {
    // GEO-26: geocoding results (displayName) are text only, never markup.
    files: ["src/components/events/**/*.{js,jsx}", "src/hooks/useGeocodeSuggestions.js", "src/utils/geocoding.js"],
    rules: { "react/no-danger": "error" },
  },
  {
    files: ["src/test/**", "**/*.test.{js,jsx}", "vite.config.js", "pwa.config.js", "scripts/**/*.mjs"],
    languageOptions: {
      globals: { ...globals.node, ...globals.vitest },
    },
  },
];
