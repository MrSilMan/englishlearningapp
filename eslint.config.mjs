import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    rules: {
      "no-console": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
    },
  },
  {
    // These print to the terminal.
    files: ["scripts/**", "tests/fake-stripe/server.ts"],
    rules: { "no-console": "off" },
  },
  globalIgnores([".next/**", "dist/**", "coverage/**", "src/generated/**", "playwright-report/**", "test-results/**", "next-env.d.ts"]),
]);
