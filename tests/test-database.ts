import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { Client } from "pg";
import { FAKE_STRIPE_KEY, FAKE_WEBHOOK_SECRET } from "./fake-stripe/fake-stripe";

/** Where each suite runs its fake Stripe. */
export const FAKE_STRIPE_PORTS: Record<number, number> = { 1: 12121, 2: 12122 };

/** Tests never touch the development data: each suite has its own database and Redis index. */
export function testEnv(suffix: string, redisIndex: number): Record<string, string> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { DATABASE_URL, REDIS_URL } = process.env;
  if (!DATABASE_URL || !REDIS_URL) throw new Error("Set DATABASE_URL and REDIS_URL to run these tests.");

  const database = new URL(DATABASE_URL);
  database.pathname = `/newfluent_${suffix}`;
  const redis = new URL(REDIS_URL);
  redis.pathname = `/${redisIndex}`;
  return {
    DATABASE_URL: database.href,
    REDIS_URL: redis.href,
    APP_URL: process.env.APP_URL ?? "http://localhost:3000",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
    LOG_LEVEL: "error",
    // Always the fake Stripe, even when .env has real keys.
    STRIPE_SECRET_KEY: FAKE_STRIPE_KEY,
    STRIPE_WEBHOOK_SECRET: FAKE_WEBHOOK_SECRET,
    STRIPE_API_URL: `http://127.0.0.1:${FAKE_STRIPE_PORTS[redisIndex]}`,
    CARD_PAYMENTS_ENABLED: "true",
  };
}

/** Recreates the database and applies every migration, so migrations are tested too. */
export async function recreateDatabase(url: string): Promise<void> {
  const target = new URL(url);
  const name = target.pathname.slice(1);
  if (!/^newfluent_(test|e2e)$/.test(name)) throw new Error(`Refusing to recreate database "${name}".`);

  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.href });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }

  const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`Migrations failed:\n${result.stdout}\n${result.stderr}`);
}
