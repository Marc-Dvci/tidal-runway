import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
  { ignores: ["node_modules/**", "dist/**", ".tidal/**", "coverage/**", "test-results/**"] },
  { files: ["**/*.mjs"], ...js.configs.recommended, languageOptions: { globals: globals.node } },
  ...tseslint.configs.recommended,
  { files: ["web/src/**/*.{ts,tsx}"], languageOptions: { globals: globals.browser } },
];
