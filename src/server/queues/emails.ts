import { Queue } from "bullmq";
import { getRedis } from "@/server/redis/client";

export const EMAIL_QUEUE = "emails";
export const ACCESS_EMAIL_JOB = "access-email";

/** Only an ID: no address, name or link is ever stored in Redis. */
export type AccessEmailJob = { studentId: string };

const globalForQueue = globalThis as typeof globalThis & { emailQueue?: Queue<AccessEmailJob> };

function getEmailQueue(): Queue<AccessEmailJob> {
  globalForQueue.emailQueue ??= new Queue(EMAIL_QUEUE, {
    connection: getRedis(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 10_000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    },
  });
  return globalForQueue.emailQueue;
}

/** The worker creates the link when it sends the email. */
export async function queueAccessEmails(studentIds: string[]): Promise<void> {
  if (studentIds.length === 0) return;
  await getEmailQueue().addBulk(studentIds.map((studentId) => ({ name: ACCESS_EMAIL_JOB, data: { studentId } })));
}
