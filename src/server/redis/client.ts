import { Redis } from "ioredis";
import { getEnv } from "@/config/env";
import { logger } from "@/server/logging/logger";

const globalForRedis = globalThis as typeof globalThis & { redisClient?: Redis };

/** Shared client for the web app: fails fast instead of hanging a request. */
export function getRedis(): Redis {
  if (!globalForRedis.redisClient) {
    const client = new Redis(getEnv().REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 3_000 });
    client.on("error", (error) => logger.error("Redis error", { error }));
    globalForRedis.redisClient = client;
  }
  return globalForRedis.redisClient;
}

/** BullMQ workers block while waiting for jobs, so they need their own connection. */
export function createWorkerConnection(): Redis {
  const client = new Redis(getEnv().REDIS_URL, { maxRetriesPerRequest: null });
  client.on("error", (error) => logger.error("Redis worker connection error", { error }));
  return client;
}
