import { cpSync } from "node:fs";

// The standalone output leaves these out because a CDN may serve them.
cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
cpSync("public", ".next/standalone/public", { recursive: true });

await import("../.next/standalone/server.js");
