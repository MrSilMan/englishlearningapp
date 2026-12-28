import * as Sentry from "@sentry/node";
import { Queue, Worker, type Job } from "bullmq";
import { logger } from "@/server/logging/logger";
import { runWithRequestId } from "@/server/logging/request-context";
import { createWorkerConnection } from "@/server/redis/client";
import {
  HEARTBEAT_EVERY_MS,
  HEARTBEAT_JOB,
  HEARTBEAT_KEY,
  HEARTBEAT_TTL_SECONDS,
  SYSTEM_QUEUE,
} from "./queues";

export async function startWorker(options: { queueName?: string; heartbeatKey?: string } = {}) {
  const { queueName = SYSTEM_QUEUE, heartbeatKey = HEARTBEAT_KEY } = options;
  const connection = createWorkerConnection();
  const queue = new Queue(queueName, { connection });

  const handlers: Record<string, (job: Job) => Promise<void>> = {
    [HEARTBEAT_JOB]: async () => {
      await connection.set(heartbeatKey, new Date().toISOString(), "EX", HEARTBEAT_TTL_SECONDS);
    },
  };

  const worker = new Worker(
    queueName,
    (job) =>
      runWithRequestId(undefined, async () => {
        const handler = handlers[job.name];
        if (!handler) throw new Error(`Unknown job: ${job.name}`);
        await handler(job);
        logger.debug("Job completed", { job: job.name, jobId: job.id });
      }),
    { connection },
  );

  worker.on("failed", (job, error) => {
    logger.error("Job failed", { job: job?.name, jobId: job?.id, attempt: job?.attemptsMade, error });
    Sentry.captureException(error, { tags: { queue: queueName, job: job?.name } });
  });
  worker.on("error", (error) => logger.error("Worker error", { error }));

  await queue.upsertJobScheduler(
    HEARTBEAT_JOB,
    { every: HEARTBEAT_EVERY_MS },
    { name: HEARTBEAT_JOB, opts: { removeOnComplete: 10, removeOnFail: 50 } },
  );
  await worker.waitUntilReady();
  logger.info("Worker started", { queue: queueName });

  return {
    queue,
    async close() {
      await worker.close(); // waits for running jobs
      await queue.close();
      connection.disconnect();
    },
  };
}
