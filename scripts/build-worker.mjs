import { build } from "esbuild";

await build({
  entryPoints: { index: "src/worker/index.ts", healthcheck: "src/worker/healthcheck.ts" },
  outdir: "dist/worker",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Dependencies are bundled, so the worker image does not need node_modules.
  external: ["pg-native"],
  // Lets bundled CommonJS packages load Node.js built-in modules.
  banner: {
    js: "import { createRequire as __createRequire } from \"node:module\"; const require = __createRequire(import.meta.url);",
  },
  // Removes development-only code, as Next.js does for the app.
  define: { "process.env.NODE_ENV": '"production"' },
  sourcemap: true,
  sourcesContent: false,
  logLevel: "warning",
  tsconfig: "tsconfig.json",
});
console.log("Worker built in dist/worker");
