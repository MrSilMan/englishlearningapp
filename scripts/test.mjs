import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Some Windows terminals (VS Code, for example) start in "c:\" instead of "C:\".
// Vitest then loads itself twice and finds no tests, so normalise the path first.
const root = realpathSync.native(process.cwd()).replace(/^[a-z]:/, (drive) => drive.toUpperCase());
process.chdir(root);
await import(pathToFileURL(join(root, "node_modules/vitest/vitest.mjs")).href);
