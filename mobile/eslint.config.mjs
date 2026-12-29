import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

// Baseline introduced in F1: only react-hooks/rules-of-hooks (and a few
// correctness rules) are errors. Pre-existing findings are warnings so CI
// stays green; tighten them once the screens are refactored (F2).
const toWarn = (rules) =>
  Object.fromEntries(
    Object.entries(rules ?? {}).map(([name, value]) => {
      const level = Array.isArray(value) ? value[0] : value;
      if (level === "off" || level === 0) return [name, value];
      return [name, Array.isArray(value) ? ["warn", ...value.slice(1)] : "warn"];
    }),
  );

const tsRecommended = Object.assign(
  {},
  ...tseslint.configs.recommended.map((config) => config.rules ?? {}),
);

export default [
  {
    ignores: [
      "node_modules/**",
      "coverage/**",
      ".expo/**",
      "android/**",
      "ios/**",
      "babel.config.js",
      "src/api/generated/**",
      "src/components/map/generated/**",
    ],
  },
  {
    files: ["**/*.{ts,tsx,js}"],
    languageOptions: {
      parser: tseslint.parser,
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    settings: { react: { version: "19" } },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      react,
      "react-hooks": reactHooks,
    },
    rules: {
      ...toWarn(js.configs.recommended.rules),
      ...toWarn(tsRecommended),
      // TypeScript already reports undefined identifiers.
      "no-undef": "off",
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "react/jsx-uses-vars": "error",
      "react/jsx-uses-react": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    files: ["src/__tests__/**"],
    languageOptions: { globals: { ...globals.jest } },
  },
];
