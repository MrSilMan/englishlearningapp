import { spawnSync } from "node:child_process";
import { Redis } from "ioredis";
import { E2E_REDIS_INDEX, recreateDatabase, testEnv } from "../test-database";
import { manager } from "./manager";

export default async function globalSetup() {
  const env = testEnv("e2e", E2E_REDIS_INDEX);
  await recreateDatabase(env.DATABASE_URL!);

  // Clears login attempts from the previous run. This Redis index is used only by these tests.
  const redis = new Redis(env.REDIS_URL!);
  await redis.flushdb();
  redis.disconnect();

  // Uses the real seed command, so it is tested as well.
  const seed = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "prisma/seed.ts", "--demo"], {
    env: { ...process.env, ...env, ...manager },
    encoding: "utf8",
  });
  if (seed.status !== 0) throw new Error(`Seed failed:\n${seed.stdout}\n${seed.stderr}`);
}
