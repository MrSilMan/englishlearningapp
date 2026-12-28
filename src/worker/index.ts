import * as Sentry from "@sentry/node";
import { getEnv } from "@/config/env";
import { sharedSentryOptions } from "@/lib/sentry-options";
import { logger } from "@/server/logging/logger";
import { startWorker } from "./worker";

async function main() {
  const env = getEnv();
  Sentry.init({
    ...sharedSentryOptions,
    dsn: env.SENTRY_DSN,
    enabled: Boolean(env.SENTRY_DSN),
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.SENTRY_RELEASE,
  });

  const worker = await startWorker();

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info("Worker stopping", { signal });
    await worker.close();
    await Sentry.flush(2_000);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch(async (error: unknown) => {
  logger.error("Worker failed to start", { error });
  Sentry.captureException(error);
  await Sentry.flush(2_000);
  process.exit(1);
});
