// ESLint flat config — infrabyx-platform
// Custom IPB rules ship as @infrabyx/testing/eslint so products install the same rules (PL1-D-02 / D-05).
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import ipb from "./packages/testing/eslint/index.mjs";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/.turbo/**",
      "**/coverage/**",
      "**/*.generated.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts,cts,js,mjs,cjs}"],
    languageOptions: {
      globals: { ...globals.node },
    },
    plugins: { ipb },
    rules: {
      // IPB-01-14: vendor SDKs only inside packages/connectors
      "ipb/vendor-import": "error",
      // IPB-01-09 / IPB-01-11: a module never imports another module's schema
      "ipb/schema-boundary": "error",
      // IPB-01-19: process.env only inside packages/config
      "ipb/no-process-env": "error",
      // IPB-12-05: cryptography only through packages/crypto (PL1-C-01)
      "ipb/no-direct-crypto": "error",
      // IPB-01-16 / PL2-D-03: data class may only be raised; payload schemas fully annotated
      "ipb/port-data-class": "error",
      // Whole-block click (R1-D-483): real targets, nothing nested inside them, blocks with a target
      "ipb/no-click-handler-on-static": "error",
      "ipb/no-nested-interactive": "error",
      "ipb/block-needs-target": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" },
      ],
    },
  },
  {
    // Repo tooling (not shipped) may read process.env.
    files: [
      "scripts/**",
      "infra/policy/**",
      "eslint.config.mjs",
      "vitest.shared.mjs",
      "**/*.config.{ts,mts,js,mjs}",
      // Integration-test infrastructure (excluded from builds) reads IPB_TEST_PG_URL.
      "packages/*/src/__tests__/**",
      // The site's end-to-end gate reads IPB_TEST_SITE_URL and IPB_CHROMIUM.
      "apps/*/src/__tests__/**",
      // The reference app's gate journey reads IPB_TEST_WEB_URL, IPB_CHROMIUM and the credentials path.
      "apps/reference/*/src/__tests__/**",
    ],
    rules: { "ipb/no-process-env": "off" },
  },
  {
    // The checkers that travel inside an archive run on the recipient's computer with Node.js alone:
    // there is no @infrabyx/crypto there. They hash and verify; they sign and encrypt nothing.
    files: ["packages/export/verify/*.mjs"],
    rules: { "ipb/no-direct-crypto": "off" },
  },
);
