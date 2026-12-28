import { writeSync } from "node:fs";
import { getEnv } from "@/config/env";

/** Stops the server at startup if a variable is missing or invalid, instead of serving errors. */
export function validateEnvOrExit() {
  try {
    getEnv();
  } catch (error) {
    writeSync(2, `${(error as Error).message}\n`);
    process.exit(1);
  }
}
