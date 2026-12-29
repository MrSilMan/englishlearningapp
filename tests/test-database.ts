import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { Client } from "pg";
import { FAKE_STRIPE_KEY, FAKE_WEBHOOK_SECRET } from "./fake-stripe/fake-stripe";

/** Each suite has its own Redis index, and its fake Stripe runs on a port chosen by the same number. */
export const fakeStripePort = (redisIndex: number) => 12120 + redisIndex;
export const E2E_REDIS_INDEX = 2;

/** The browser tests also read the emails, on the port after this one. */
export const fakeSmtpPort = (redisIndex: number) => 12140 + 2 * redisIndex;

/** Integration tests run in several workers at once, so each one has its own database and Redis index. */
export const integrationEnv = (worker: number) => testEnv(`test_${worker}`, 10 + worker);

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
    STRIPE_API_URL: `http://127.0.0.1:${fakeStripePort(redisIndex)}`,
    CARD_PAYMENTS_ENABLED: "true",
    PIX_ENABLED: "true",
    PIX_AUTOMATIC_ENABLED: "false",
    PIX_IOF_PAID_BY: "student",
    RENEWAL_GRACE_DAYS: "3",
    OVERDUE_EXPIRY_DAYS: "30",
    SMTP_URL: `smtp://127.0.0.1:${fakeSmtpPort(redisIndex)}`,
    EMAIL_FROM: "NewFluent <ola@example.com>",
    // The browser tests run the production build, which refuses the mock.
    MULTICAIXA_PROVIDER: "",
  };
}

/** Drops and creates a test database, empty or as a copy of another one. */
async function replaceDatabase(url: string, template?: string): Promise<void> {
  const name = new URL(url).pathname.slice(1);
  if (!/^newfluent_(test|test_\d|e2e)$/.test(name)) throw new Error(`Refusing to recreate database "${name}".`);

  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.href });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"${template ? ` TEMPLATE "${template}"` : ""}`);
  } finally {
    await admin.end();
  }
}

/** Recreates the database and applies every migration, so migrations are tested too. */
export async function recreateDatabase(url: string): Promise<void> {
  await replaceDatabase(url);
  const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`Migrations failed:\n${result.stdout}\n${result.stderr}`);
}

/** Applies the migrations once, and gives each worker a copy. */
export async function createIntegrationDatabases(workers: number): Promise<void> {
  const template = testEnv("test", 1).DATABASE_URL!;
  await recreateDatabase(template);
  for (let worker = 1; worker <= workers; worker++) {
    await replaceDatabase(integrationEnv(worker).DATABASE_URL!, new URL(template).pathname.slice(1));
  }
}
