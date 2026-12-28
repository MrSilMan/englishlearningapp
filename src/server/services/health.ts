import { getPool } from "@/server/db/pool";
import { logger } from "@/server/logging/logger";
import { getRedis } from "@/server/redis/client";

export type CheckStatus = "up" | "down";
export type HealthReport = { status: "ok" | "error"; checks: Record<string, CheckStatus> };
type Checks = Record<string, () => Promise<unknown>>;

const defaultChecks: Checks = {
  postgres: () => getPool().query("SELECT 1"),
  redis: () => getRedis().ping(),
};

export async function checkHealth(checks: Checks = defaultChecks, timeoutMs = 3_000): Promise<HealthReport> {
  const results = await Promise.all(
    Object.entries(checks).map(async ([name, check]): Promise<[string, CheckStatus]> => {
      try {
        await withTimeout(check(), timeoutMs);
        return [name, "up"];
      } catch (error) {
        logger.error("Health check failed", { check: name, error });
        return [name, "down"];
      }
    }),
  );
  const healthy = results.every(([, status]) => status === "up");
  return { status: healthy ? "ok" : "error", checks: Object.fromEntries(results) };
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
