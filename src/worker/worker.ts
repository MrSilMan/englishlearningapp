import * as Sentry from "@sentry/node";
import { Queue, UnrecoverableError, Worker, type Job } from "bullmq";
import { getEnv } from "@/config/env";
import { getDb } from "@/server/db/client";
import { createEmailProvider } from "@/server/email/registry";
import { sendAccessEmail } from "@/server/email/send-access-email";
import { logger } from "@/server/logging/logger";
import { runWithRequestId } from "@/server/logging/request-context";
import { EMAIL_QUEUE, type AccessEmailJob } from "@/server/queues/emails";
import { createWorkerConnection } from "@/server/redis/client";
import { ACCESS_LINK_MINUTES } from "@/server/services/student-access";
import { SCHEDULED_JOBS } from "./jobs";
import {
  HEARTBEAT_EVERY_MS,
  HEARTBEAT_JOB,
  HEARTBEAT_KEY,
  HEARTBEAT_TTL_SECONDS,
  SYSTEM_QUEUE,
} from "./queues";

/** `heartbeatKey` and `queueName` change only in tests. */
export async function startWorker(options: { queueName?: string; heartbeatKey?: string } = {}) {
  const { queueName = SYSTEM_QUEUE, heartbeatKey = HEARTBEAT_KEY } = options;
  const connection = createWorkerConnection();
  const emailProvider = createEmailProvider(getEnv());
  if (!emailProvider) logger.warn("Email is off: set SMTP_URL and EMAIL_FROM so students can open their page");

  const scheduled: typeof SCHEDULED_JOBS = {
    ...SCHEDULED_JOBS,
    [HEARTBEAT_JOB]: {
      every: HEARTBEAT_EVERY_MS,
      run: async () => {
        await connection.set(heartbeatKey, new Date().toISOString(), "EX", HEARTBEAT_TTL_SECONDS);
      },
    },
  };

  const systemWorker = createWorker(queueName, async (job) => {
    const known = scheduled[job.name];
    if (!known) throw new UnrecoverableError(`Unknown job: ${job.name}`);
    await known.run();
  });

  const emailWorker = createWorker<AccessEmailJob>(EMAIL_QUEUE, async (job) => {
    if (!emailProvider) throw new UnrecoverableError("Email is not configured");
    // After an outage, students have already asked for a new link.
    if (Date.now() - job.timestamp > ACCESS_LINK_MINUTES * 60_000) return;
    await sendAccessEmail(getDb(), emailProvider, job.data.studentId);
  });

  function createWorker<Data>(name: string, handle: (job: Job<Data>) => Promise<void>): Worker<Data> {
    const worker = new Worker<Data>(
      name,
      (job) =>
        runWithRequestId(undefined, async () => {
          await handle(job);
          logger.debug("Job completed", { job: job.name, jobId: job.id });
        }),
      // Several at once, so a slow job never delays the heartbeat.
      { connection, concurrency: 5 },
    );
    worker.on("failed", (job, error) => {
      logger.error("Job failed", { job: job?.name, jobId: job?.id, attempt: job?.attemptsMade, error });
      Sentry.captureException(error, { tags: { queue: name, job: job?.name } });
    });
    worker.on("error", (error) => logger.error("Worker error", { queue: name, error }));
    return worker;
  }

  const queue = new Queue(queueName, { connection });
  for (const [name, { every }] of Object.entries(scheduled)) {
    await queue.upsertJobScheduler(name, { every }, { name, opts: { removeOnComplete: 10, removeOnFail: 50 } });
  }
  await Promise.all([systemWorker.waitUntilReady(), emailWorker.waitUntilReady()]);
  logger.info("Worker started", { queues: [queueName, EMAIL_QUEUE] });

  return {
    queue,
    async close() {
      await Promise.all([systemWorker.close(), emailWorker.close()]); // waits for running jobs
      await queue.close();
      connection.disconnect();
    },
  };
}
